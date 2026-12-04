# Car-Sharing REST API

A REST API for a car-sharing service. It manages **cars** and **drivers**, and handles the full trip cycle: reserve a car, start the trip, complete it, or cancel the reservation. Completed trips are stored in their own `trips` collection; a reservation not started in time is released automatically. Access is protected with JWT authentication and two roles (`admin`, `driver`), see [Authentication](#authentication).

**Stack:** Node.js 22+, Express 5, MongoDB 7 with Mongoose 8, Zod v4 (validation), jsonwebtoken + bcryptjs (auth), Vitest + Supertest + mongodb-memory-server (tests), Swagger UI (docs), Docker Compose (app + MongoDB replica set). The project uses JavaScript ES modules.

**API docs (Swagger UI):** <http://localhost:3000/api-docs> (raw OpenAPI JSON at `/api-docs.json`; the source is `src/docs/openapi.yaml`).

## Contents

1. [Architecture](#architecture)
2. [Data model](#data-model)
3. [Car state machine](#car-state-machine)
4. [Concurrency and atomicity](#concurrency-and-atomicity)
5. [Indexes](#indexes)
6. [Authentication](#authentication)
7. [API endpoints](#api-endpoints)
8. [Error format](#error-format)
9. [Environment variables](#environment-variables)
10. [Run with Docker](#run-with-docker)
11. [Run locally](#run-locally)
12. [Tests](#tests)

## Architecture

The code is split into layers. Each layer only talks to the one below it.

```mermaid
flowchart TD
    Client([HTTP client]) --> Routes
    Routes["routes/<br/>URL + method, attaches validation"] --> Validate["middleware/validate.js<br/>Zod schemas for params, query, body"]
    Validate --> Controllers["controllers/<br/>read validated input, set HTTP status"]
    Controllers --> Services["services/<br/>business rules, transactions, queries"]
    Services --> Models["models/<br/>Mongoose schemas, indexes"]
    Models --> DB[(MongoDB)]
    Services -.-> Domain["domain/carStatus.js<br/>allowed state transitions"]
```

### Folder structure

```
src/
  server.js            process entry point: start(), exit on start-up failure, graceful shutdown on SIGTERM/SIGINT
  start.js             start(): connect, check the replica set, create indexes, create the admin, listen, start the sweeper; returns stop()
  jobs/                reservationSweeper.js: releases expired reservations, one instance at a time (lease)
  scripts/             syncIndexes.js (npm run db:sync-indexes)
  app.js               builds the Express app and wires the middleware
  config/              env.js (validated env vars), db.js (Mongoose connection, transactions, index sync)
  routes/              one router per resource: drivers, cars, trips, auth
  controllers/         thin HTTP handlers
  services/            business logic (car, driver, trip, auth)
  models/              Mongoose models: Car, Trip, Driver, User
  validation/          Zod schemas (params, query, body)
  domain/              car statuses and transition rules, trip rules (expiry, completion readings), user roles
  middleware/          security, logging, auth (authenticate, authorize), validate, notFound, errorHandler
  utils/errors.js      AppError, NotFoundError, ConflictError, BadRequestError, UnauthorizedError, ForbiddenError, ...
  docs/                openapi.yaml and the Swagger UI setup
docker/mongo-init.js   creates the API's MongoDB user on first start (compose)
tests/
  unit/                tests without a database (state and trip rules, error handler, validate, config, rate limiter)
  integration/         HTTP tests against a real in-memory MongoDB replica set
  setup/db.js          starts MongoMemoryReplSet
  helpers/auth.js      authHeader(role, { driverId }): a test user plus its Bearer header
```

### Request lifecycle

Middleware order in `src/app.js`:

0. With `TRUST_PROXY=N` (N reverse proxies in front), Express takes the client IP from `X-Forwarded-For`, so the rate limits count per client, not per proxy.
1. `helmet` sets security headers.
2. `cors` allows only the origins in `CORS_ORIGINS`, the methods `GET, POST, PUT, PATCH, DELETE` and the headers `Content-Type, Authorization`.
3. `GET /health` returns `{ "status": "ok", "db": "up" }`, or 503 `{ "status": "unavailable", "db": "down" }` while MongoDB is disconnected. It sits before the rate limiter, so health probes do not use up the request budget.
4. `express-rate-limit` limits requests per IP (returns 429 `RATE_LIMITED`).
5. `express.json` parses the body (limit 100 kb). Bad JSON becomes 400 `INVALID_JSON`, a larger body 413 `PAYLOAD_TOO_LARGE`.
6. `morgan` logs the request. Swagger UI is mounted at `/api-docs`.
7. `/api/v1/...` goes to the routers. Protected routes run `authenticate` (401) and `authorize(...)` (403) first, then `validate(...)`, which parses and coerces `params`, `query` and `body` with Zod and stores the result in `req.validated`. Invalid input stops here with a 400.
8. The controller calls a service and sends the response.
9. If no route matched, `notFound` creates a 404.
10. `errorHandler` (the last middleware) turns every error into the JSON [error format](#error-format).

**Async errors in Express 5.** Express 5 forwards rejected promises from `async` handlers to the error middleware automatically. That is why the controllers are plain `async` functions with no `try/catch` and no `asyncHandler` wrapper (Express 4 needed one). A thrown `NotFoundError` in a service reaches `errorHandler` by itself.

## Data model

### Car (collection `cars`)

| Field | Type | Notes |
|---|---|---|
| `vin` | String | required, unique, uppercase, 17 characters (no I, O, Q) |
| `registrationNumber` | String | required, unique, uppercase, 2 to 15 letters, digits, spaces or hyphens (starting and ending with a letter or digit) |
| `production` | sub-schema | `make`, `model` (up to 50 characters), `year` (1990 to next year) are required; `color` (up to 30), `manufacturedAt` optional |
| `status` | String enum | `Free` (default), `Reserved`, `In Use`, `Unavailable`, `In Service` |
| `fuelLevel` | Number | 0 to 100, default 100 |
| `mileage` | Number | >= 0, default 0 |
| `location` | GeoJSON Point | `{ type: "Point", coordinates: [lng, lat] }`, required |
| `currentTrip` | sub-schema or `null` | present only while `Reserved` or `In Use`: `driver` (ObjectId), `reservedAt`, `startedAt`, `startMileage`, `startFuelLevel` |
| `createdAt`, `updatedAt` | Date | Mongoose timestamps |

A `pre('save')` hook keeps `status` and `currentTrip` consistent: a `Reserved` or `In Use` car must have a `currentTrip`, any other car must not. (Hooks do not run for `findOneAndUpdate`, so the services keep this consistent themselves.)

### Trip (collection `trips`)

One document per completed trip (the trip history the assignment calls `tripHistory`).

| Field | Type | Notes |
|---|---|---|
| `car` | ObjectId (ref `Car`) | required |
| `driver` | ObjectId (ref `Driver`) | required |
| `driverSnapshot` | sub-document | `firstName`, `lastName`, `licenseNumber` at completion time |
| `reservedAt`, `startedAt`, `endedAt` | Date | `startedAt` and `endedAt` required; `endedAt` must not be before `startedAt` |
| `startMileage`, `endMileage` | Number | required, >= 0; `endMileage` must not be below `startMileage` |
| `startFuelLevel`, `endFuelLevel` | Number | required, 0 to 100 (refuelling during a trip is allowed) |
| `distance` | Number | `endMileage - startMileage`, computed by a `pre('validate')` hook |
| `createdAt` | Date | Mongoose timestamp |

### Driver (collection `drivers`)

| Field | Type | Notes |
|---|---|---|
| `licenseNumber` | String | required, unique, uppercase, 5 to 20 characters of `A-Z 0-9 -` |
| `firstName`, `lastName` | String | required, 2 to 50 characters |
| `email` | String | required, unique, lowercase |
| `phone` | String | optional, E.164 (`+` and 8 to 15 digits) |
| `dateOfBirth` | Date | required, driver must be at least 18 |
| `licenseExpiresAt` | Date | required, an expired license cannot book |
| `isBlocked` | Boolean | default `false`, a blocked driver cannot book |
| `activeCar` | ObjectId (ref `Car`) or `null` | set while the driver has a reservation or a trip. Managed by the system, clients cannot write it |
| `tripsCount` | Number | managed by the system |
| `fullName` | virtual | `firstName + " " + lastName` |

### User (collection `users`)

| Field | Type | Notes |
|---|---|---|
| `email` | String | required, unique, lowercase |
| `passwordHash` | String | bcrypt hash (cost 12), `select: false`, never returned |
| `role` | String enum | `admin` or `driver` (default) |
| `driver` | ObjectId (ref `Driver`) or `null` | the driver this user may act as; at most one user per driver. Set by an admin |
| `createdAt`, `updatedAt` | Date | Mongoose timestamps |

The password is set through a `password` virtual; a `pre('save')` hook hashes it. `comparePassword(plain)` checks a login. Deleting a driver unlinks its user.

### Embedded vs referenced

- **Trip history is a separate `trips` collection.** An embedded array would grow with every trip (a document is limited to 16 MB), every completion would rewrite the growing car document, and listing trips across cars would have to unwind every car. As its own collection, each trip is a small insert in the same transaction as the car update, and the trip lists and stats are served by indexes (see [Indexes](#indexes)). `GET /cars/:id?includeHistory=true` adds only the `historyLimit` (default 20) most recent trips; `GET /trips?carId=` pages through all of them. A car with completed trips cannot be deleted (409), because they reference it: retire it by setting its status to `Unavailable`.
- **The reservation or trip in progress (`currentTrip`) is embedded in the car.** It is always read and changed together with the car's status, so one conditional update keeps both consistent.
- **The driver is referenced by ObjectId** (`Trip.driver`, `currentTrip.driver`, `Driver.activeCar`). A driver is an independent entity with its own lifecycle and is shared by many cars, so duplicating it into every trip would make updates hard.
- **A `driverSnapshot` is stored in each trip.** If a driver is later renamed or deleted, the old trip still shows who drove. Trip queries use the live driver when it exists and fall back to the snapshot.

## Car state machine

```mermaid
stateDiagram-v2
    [*] --> Free
    Free --> Reserved: reserve
    Reserved --> Free: cancel
    Reserved --> InUse: start
    InUse --> Free: complete
    Free --> Unavailable: manual PATCH/PUT
    Free --> InService: manual PATCH/PUT
    Unavailable --> Free: manual
    InService --> Free: manual
    state "In Use" as InUse
    state "In Service" as InService
```

- `Free`, `Reserved` and `In Use` change only through the trip endpoints (`reserve`, `cancel`, `start`, `complete`).
- `Unavailable` and `In Service` are set manually through `PATCH`/`PUT /cars/:id`. A manual change is refused (409) while the car is `Reserved` or `In Use`.
- A car that is `Reserved` or `In Use`, or that has trip history, cannot be deleted.
- Any trip action from the wrong state returns 409 `CONFLICT`. The rules live in `src/domain/carStatus.js`.

A driver may hold only one car at a time (`activeCar`). A blocked driver or a driver with an expired license cannot reserve, and cannot start a trip on a car they reserved earlier (409, the car stays `Reserved`).

## Concurrency and atomicity

Two clients can try to book the same car at the same moment, so the trip operations must be race-safe.

| Operation | Documents touched | How it is made safe |
|---|---|---|
| `reserve` | car + driver | transaction + conditional writes |
| `cancel` | car + driver | transaction + conditional writes |
| `complete` | car + trip + driver | transaction + conditional writes (the trip is inserted in the same transaction) |
| release expired reservation | car + driver | transaction per car, the age condition is in the write filter |
| delete history entry | trip + driver | transaction (delete + `tripsCount` decrement) |
| delete car | car (trips read) | transaction: a trip completed concurrently writes the same car, so one side retries and sees the other |
| delete driver | driver + users | transaction (delete + unlink the user) |
| `start` | car (driver read only) | transaction: driver re-check + one conditional update pipeline |

**Conditional updates.** Every write states the state it expects in its filter, for example the car update in `reserve` is `findOneAndUpdate({ _id, status: 'Free' }, ...)` and the driver claim is `findOneAndUpdate({ _id, activeCar: null }, ...)`. MongoDB checks the filter and applies the change as one atomic step on that document, so two concurrent reservations cannot both succeed: one matches, the other gets `null` and the service answers 409.

**Transactions.** `reserve`, `cancel` and `complete` change two documents (the car and the driver). One atomic update cannot cover two documents, so they run in a multi-document transaction through `mongoose.connection.transaction(...)`. Either both changes commit or neither does. This helper also retries the whole function when MongoDB reports a `TransientTransactionError` (for example a write conflict between two transactions) and retries an uncertain commit. Other errors, such as our own 404 or 409, abort the transaction and are rethrown unchanged.

**`start`.** It writes only the car, but first re-checks the reserving driver: a driver who was blocked, or whose license expired, after reserving cannot start (409, car stays `Reserved`). The driver read and the car write run in one transaction so they see the same snapshot. The car write is a single conditional `findOneAndUpdate({ _id, status: 'Reserved', 'currentTrip.driver': driverId }, ...)` with an aggregation-pipeline update. The pipeline copies the car's current `mileage` and `fuelLevel` into `currentTrip` in the same write, so the values it records cannot be stale.

**`complete` never lowers mileage.** The end `mileage` must be at least the trip start mileage and at least the car's current mileage (which a `PATCH` may have raised during the trip); otherwise 400. The car update filter also contains `mileage: { $lte: newMileage }`.

**Reservations expire.** A reservation not started within `RESERVATION_TTL_MINUTES` (default 30) cannot be started any more (409 `Reservation has expired`). Every minute the server releases expired reservations (`src/jobs/reservationSweeper.js`, which calls `releaseExpiredReservations` in `trip.service.js`): the car goes back to `Free` and the driver's `activeCar` is cleared. A trip that has started is never released. With several API instances only one does this work: each round first takes a lease, a document `reservation-sweeper` in the `locks` collection with a holder and an expiry two intervals ahead (`src/services/lease.service.js`). The holder renews it every round; if the holder dies, the lease expires and another instance takes over; on shutdown the holder gives it up at once. Correctness does not depend on the lease (the age condition is in every write filter): it only stops the instances from duplicating the work.

**Why a replica set.** MongoDB transactions work only on a replica set (or a sharded cluster), not on a standalone server. That is why `docker-compose.yml` starts `mongod --replSet rs0` and initialises it in the health check, and why the integration tests use `MongoMemoryReplSet`. The integration test `concurrency.test.js` fires parallel requests at the same car and checks that exactly one wins.

## Indexes

Declared with `schema.index()` or `unique: true` in the models. Outside tests `autoIndex` is off. On start-up the server creates every declared index (`createIndexes()`, idempotent, so several instances may start at once) and exits if that fails. It never drops an index: one not declared in a schema (left from an older version, or created by hand) is only reported as a warning. To drop those, run `npm run db:sync-indexes` on purpose (`syncIndexes()`; in Docker: `docker compose exec api node src/scripts/syncIndexes.js`). Tests build the indexes with `Model.init()`.

| Collection | Index | Serves |
|---|---|---|
| cars | `vin` unique | duplicate VIN protection (409 `DUPLICATE_KEY`) |
| cars | `registrationNumber` unique | duplicate plate protection |
| cars | `location` `2dsphere` | `GET /cars?near=lng,lat` (`$nearSphere`) |
| cars | `{ status: 1, fuelLevel: -1 }` | listing free cars and filtering by `status` and `minFuel` |
| cars | `{ production.make: 1, production.model: 1 }`, collation `en` strength 2 | case-insensitive exact `make` / `model` filter (the query uses the same collation) |
| cars | `currentTrip.driver` (sparse) | finding the car a driver is currently using |
| cars | `{ createdAt: -1, _id: 1 }` | the default car list order |
| trips | `{ driver: 1, endedAt: -1, _id: -1 }` | trips and stats of one driver, newest first |
| trips | `{ car: 1, endedAt: -1, _id: -1 }` | trips of one car, `includeHistory`, the trip check in car delete |
| trips | `{ endedAt: -1, _id: -1 }` | `GET /trips` without a driver or car filter |
| drivers | `licenseNumber` unique | duplicate license protection |
| drivers | `email` unique | duplicate email protection |
| drivers | `{ lastName: 1, firstName: 1 }` | the default driver list sort order |
| drivers | `activeCar` | the `hasActiveTrip` filter |
| users | `email` unique | one account per email (409) |
| users | `driver` unique (partial: only set values) | one user per driver; unlinked users are not indexed |

## Authentication

Every `/api/v1` endpoint needs a JWT in the `Authorization: Bearer <token>` header, except `POST /auth/register` and `POST /auth/login`. `GET /health` and the API docs are public too.

```bash
curl -X POST localhost:3000/api/v1/auth/register -H 'Content-Type: application/json' \
  -d '{"email":"anna@example.com","password":"secret123"}'
TOKEN=$(curl -s -X POST localhost:3000/api/v1/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"anna@example.com","password":"secret123"}' | jq -r .token)
curl localhost:3000/api/v1/cars -H "Authorization: Bearer $TOKEN"
```

In Swagger UI, press **Authorize** and paste the token.

- **Passwords**: at least 8 characters (at most 72 bytes, the bcrypt limit) with at least one letter and one digit. Stored as a bcrypt hash (cost 12, `bcryptjs`).
- **Login** returns `{ token }`. A wrong password and an unknown email both return 401 `INVALID_CREDENTIALS` with the same message (an unknown email still costs one bcrypt compare, so timing does not reveal it).
- **Rate limit**: `POST /auth/login` and `POST /auth/register` have their own stricter limit, `AUTH_RATE_LIMIT_MAX` (default 10) per IP per `RATE_LIMIT_WINDOW_MS`, then 429 `RATE_LIMITED`.
- **Registration and email enumeration**: `POST /auth/register` answers 409 when the email is already registered, so a client can find out whether an address has an account. This is a deliberate trade-off: there is no email confirmation step, and a generic answer would leave a user who mistyped nothing to act on. The exposure is limited by `AUTH_RATE_LIMIT_MAX`. Login itself does not reveal whether an email exists (see above).
- **Token**: send it as `Authorization: Bearer <token>` (the scheme name is case-insensitive). HS256, signed with `JWT_SECRET`, valid for `JWT_EXPIRES_IN` (default `1h`). Claims: `sub` (user id), `role`, `driverId`. A missing, malformed, wrongly signed or expired token is 401 `UNAUTHORIZED`. The token only proves who the caller is: on every request `authenticate` loads the user (`role`, `driver`) from the database, so a demotion, a driver link or unlink, or a deleted user (401 `User no longer exists`) takes effect immediately, not when the token expires. The cost is one indexed `_id` lookup per request.

### Roles

| | `admin` | `driver` |
|---|---|---|
| `GET /cars`, `GET /cars/:id` | yes | yes |
| `GET /cars/:id?includeHistory=true` (history holds driver names and license numbers) | yes | 403 |
| `GET /drivers` (list) | yes | 403 |
| `GET /drivers/:id`, `/drivers/:id/trips`, `/drivers/:id/stats` | any driver | only their own linked driver, else 403 |
| `GET /trips` | all trips | only their own trips (no `driverId`: filtered to theirs; another `driverId`: 403) |
| Create, update, delete cars and drivers | yes | 403 |
| Reserve, cancel, start, complete | any driver | only as their own linked driver, else 403 |
| Delete a trip history entry | yes | 403 |
| `PATCH /auth/users/:id` | yes | 403 |

- `POST /auth/register` always creates a `driver` user with no linked driver. A `role` (or any other extra field) in the body is rejected with 400.
- An admin links a user to a driver with `PATCH /auth/users/:id` `{ "driverId": "..." }` (`null` unlinks; 404 if the driver does not exist, 409 if it is linked to another user). The same endpoint changes `role`.
- A `driver` user may reserve only with their own `driverId` in the body. For cancel, start and complete (keyed by `carId`) the service compares the car's `currentTrip.driver` with the user's driver inside the trip transaction, and the write is conditional on it. A driver user without a linked driver gets 403 for every trip action and every driver-related read (`/drivers/...`, `GET /trips`).
- Driver personal data (email, phone, date of birth, license number) and trip history are therefore visible only to admins and to the driver themself. In car responses a `driver` user sees `currentTrip` only on the car they hold, so they cannot tell who has the other cars. The checks are the `authorizeActor` / `authorizeOwnDriver` middleware (`src/middleware/auth.js`) and, where they depend on the validated query (`GET /trips`, `includeHistory`), the controllers.

### First admin

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (both or neither). On start-up, after connecting to MongoDB, the server makes sure this admin exists: it creates it if missing and leaves an existing admin (and its password) as it is. If a non-admin user already has that email (someone registered it first), the user is promoted **and** its password is reset to `ADMIN_PASSWORD`, so nobody keeps a self-chosen password on the admin account. Further admins can be made with `PATCH /auth/users/:id` `{ "role": "admin" }`. The last admin cannot be demoted (409 `CONFLICT`); the check runs in a transaction that also writes a shared guard document (`locks` collection), so two admins demoting each other at the same time cannot both succeed.

## API endpoints

Base path: `/api/v1`. All endpoints except register and login need a Bearer token; writes on drivers and cars, the driver list and car history are admin-only, and a driver user reads only their own driver data and trips (see [Authentication](#authentication)). Lists accept `page` (default 1) and `limit` (default 20, max 100) and return `{ items, page, limit, total }`. An empty query parameter (for example `?minFuel=`) is treated as absent. Full request and response schemas are in Swagger UI.

### Auth

| Method | Path | Description |
|---|---|---|
| POST | `/auth/register` | Public. Body `{ email, password }`. Creates a `driver` user (201). 409 if the email is taken |
| POST | `/auth/login` | Public. Body `{ email, password }`. Returns `{ token }` |
| GET | `/auth/me` | The current user |
| PATCH | `/auth/users/:id` | Admin. Body `{ role?, driverId? }` (`driverId: null` unlinks) |

### Drivers

| Method | Path | Description |
|---|---|---|
| GET | `/drivers` | List. Filters: `search`, `isBlocked`, `hasActiveTrip` |
| GET | `/drivers/:id` | Get one |
| GET | `/drivers/:id/trips` | Trip history of the driver (`from`, `to`, paging) |
| GET | `/drivers/:id/stats` | `tripsCount`, `totalDistance`, `totalDurationMinutes` (rounded to whole minutes) |
| POST | `/drivers` | Create (201) |
| PATCH | `/drivers/:id` | Partial update |
| PUT | `/drivers/:id` | Replace client-managed fields (omitted `phone` is cleared) |
| DELETE | `/drivers/:id` | Delete (204). 409 if the driver has an active reservation or trip |

### Cars

| Method | Path | Description |
|---|---|---|
| GET | `/cars` | List. Filters: `status` (comma list), `make`, `model`, `minFuel`, `minYear`, `maxYear` (`minYear` above `maxYear` is 400), `maxMileage`, `near=lng,lat` with `maxDistance` (metres, default 5000; 400 without `near`), `sort` (`mileage`, `fuelLevel`, `createdAt`, each with optional `-`) |
| GET | `/cars/:id` | Get one. Admin: `?includeHistory=true` adds `tripHistory` (the `historyLimit` most recent trips, default 20, max 100; `historyLimit` without `includeHistory=true` is 400) and `tripHistoryTotal` |
| POST | `/cars` | Create (201) |
| PATCH | `/cars/:id` | Partial update (`production` may be partial but not empty) |
| PUT | `/cars/:id` | Replace client-managed fields; `production` is replaced as a whole (`currentTrip` is never touched) |
| DELETE | `/cars/:id` | Delete (204). 409 if `Reserved` or `In Use`, or if the car has trip history (set `status` to `Unavailable` to retire it instead) |

Note on `near`: results are ordered by distance (`$nearSphere`). MongoDB cannot count a `$nearSphere` query, so `total` is counted with `$geoWithin` over the same circle: it is the number of all cars within `maxDistance`, not just the current page. `make` and `model` match the whole value, ignoring case. For a `driver` user, `currentTrip` is shown only on the car that driver holds.

Mileage can never decrease through `PATCH`/`PUT`. Client bodies are validated with `.strict()`, so unknown fields and system-managed fields (`currentTrip`, `activeCar`, `tripsCount`) are rejected with 400. Query parameters are strict too: an unknown one (for example a misspelt filter) is a 400 rather than silently ignored.

### Trips

| Method | Path | Description |
|---|---|---|
| POST | `/trips/reservations` | Reserve a car. Body `{ carId, driverId }` (201) |
| DELETE | `/trips/reservations/:carId` | Cancel the reservation |
| POST | `/trips/:carId/start` | Start the trip (`Reserved` to `In Use`). 409 if the reservation is older than `RESERVATION_TTL_MINUTES` |
| POST | `/trips/:carId/complete` | Finish. Body `{ mileage, fuelLevel, location? }`. Returns `{ car, trip }` |
| GET | `/trips` | Trip history across all cars. Filters: `driverId`, `carId`, `from`, `to` (by `endedAt`; `from` after `to` is 400), newest first |
| GET | `/trips/:tripId` | One completed trip (same format as the list items). A driver user: only their own (403 otherwise) |
| DELETE | `/trips/:tripId` | Admin. Delete a completed trip (204) and decrement that driver's `tripsCount` |
| DELETE | `/trips/:carId/history/:tripId` | **Deprecated**, use `DELETE /trips/:tripId`. Same, but the trip must belong to that car (404 otherwise); answers with `Deprecation: true` and a `Link` to the successor |

### Other

| Method | Path | Description |
|---|---|---|
| GET | `/health` | `{ "status": "ok", "db": "up" }`, or 503 when MongoDB is disconnected. Used by the Docker health check |
| GET | `/api-docs` | Swagger UI |
| GET | `/api-docs.json` | OpenAPI document |

## Error format

Every error uses the same shape:

```json
{ "error": { "status": 409, "code": "CONFLICT", "message": "Cannot reserve trip: car is \"Reserved\", expected \"Free\"" } }
```

`details` is present only for validation errors (a list of `{ path, message }`).

| Code | Status | When |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Zod validation failed, Mongoose validation or cast error, business input error (e.g. mileage below start) |
| `INVALID_JSON` | 400 | malformed JSON body |
| `BAD_REQUEST` | 400 | other malformed request rejected by the body parser (e.g. aborted request) |
| `UNAUTHORIZED` | 401 | missing, malformed, wrongly signed or expired token; the token's user no longer exists |
| `INVALID_CREDENTIALS` | 401 | login with an unknown email or a wrong password |
| `FORBIDDEN` | 403 | the role may not do this, or a driver user reads or acts for another driver / has no linked driver |
| `NOT_FOUND` | 404 | unknown resource or route |
| `CONFLICT` | 409 | wrong state for the action, driver cannot book, concurrent change |
| `DUPLICATE_KEY` | 409 | unique index violation (MongoDB error 11000), e.g. two concurrent registrations with one email |
| `PAYLOAD_TOO_LARGE` | 413 | request body larger than 100 kb |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | unsupported body charset or encoding |
| `RATE_LIMITED` | 429 | too many requests |
| `INTERNAL_ERROR` | 500 | anything unexpected (message hidden in production) |

## Environment variables

Read and validated at start-up in `src/config/env.js`. The app exits with a clear message if a required one is missing. `.env.example` lists every variable below (and the compose-only MongoDB credentials); fill in the empty values.

| Variable | Required | Default | Description |
|---|---|---|---|
| `NODE_ENV` | no | `development` | `development`, `production` or `test` |
| `PORT` | no | `3000` | HTTP port of the app |
| `MONGO_URI` | yes | none | MongoDB connection string. Must point to a replica set (transactions) |
| `CORS_ORIGINS` | yes | none | comma-separated list of allowed origins |
| `RATE_LIMIT_WINDOW_MS` | yes | none | rate-limit window in milliseconds |
| `RATE_LIMIT_MAX` | yes | none | max requests per IP per window |
| `AUTH_RATE_LIMIT_MAX` | no | `10` | max `POST /auth/login` + `POST /auth/register` requests per IP per window (same `RATE_LIMIT_WINDOW_MS`), counted separately on top of `RATE_LIMIT_MAX`; 429 `RATE_LIMITED` |
| `TRUST_PROXY` | no | `0` | number of reverse proxies in front of the app (Express `trust proxy`). Set it behind a load balancer or proxy so rate limits count per client IP from `X-Forwarded-For`; leave 0 when clients connect directly (otherwise they could spoof their IP) |
| `RESERVATION_TTL_MINUTES` | no | `30` | a reservation not started within this many minutes cannot be started and is released (checked every minute) |
| `LOG_LEVEL` | no | `dev` | morgan log format, one of `combined`, `common`, `dev`, `short`, `tiny` (anything else fails start-up) |
| `JWT_SECRET` | yes | none | secret that signs the tokens, at least 32 characters. Generate one with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `JWT_EXPIRES_IN` | no | `1h` | token lifetime, at least 1: seconds (`3600`) or a number with `s`, `m`, `h` or `d` (`15m`, `1h`, `7d`); `0` fails start-up |
| `ADMIN_EMAIL` | no | none | email of the admin created at start-up (see [First admin](#first-admin)); requires `ADMIN_PASSWORD` |
| `ADMIN_PASSWORD` | no | none | that admin's password (same rules as registration); requires `ADMIN_EMAIL` |

With Docker Compose a few values are required and have **no defaults**, so no secret is ever taken from the repository: `JWT_SECRET`, `MONGO_ROOT_USERNAME` / `MONGO_ROOT_PASSWORD` (MongoDB administrator) and `MONGO_APP_USERNAME` / `MONGO_APP_PASSWORD` (the API's own database user). `docker compose` stops with a message naming any that is missing. Put them in `.env`: compose substitutes them into `docker-compose.yml`. The `api` service gets only the variables listed under its `environment` (no `env_file`), so the MongoDB root credentials reach the `mongo` container only. Compose builds `MONGO_URI` from the app user (`mongodb://<user>:<password>@mongo:27017/car-sharing?replicaSet=rs0`), so use only letters, digits, `-`, `.`, `_` or `~` in that password (or percent-encode it). The other variables default to `CORS_ORIGINS=http://localhost:3000`, `RATE_LIMIT_WINDOW_MS=60000`, `RATE_LIMIT_MAX=100`, `AUTH_RATE_LIMIT_MAX=10`, `TRUST_PROXY=0`, `RESERVATION_TTL_MINUTES=30`, `LOG_LEVEL=combined`. Inside the container `PORT` is fixed to 3000; the `PORT` variable only changes the **host** port (`${PORT:-3000}:3000`).

## Run with Docker

Requires Docker with Compose v2.

```bash
cp .env.example .env            # then fill in JWT_SECRET, MONGO_ROOT_PASSWORD, MONGO_APP_PASSWORD
docker compose up --build -d     # build and start the API and MongoDB
docker compose ps                # both services should become "healthy"
curl http://localhost:3000/health
# optional: ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=admin1234 docker compose up -d   (or put them in .env)
# open http://localhost:3000/api-docs
docker compose logs -f api       # follow logs
docker compose down              # stop (add -v to also delete the database volume)
```

What compose sets up:

- **mongo** (`mongo:7`) runs as a one-node replica set `rs0` **with authentication**. A replica set with authentication needs a key file; the entrypoint generates a random one on every start (one member, so nothing has to share it) and then starts `mongod --keyFile`. On first start (empty volume) the image creates the root user and runs `docker/mongo-init.js`, which creates the API user with `readWrite` on `car-sharing` only. The health check logs in as root, runs `rs.initiate(...)` on first start and reports healthy once the node is PRIMARY.
- **api** is built from the multi-stage `Dockerfile` (a `deps` stage installs production dependencies with `npm ci --omit=dev`; the small `node:22-alpine` runtime stage copies only `node_modules` and `src`, and runs as the non-root `node` user). It starts only after Mongo is healthy (`depends_on: condition: service_healthy`) and has its own `HEALTHCHECK` on `/health`.
- Data is stored in the named volume `mongo-data`. Both containers share a private network. MongoDB is **not published** to the host. To use Compass, uncomment the `ports` lines in `docker-compose.yml` and log in with the credentials from `.env`.
- **Upgrading from the earlier setup without authentication**: the init scripts run only on an empty volume, so recreate it once with `docker compose down -v` (this deletes the data).

## Run locally

Requires Node.js 22 or newer and a MongoDB **replica set** (for transactions).

```bash
npm ci
cp .env.example .env     # then fill in JWT_SECRET
```

Set `JWT_SECRET` (at least 32 characters) in `.env`, and optionally `ADMIN_EMAIL` / `ADMIN_PASSWORD` to get a first admin (see [Environment variables](#environment-variables)).

Start a local one-node replica set, for example with Docker:

```bash
docker run -d --name mongo-rs -p 27017:27017 mongo:7 --replSet rs0 --bind_ip_all
docker exec mongo-rs mongosh --eval "rs.initiate({_id:'rs0',members:[{_id:0,host:'localhost:27017'}]})"
```

`.env.example` already has `MONGO_URI=mongodb://localhost:27017/car-sharing?replicaSet=rs0` for it. Run:

```bash
npm run dev      # node --watch, loads .env
# or
npm start        # plain node, needs the variables in the environment
```

On start-up the server checks the connection: if MongoDB cannot be reached it logs `Could not connect to MongoDB (check MONGO_URI): ...` and exits with code 1. If the server is a standalone `mongod` (no replica set, so no transactions) it logs `MongoDB must be a replica set (transactions). Add ?replicaSet=rs0 to MONGO_URI ...` and exits with code 1. It then creates the indexes (see [Indexes](#indexes)) and exits with code 1 if that fails. Every minute it releases expired reservations. The start-up sequence is `start()` in `src/start.js`, covered by `tests/integration/start.test.js`. On `SIGTERM`/`SIGINT` it stops the sweeper, stops accepting connections, closes the MongoDB connection and exits; a repeated signal is ignored, and after 10 seconds the shutdown is forced.

## Tests

```bash
npm test                  # all tests
npm run test:unit         # unit tests only
npm run test:integration  # integration tests only
```

Integration tests start an in-memory MongoDB **replica set** with `mongodb-memory-server` (`MongoMemoryReplSet`), so no database needs to be installed or running. The first run downloads a MongoDB binary, which can take a while. The tests cover CRUD, validation, geo queries, the full trip lifecycle, error format, concurrent reservations, and authentication and role checks (`auth.test.js`). The other integration tests send an admin token from `tests/helpers/auth.js`; `vitest.config.js` sets a test-only `JWT_SECRET`. Unit tests (`tests/unit`) cover the pure domain rules without a database: car status transitions (`carStatus.js`) and the trip rules (`trip.js`: reservation expiry, completion readings, the trip record).

The suite runs its test files one after another (`fileParallelism: false`), each with its own in-memory replica set.

Known issue on Windows with Node.js 24: a full run sometimes ends with `Worker exited unexpectedly with exit code 3221226505` (`0xC0000409`, a native crash of the test worker process). It hits a different test file each time, also happens with `--pool=threads` (there the whole run can stop without a summary), and the affected file passes when run alone. Vitest reports it and exits non-zero, so rerun the suite or the named file. CI runs the suite on Linux with Node.js 22 (the Docker image version) and 24, see below.

### CI

`.github/workflows/ci.yml` runs on every push and pull request:

- **test**: `npm ci` and `npm test` on Ubuntu with Node.js 22 and 24.
- **docker-smoke**: writes a `.env` with random secrets, runs `docker compose up --build --wait` (both services must become healthy), checks `/health`, logs in as the bootstrap admin and creates a car through the API's own MongoDB user, checks that the `api` container has no `MONGO_ROOT_*` variables, and prints the logs on failure.

### Coverage

```bash
npm run coverage          # all tests with V8 coverage (@vitest/coverage-v8)
```

A summary and a per-file table are printed to the terminal, and an HTML report is written to `coverage/index.html` (the `coverage/` folder is git-ignored). Coverage is measured for `src/` except `src/server.js`, the thin process entry point (signals, exit codes); the start-up it calls, `src/start.js`, is covered.
