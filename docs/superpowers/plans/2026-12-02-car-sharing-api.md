# Car-Sharing REST API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a REST API for a car-sharing service (cars, drivers, reservation → trip → history) on Express + MongoDB/Mongoose, documented with Swagger, tested, and run with a single `docker compose up`.

**Architecture:** Layered app `routes → controllers → services → models`, plus `config/`, `middleware/`, `validation/` and `docs/`. All car state changes (`Free → Reserved → In Use → Free`) live in `services/trip.service.js`. Each one runs as a conditional atomic update (`findOneAndUpdate` with the expected status in the filter) inside a multi-document transaction that also updates the driver, so concurrent requests can't double-book. MongoDB runs as a single-node replica set (`rs0`) because transactions need one.

**Tech Stack:** Node.js 22 LTS, JavaScript (ES modules), Express 5, Mongoose 8, Zod (request validation), helmet, cors, express-rate-limit, morgan, swagger-ui-express + yaml (hand-written `openapi.yaml`), Vitest + Supertest + mongodb-memory-server (`MongoMemoryReplSet`), Docker multi-stage + Docker Compose. Optional extra: bcrypt + jsonwebtoken.

**Spec:** `TASK.md`

## Global Constraints

- Database name: **`car-sharing`**; collections `cars` and `drivers` (plus `users` only if the optional auth task is done).
- Car statuses, exactly: `Free`, `Reserved`, `In Use`, `Unavailable`, `In Service`. Default `Free`.
- Only allowed transitions: `Free→Reserved` (reserve), `Reserved→Free` (cancel), `Reserved→In Use` (start), `In Use→Free` (complete). Manual admin changes are allowed only between `Free`, `Unavailable` and `In Service`.
- HTTP codes: 200 read/update, 201 create/reserve, 204 delete, 400 validation/cast errors, 404 missing route/resource, 409 duplicate key or invalid state transition, 429 rate limit, 500 unexpected.
- Error response shape everywhere: `{ "error": { "status": <int>, "code": "<STRING>", "message": "<string>", "details"?: [...] } }`.
- All config comes from env vars (`PORT`, `MONGO_URI`, `CORS_ORIGINS`, `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX`, `NODE_ENV`, `LOG_LEVEL`; plus `JWT_SECRET`, `JWT_EXPIRES_IN` for the extra). No secrets in source. `.env` is git-ignored; `.env.example` is committed.
- Security middleware: helmet, CORS with an origin allow-list from `CORS_ORIGINS` (comma-separated), express-rate-limit.
- Swagger UI at **`GET /api-docs`**; all API routes are under the **`/api/v1`** prefix.
- `docker compose up --build` must start both the API and MongoDB with no manual steps.

## Branching & Delivery

- **Main task (Tasks 1–9):** commit on `main` and push to `origin main` at the end of Task 9. Do not merge this push with anything from the extra task.
- **Extra task (Task 10):** create branch `task-extra` from the pushed `main` (`git switch -c task-extra`), do all commits there, and push with `git push -u origin task-extra`. `main` must never contain auth code.
- Before Task 9's push, check that a remote exists (`git remote -v`). If there's none, stop and ask the user for the GitHub repo URL.

## Review Focus

1. **Concurrent reservations of one car by several drivers**: exactly one request gets 201, all the others get 409, and the driver of each failed request still has `activeCar: null`. (Test in Task 5.)
2. **One driver reserving two cars at the same time**: one succeeds, the other gets 409 and that car stays `Free` (the transaction must roll back the car update). (Test in Task 5.)
3. **Completing a trip with a final mileage below the start mileage, or a fuel level outside 0–100**: 400, and the car stays `In Use`. (Test in Task 6.)
4. **Deleting a car or driver that's part of an active run**, or PATCHing a car's status to `Reserved`/`In Use` directly: 409 / 400, with the state unchanged. (Tests in Tasks 3 and 4.)
5. **Malformed ObjectId in a path param, or unknown/ill-typed query params** (`?minFuel=abc`): 400 with `code: "VALIDATION_ERROR"`, never 500. (Tests in Tasks 1 and 4.)

---

## File Structure

```
src/
  server.js                 # connects DB, starts HTTP server, graceful shutdown
  app.js                    # createApp(): builds the Express app (no listen) – used by tests
  config/env.js             # zod-validated env → frozen `config` object
  config/db.js              # connectDB(uri), disconnectDB()
  middleware/requestLogger.js
  middleware/security.js    # helmet + cors + rateLimit, built from config
  middleware/validate.js    # validate({ params, query, body }) using zod
  middleware/notFound.js
  middleware/errorHandler.js
  utils/errors.js           # AppError, NotFoundError, ConflictError, BadRequestError
  domain/carStatus.js       # CAR_STATUS enum + assertTransition()
  models/driver.model.js
  models/car.model.js       # + sub-schemas: production, location, currentRun, trip
  validation/common.js      # objectId, pagination schemas
  validation/driver.schemas.js
  validation/car.schemas.js
  validation/trip.schemas.js
  services/driver.service.js
  services/car.service.js
  services/trip.service.js
  controllers/driver.controller.js
  controllers/car.controller.js
  controllers/trip.controller.js
  routes/index.js           # mounts /drivers, /cars, /trips under /api/v1
  routes/driver.routes.js
  routes/car.routes.js
  routes/trip.routes.js
  docs/openapi.yaml
  docs/swagger.js           # mounts swagger-ui at /api-docs
tests/
  setup/db.js               # MongoMemoryReplSet start/stop/clear helpers
  unit/carStatus.test.js
  unit/errorHandler.test.js
  integration/app.test.js
  integration/drivers.test.js
  integration/cars.test.js
  integration/trips.test.js
  integration/concurrency.test.js
Dockerfile
.dockerignore
docker-compose.yml
docker/mongo-init-replica.sh (or inline healthcheck – see Task 8)
.env.example
README.md
```

---

### Task 1: Project scaffold, config, app skeleton, errors and common middleware

**Files:**
- Create: `package.json`, `.gitignore`, `.env.example`, `vitest.config.js`, `src/config/env.js`, `src/config/db.js`, `src/app.js`, `src/server.js`, `src/utils/errors.js`, `src/middleware/{requestLogger,security,validate,notFound,errorHandler}.js`, `src/validation/common.js`, `src/routes/index.js`, `tests/setup/db.js`
- Test: `tests/unit/errorHandler.test.js`, `tests/integration/app.test.js`

**Interfaces:**
- Produces:
  - `config` (default export of `env.js`): `{ nodeEnv, port, mongoUri, corsOrigins: string[], rateLimit: { windowMs, max }, logLevel }`. The process exits with a readable message if validation fails.
  - `connectDB(uri: string): Promise<void>`, `disconnectDB(): Promise<void>`. Call `mongoose.set('strictQuery', true)` and `mongoose.set('autoIndex', true)` so indexes from Tasks 3–4 get built.
  - `createApp(): express.Application`. Order: `helmet`, `cors`, `rateLimit` (skipped when `NODE_ENV=test`), `express.json({ limit: '100kb' })`, `requestLogger` (silent in test), `GET /health → 200 {status:'ok'}`, `/api-docs`, `/api/v1` router, `notFound`, `errorHandler`.
  - `class AppError extends Error { constructor(status: number, code: string, message: string, details?: unknown) }`, plus `NotFoundError(resource, id)` → 404 `NOT_FOUND`, `ConflictError(message)` → 409 `CONFLICT`, `BadRequestError(message, details)` → 400 `VALIDATION_ERROR`.
  - `validate({ params?, query?, body? }: ZodSchema)`: middleware that parses each part. Parsed values go to `req.validated = { params, query, body }` (Express 5's `req.query` is a read-only getter, so it can't be reassigned). On failure it calls `next(new BadRequestError('Invalid request', zodIssues))`.
  - `objectId`: a zod string matching `/^[0-9a-fA-F]{24}$/`. `idParams = z.object({ id: objectId })`. `pagination = { page: coerce int ≥1 default 1, limit: coerce int 1–100 default 20 }`.
  - `errorHandler` mapping: `AppError` → its own status; mongoose `ValidationError` → 400 `VALIDATION_ERROR` (details = path/message per field); `CastError` → 400; Mongo `code === 11000` → 409 `DUPLICATE_KEY` (message names the field from `keyValue`); `SyntaxError` from the body parser (`err.type === 'entity.parse.failed'`) → 400 `INVALID_JSON`; anything else → 500 `INTERNAL_ERROR`, with a generic message in production and the stack logged.
  - `tests/setup/db.js`: `startDb(): Promise<string>` starts `MongoMemoryReplSet({ replSet: { count: 1 } })` and connects mongoose to `<uri>car-sharing-test`. Also `stopDb()` and `clearDb()` (`deleteMany` on every collection, keeping indexes).
- Async errors: Express 5 forwards rejected promises from handlers to `next(err)` on its own, so controllers are plain `async` functions with no wrapper. Note this in the README.

- [ ] **Step 1: Init project.** Run `npm init -y`, set `"type": "module"` and `"engines": { "node": ">=22" }`. Add scripts `start` (`node src/server.js`), `dev` (`node --watch --env-file=.env src/server.js`), `test` (`vitest run`), `test:unit`, `test:integration`, `coverage`. Install the runtime and dev deps listed in Tech Stack. Set `vitest.config.js` to `testTimeout: 30000` and `fileParallelism: false` (one shared in-memory replica set).
- [ ] **Step 2: Write failing tests.**
  - `errorHandler.test.js`: `maps AppError to its status and code`, `maps mongoose ValidationError to 400 with per-field details`, `maps duplicate key 11000 to 409 DUPLICATE_KEY naming the field`, `maps CastError to 400`, `maps unknown error to 500 INTERNAL_ERROR without leaking message in production`. Call the middleware with a fake `res` (`status`/`json` spies).
  - `app.test.js` (Supertest on `createApp()`): `GET /health → 200 {status:'ok'}`; `GET /api/v1/nope → 404` with `error.code === 'NOT_FOUND'`; `POST` with body `'{bad'` and `Content-Type: application/json` → 400 `INVALID_JSON`; response has the helmet header `x-content-type-options: nosniff`; a CORS preflight from an origin in `CORS_ORIGINS` gets `access-control-allow-origin` echoed back, and one from another origin doesn't.
- [ ] **Step 3: Run** `npx vitest run tests/unit/errorHandler.test.js tests/integration/app.test.js`. Expected: FAIL (modules missing).
- [ ] **Step 4: Implement** the files listed under Interfaces. `server.js` runs `connectDB` → `listen`, and on `SIGTERM`/`SIGINT` closes the server and then `disconnectDB`.
- [ ] **Step 5: Run the tests.** Expected: PASS.
- [ ] **Step 6: Commit** `feat: scaffold express app with config, security and error handling`.

### Task 2: Car status state machine (pure domain logic)

**Files:**
- Create: `src/domain/carStatus.js`
- Test: `tests/unit/carStatus.test.js`

**Interfaces:**
- Produces:
  - `CAR_STATUS = Object.freeze({ FREE: 'Free', RESERVED: 'Reserved', IN_USE: 'In Use', UNAVAILABLE: 'Unavailable', IN_SERVICE: 'In Service' })`, `CAR_STATUSES: string[]`
  - `TRIP_TRANSITIONS = { reserve: ['Free','Reserved'], cancel: ['Reserved','Free'], start: ['Reserved','In Use'], complete: ['In Use','Free'] }`
  - `MANUAL_STATUSES = ['Free','Unavailable','In Service']`
  - `assertTransition(action: 'reserve'|'cancel'|'start'|'complete', currentStatus: string): void`. Throws `ConflictError` with a message like `Cannot start trip: car is "Free", expected "Reserved"`.
  - `assertManualStatusChange(currentStatus, nextStatus): void`. Throws `BadRequestError` if `nextStatus` isn't in `MANUAL_STATUSES`, and `ConflictError` if `currentStatus` is `Reserved` or `In Use`.

- [ ] **Step 1: Write failing tests.** Use `it.each` over every (action, status) pair: only the four pairs in `TRIP_TRANSITIONS` pass, the other 16 throw `ConflictError` (status 409). `assertManualStatusChange('Free','In Service')` passes. `('Free','Reserved')` → 400. `('In Use','Unavailable')` → 409.
- [ ] **Step 2: Run** `npx vitest run tests/unit/carStatus.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: add car status state machine`.

### Task 3: Driver model and CRUD

**Files:**
- Create: `src/models/driver.model.js`, `src/validation/driver.schemas.js`, `src/services/driver.service.js`, `src/controllers/driver.controller.js`, `src/routes/driver.routes.js`
- Modify: `src/routes/index.js` (mount `/drivers`)
- Test: `tests/integration/drivers.test.js`

**Interfaces:**
- Consumes: `validate`, `idParams`, `pagination`, `NotFoundError`, `ConflictError` (Task 1).
- Produces:
  - `Driver` model, collection `drivers`. Fields:
    - `licenseNumber`: String, required, trim, uppercase, unique, `/^[A-Z0-9-]{5,20}$/`
    - `firstName`, `lastName`: String, required, trim, 2–50 chars
    - `email`: String, required, lowercase, unique, email regex
    - `phone`: String, optional, E.164 `/^\+[1-9]\d{7,14}$/`
    - `dateOfBirth`: Date, required. Validator: age ≥ 18.
    - `licenseExpiresAt`: Date, required
    - `isBlocked`: Boolean, default `false`
    - `activeCar`: ObjectId ref `Car`, default `null`. Non-null means the driver has a reservation or active trip.
    - `tripsCount`: Number, default 0, min 0
    - `timestamps: true`
  - Virtual `fullName`. `toJSON` includes virtuals and drops `__v`.
  - Indexes: unique `licenseNumber`, unique `email`, compound `{ lastName: 1, firstName: 1 }`, `{ activeCar: 1 }`.
  - Method `driver.canBook(now = new Date()): { ok: boolean, reason?: string }`. Returns not ok if `isBlocked`, if the licence expired, or if `activeCar` is set.
  - Service:
    - `listDrivers({ page, limit, search?, isBlocked?, hasActiveTrip? })` → `{ items, page, limit, total }`. `search` is an escaped case-insensitive regex in `$or` over `firstName`/`lastName`/`licenseNumber`. `hasActiveTrip` maps to `activeCar: { $ne: null }` or `null`. Populates `activeCar` with `vin registrationNumber status`.
    - `getDriver(id)`
    - `createDriver(data)`
    - `updateDriver(id, data)`: `findByIdAndUpdate(id, { $set: data }, { new: true, runValidators: true })`
    - `deleteDriver(id)`: 409 if `activeCar` isn't null
  - Routes: `GET /drivers`, `GET /drivers/:id`, `POST /drivers` (201), `PATCH /drivers/:id`, `PUT /drivers/:id` (full replace, all required fields), `DELETE /drivers/:id` (204). Zod body schemas must reject `activeCar` and `tripsCount` (system-managed), so use `.strict()`.

- [ ] **Step 1: Write failing tests** in `drivers.test.js` (`beforeAll startDb`, `afterEach clearDb`, `afterAll stopDb`):
  - `POST creates driver → 201, licenseNumber uppercased, isBlocked false, activeCar null`
  - `POST missing lastName → 400 VALIDATION_ERROR, details mention lastName`
  - `POST under-18 dateOfBirth → 400`
  - `POST duplicate licenseNumber → 409 DUPLICATE_KEY`
  - `POST with activeCar in body → 400`
  - `GET /drivers?search=smi returns only matching drivers with total`
  - `GET /drivers/:id with malformed id → 400; with unknown valid id → 404`
  - `PATCH updates phone → 200`
  - `PATCH with invalid email → 400`
  - `DELETE → 204, then GET → 404`
  - `DELETE driver with activeCar set → 409` (set `activeCar` straight through the model to create this state)
- [ ] **Step 2: Run** `npx vitest run tests/integration/drivers.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the model, schemas, service, controller and routes.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: driver model and CRUD`.

### Task 4: Car model and CRUD with filtering and geo search

**Files:**
- Create: `src/models/car.model.js`, `src/validation/car.schemas.js`, `src/services/car.service.js`, `src/controllers/car.controller.js`, `src/routes/car.routes.js`
- Modify: `src/routes/index.js` (mount `/cars`)
- Test: `tests/integration/cars.test.js`

**Interfaces:**
- Consumes: `CAR_STATUSES`, `assertManualStatusChange` (Task 2); `Driver` (Task 3).
- Produces:
  - Sub-schemas (`{ _id: false }` unless noted):
    - `productionSchema`: `{ make: req String, model: req String, year: req Number 1990..currentYear+1, color: String, manufacturedAt?: Date }`
    - `locationSchema` (GeoJSON): `{ type: { enum: ['Point'], default: 'Point' }, coordinates: [Number] }`, validated as `[lng ∈ −180..180, lat ∈ −90..90]`, length 2
    - `currentRunSchema`: `{ driver: ObjectId ref Driver req, reservedAt: Date default now, startedAt: Date, startMileage: Number, startFuelLevel: Number }`
    - `tripSchema` (keeps `_id`): `{ driver: ObjectId ref Driver req, driverSnapshot: { firstName, lastName, licenseNumber }, reservedAt, startedAt: req, endedAt: req, startMileage: req, endMileage: req, startFuelLevel: req, endFuelLevel: req, distance: Number }`. `distance` is set in a `pre('validate')` hook as `endMileage - startMileage`, and the hook also rejects `endedAt < startedAt`.
  - `Car` model, collection `cars`:
    - `vin`: String, required, uppercase, unique, `/^[A-HJ-NPR-Z0-9]{17}$/`
    - `registrationNumber`: String, required, uppercase, trim, unique
    - `production`: `productionSchema`, required
    - `status`: enum `CAR_STATUSES`, default `Free`
    - `fuelLevel`: Number, 0–100, default 100
    - `mileage`: Number, min 0, default 0
    - `location`: `locationSchema`, required
    - `currentRun`: `currentRunSchema`, default `null`
    - `history`: `[tripSchema]`, default `[]`
    - `timestamps: true`
  - Hook: `pre('save')` checks consistency. `status` in `['Reserved','In Use']` ⇔ `currentRun` is set, otherwise a `ValidationError`.
  - Indexes: unique `vin`, unique `registrationNumber`, `{ location: '2dsphere' }`, compound `{ status: 1, fuelLevel: -1 }`, compound `{ 'production.make': 1, 'production.model': 1 }`, `{ 'currentRun.driver': 1 }` (sparse), `{ 'history.driver': 1 }`.
  - Default projection for list/get excludes `history` (it can grow large). `GET /cars/:id?includeHistory=true` includes it and populates `history.driver` and `currentRun.driver` (`firstName lastName licenseNumber`).
  - Service:
    - `listCars(query)` → `{ items, page, limit, total }`. Filters: `status` (one or a comma list → `$in`), `make`, `model`, `minFuel` (`$gte`), `minYear`/`maxYear` (`$gte`/`$lte` on `production.year`), `maxMileage` (`$lte`), `near=lng,lat` + `maxDistance` meters default 5000 (`$nearSphere` with `$geometry`; with `near`, skip `countDocuments` and return `total = items.length`, because `$nearSphere` doesn't support count), `sort` in `['mileage','-mileage','fuelLevel','-fuelLevel','createdAt','-createdAt']`.
    - `getCar(id, { includeHistory })`
    - `createCar(data)`
    - `updateCar(id, data)`: if `data.status` is present, call `assertManualStatusChange(current.status, data.status)`. Apply with `$set`.
    - `deleteCar(id)`: 409 if the status is `Reserved` or `In Use`.
  - Zod create/update schemas are `.strict()` and reject `currentRun`, `history` and `mileage` decreases (on PATCH, the service checks `data.mileage >= current.mileage`, else 400).
  - Routes: `GET /cars`, `GET /cars/:id`, `POST /cars` (201), `PATCH /cars/:id`, `PUT /cars/:id`, `DELETE /cars/:id` (204).

- [ ] **Step 1: Write failing tests** in `cars.test.js`:
  - `POST creates car → 201, status Free, fuelLevel 100, history not in response`
  - `POST invalid VIN (16 chars / contains I) → 400`
  - `POST location lng 200 → 400`
  - `POST duplicate vin → 409; duplicate registrationNumber → 409`
  - `GET /cars?status=Free,In Service&minFuel=50 returns only matching`
  - `GET /cars?minYear=2020&maxYear=2022 filters on production.year`
  - `GET /cars?near=27.56,53.90&maxDistance=1000 returns only the nearby car, nearest first`
  - `GET /cars?minFuel=abc → 400` and `?sort=hack → 400`
  - `PATCH status Free→In Service → 200`
  - `PATCH status → Reserved → 400`
  - `PATCH on Reserved car (seeded via model with currentRun) status → Free → 409`
  - `PATCH mileage lower than current → 400`
  - `PATCH with currentRun in body → 400`
  - `DELETE Free car → 204; DELETE In Use car → 409`
  - `GET /cars/:id?includeHistory=true returns history with populated driver`
- [ ] **Step 2: Run** `npx vitest run tests/integration/cars.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: car model, CRUD, filtering and geo search`.

### Task 5: Reservation, cancellation and trip start (transactions + concurrency)

**Files:**
- Create: `src/services/trip.service.js`, `src/validation/trip.schemas.js`, `src/controllers/trip.controller.js`, `src/routes/trip.routes.js`
- Modify: `src/routes/index.js` (mount `/trips`)
- Test: `tests/integration/trips.test.js`, `tests/integration/concurrency.test.js`

**Interfaces:**
- Consumes: `Car`, `Driver`, `assertTransition`, `ConflictError`, `NotFoundError`.
- Produces:
  - `reserveCar({ carId, driverId }): Promise<Car>`
  - `cancelReservation({ carId }): Promise<Car>`
  - `startTrip({ carId }): Promise<Car>`
  - Routes (all return the updated car with `currentRun.driver` populated):
    - `POST /trips/reservations` body `{ carId, driverId }` → 201
    - `DELETE /trips/reservations/:carId` → 200
    - `POST /trips/:carId/start` → 200
  - Internal helper `withTransaction(fn: (session) => Promise<T>): Promise<T>` wraps `mongoose.connection.transaction(fn)`. It retries transient write conflicts automatically, and `ConflictError`s thrown inside abort the transaction.
- Algorithm (the part the tests alone don't pin down):
  - **reserve**, inside the transaction:
    1. Load the driver with the session; if missing, 404. Run `driver.canBook()`; if not ok, 409 with the reason (blocked / licence expired / already has an active car).
    2. `Car.findOneAndUpdate({ _id: carId, status: 'Free' }, { $set: { status: 'Reserved', currentRun: { driver, reservedAt: now } } }, { new: true, session, runValidators: true })`. If that returns null, run `Car.findById` to choose between 404 and `assertTransition('reserve', car.status)` → 409.
    3. `Driver.findOneAndUpdate({ _id: driverId, activeCar: null }, { $set: { activeCar: carId } }, { session })`. If null, throw 409 `Driver already has an active reservation or trip`. That aborts the transaction, so the car update rolls back.

    The conditional filters (`status: 'Free'`, `activeCar: null`) make each document update atomic and race-safe. The transaction makes the pair all-or-nothing.
  - **cancel**: conditional update `{ status: 'Reserved' }` → `$set status Free` + `$unset currentRun`, plus a driver `$set activeCar: null`, in one transaction.
  - **start**: conditional update `{ _id, status: 'Reserved' }` → `$set: { status: 'In Use', 'currentRun.startedAt': now }`, plus `startMileage`/`startFuelLevel` copied from the car. Use an update **pipeline** (`[{ $set: { status: 'In Use', 'currentRun.startedAt': '$$NOW', 'currentRun.startMileage': '$mileage', 'currentRun.startFuelLevel': '$fuelLevel' } }]`) so it stays one atomic op. Single document, no transaction needed; explain this in the README's atomicity section.

- [ ] **Step 1: Write failing tests** in `trips.test.js`:
  - `reserve Free car → 201, car Reserved, currentRun.driver populated, driver.activeCar === carId`
  - `reserve with unknown carId → 404; unknown driverId → 404; malformed id → 400`
  - `reserve car in each of Reserved/In Use/Unavailable/In Service → 409` (`it.each`)
  - `reserve by blocked driver → 409; by driver with expired licence → 409`
  - `cancel reservation → car Free, currentRun null, driver.activeCar null`
  - `cancel on Free car → 409`
  - `start on Reserved car → 200, status In Use, currentRun.startMileage equals car mileage, startedAt set`
  - `start on Free car → 409; start on In Use car → 409`
- [ ] **Step 2: Write failing tests** in `concurrency.test.js`:
  - `10 parallel reservations of one car by 10 drivers → exactly one 201, nine 409; exactly one driver has activeCar set`
  - `one driver reserving 5 cars in parallel → exactly one 201; the other 4 cars remain Free with no currentRun`
- [ ] **Step 3: Run** `npx vitest run tests/integration/trips.test.js tests/integration/concurrency.test.js`. Expected: FAIL.
- [ ] **Step 4: Implement** the service, schemas, controller and routes.
- [ ] **Step 5: Run.** Expected: PASS. Run the concurrency file 3 times to check it's not flaky.
- [ ] **Step 6: Commit** `feat: reservation, cancellation and trip start with transactions`.

### Task 6: Trip completion, history and trip queries

**Files:**
- Modify: `src/services/trip.service.js`, `src/validation/trip.schemas.js`, `src/controllers/trip.controller.js`, `src/routes/trip.routes.js`
- Test: `tests/integration/trips.test.js` (extend)

**Interfaces:**
- Produces:
  - `completeTrip({ carId, mileage, fuelLevel, location? }): Promise<{ car, trip }>`. Body: `mileage` (final odometer, number ≥ 0), `fuelLevel` (0–100), optional `location` (GeoJSON Point of the drop-off).
  - `listTrips({ driverId?, carId?, from?, to?, page, limit })`: an aggregation over `cars`: `$match` (`history.driver` when `driverId` is given) → `$unwind: '$history'` → `$match` on the unwound fields (`history.endedAt` `$gte from`/`$lte to`) → `$sort: { 'history.endedAt': -1 }` → `$facet` for paging and total → `$lookup` drivers. Each item: `{ tripId, car: { _id, vin, registrationNumber }, driver: {...}, startedAt, endedAt, startMileage, endMileage, distance, startFuelLevel, endFuelLevel, fuelUsed }`.
  - `getDriverStats(driverId)`: aggregation returning `{ tripsCount, totalDistance, totalDurationMinutes }`.
  - Routes:
    - `POST /trips/:carId/complete` → 200 `{ car, trip }`
    - `GET /trips?driverId&carId&from&to&page&limit`
    - `GET /drivers/:id/trips` (same service, `driverId` fixed)
    - `GET /drivers/:id/stats`
    - `DELETE /trips/:carId/history/:tripId` → 204. Removes an erroneous history entry with `Car.updateOne({ _id: carId, 'history._id': tripId }, { $pull: { history: { _id: tripId } } })`. If `matchedCount === 0`, 404. (This is where `$pull` is used.)
- Algorithm for **complete**, in one transaction:
  1. Load the car with the session. If missing, 404. Run `assertTransition('complete', car.status)` (this covers "completing a trip that has not started": a `Reserved` car → 409).
  2. Validate `mileage >= currentRun.startMileage`, else 400 `BadRequestError`.
  3. Load the driver for `driverSnapshot`.
  4. `Car.findOneAndUpdate({ _id, status: 'In Use' }, { $set: { status: 'Free', mileage, fuelLevel, location? }, $push: { history: trip }, $unset: { currentRun: '' } }, { session, new: true, runValidators: true })`. If null, 409 (a concurrent completion won the race).
  5. `Driver.updateOne({ _id: driverId }, { $set: { activeCar: null }, $inc: { tripsCount: 1 } }, { session })`.

  Use `$push` with a constructed subdoc so the `tripSchema` validation and the `distance` hook run. If the hook doesn't fire through `findOneAndUpdate`, compute `distance` in the service and keep the hook for `save()` paths. Document whichever happens.

- [ ] **Step 1: Write failing tests** (extend `trips.test.js`):
  - `full flow Free→Reserved→In Use→Free: car mileage/fuelLevel updated, currentRun null, history length 1 with driver, startedAt, endedAt, startMileage, endMileage, startFuelLevel, endFuelLevel, distance = end−start; driver.activeCar null, tripsCount 1`
  - `complete on Reserved car → 409; on Free car → 409`
  - `complete with mileage below startMileage → 400, car still In Use`
  - `complete with fuelLevel 120 → 400; missing mileage → 400`
  - `driver can reserve again after completion → 201`
  - `GET /trips?driverId= returns that driver's trips newest first with total`
  - `GET /trips?from=<future date> → empty items`
  - `GET /drivers/:id/stats after two trips → tripsCount 2, totalDistance = sum`
  - `DELETE /trips/:carId/history/:tripId → 204, history length decreases; unknown tripId → 404`
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the full suite** with `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: trip completion, history and trip queries`.

### Task 7: Swagger / OpenAPI documentation

**Files:**
- Create: `src/docs/openapi.yaml`, `src/docs/swagger.js`
- Modify: `src/app.js`
- Test: `tests/integration/app.test.js` (extend)

**Interfaces:**
- `mountSwagger(app)`: loads the YAML with `yaml.parse`, serves the UI at `/api-docs` and the raw spec at `/api-docs.json`.
- OpenAPI 3.0.3 content:
  - `servers: [{ url: '/api/v1' }]`
  - `components.schemas`: `Car`, `CarCreate`, `CarUpdate`, `Production`, `GeoPoint`, `CurrentRun`, `Trip`, `Driver`, `DriverCreate`, `DriverUpdate`, `ReservationRequest`, `CompleteTripRequest`, `Paginated*`, `Error`
  - `components.parameters`: `IdParam`, `Page`, `Limit`, plus the car filter params
  - `components.responses`: `BadRequest`, `NotFound`, `Conflict`, `TooManyRequests`, `InternalError`, each with an `example`
  - Every path from Tasks 3–6 with its params, request body example, success response example, and every error status it can return (per the Global Constraints)
  - Tags: `Cars`, `Drivers`, `Trips`

- [ ] **Step 1: Write failing tests**: `GET /api-docs/ → 200 text/html`; `GET /api-docs.json → 200` with `openapi` starting `3.`; and a check that every Express route path registered in `routes/` (hard-coded list in the test) appears in `paths`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Write the spec and mount it.** Validate with `npx @redocly/cli lint src/docs/openapi.yaml` (dev-time only, no install needed). Expected: no errors.
- [ ] **Step 4: Run the tests.** Expected: PASS. Then start the app (`npm run dev` against a local or compose Mongo) and open `http://localhost:3000/api-docs` to check a "Try it out" call works.
- [ ] **Step 5: Commit** `docs: add OpenAPI spec and Swagger UI`.

### Task 8: Docker and Docker Compose

**Files:**
- Create: `Dockerfile`, `.dockerignore`, `docker-compose.yml`
- Modify: `.env.example`

**Interfaces:**
- `Dockerfile`, multi-stage:
  - `deps`: `node:22-alpine`, `npm ci --omit=dev`
  - `build/test` (optional target `test`): full `npm ci`, copy source
  - `runtime`: `node:22-alpine`, `ENV NODE_ENV=production`, copy `node_modules` from `deps` and `src` + `package.json`, `USER node`, `EXPOSE 3000`, `HEALTHCHECK` via `wget -qO- localhost:3000/health`, `CMD ["node","src/server.js"]`. No `.env` copied.
- `.dockerignore`: `node_modules`, `.git`, `.env*` (but not `.env.example`), `tests`, `coverage`, `docs/superpowers`.
- `docker-compose.yml`:
  - `mongo`: `mongo:7`, `command: ["--replSet","rs0","--bind_ip_all"]`, volume `mongo-data:/data/db`, network `car-sharing-net`. Healthcheck: `mongosh --quiet --eval "try { rs.status().ok } catch (e) { rs.initiate({_id:'rs0',members:[{_id:0,host:'mongo:27017'}]}).ok }"`, which initialises the replica set on first run. No host port by default (optionally `27017:27017` for Compass, commented).
  - `api`: `build: .`, `env_file: .env`, `environment: MONGO_URI=mongodb://mongo:27017/car-sharing?replicaSet=rs0`, `ports: ["${PORT:-3000}:3000"]`, `depends_on: { mongo: { condition: service_healthy } }`, network `car-sharing-net`, `restart: unless-stopped`.
  - Top-level `volumes: { mongo-data: {} }`, `networks: { car-sharing-net: {} }`.

- [ ] **Step 1: Write the files.**
- [ ] **Step 2: Verify** with `cp .env.example .env && docker compose up --build -d`, then `docker compose ps`. Expected: both services `healthy`.
- [ ] **Step 3: Smoke test** with `curl localhost:3000/health`, then via curl: create driver → create car → reserve → start → complete. Expected: 201/201/201/200/200, and the final car `status: "Free"` with history length 1. That proves transactions work against the compose replica set.
- [ ] **Step 4: Verify persistence** with `docker compose down && docker compose up -d`, then `GET /api/v1/cars`. Expected: the car is still there. Run `docker image ls` and expect the runtime image under ~200 MB.
- [ ] **Step 5: Commit** `build: add multi-stage Dockerfile and compose with mongo replica set`.

### Task 9: README

**Files:**
- Create: `README.md`

- [ ] **Step 1: Write the README** with these sections: project description; architecture (layer diagram + folder tree + request lifecycle through middleware); data model (Car/Driver fields, sub-schemas, embedded vs referenced and why: history is embedded in the car per the spec, the driver is referenced and a snapshot is kept); state machine diagram; concurrency and atomicity (conditional updates vs transactions, why a replica set is needed); indexes table (index → which query it serves); endpoints table; env vars table; run with Docker; run locally; run tests and coverage; Swagger URL `http://localhost:3000/api-docs`; a short "theory" appendix covering ORM vs ODM vs query builder vs raw SQL, ACID vs BASE, and single-document atomicity vs multi-document transactions (useful prep for the oral review).
- [ ] **Step 2: Verify** that every command in the README runs on a clean clone (`git clone` into a temp dir → follow the README).
- [ ] **Step 3: Commit** `docs: add README`.
- [ ] **Step 4: Final check on `main`:** run `npm test` and `docker compose up --build -d`. Expected: all tests pass and both containers are healthy.
- [ ] **Step 5: Push the main task** with `git remote -v` (ask the user for the URL if it's empty), then `git push -u origin main`. Expected: `main` is on GitHub with Tasks 1–9 and no auth code.

### Task 10 (optional extra): Users, JWT auth and RBAC

Do this only after Tasks 1–9 are green **and pushed on `main`**. All work for this task happens on branch **`task-extra`**.

- [ ] **Step 0: Create the branch** with `git switch main && git pull && git switch -c task-extra`. Expected: `git branch --show-current` prints `task-extra`.

**Files:**
- Create: `src/models/user.model.js`, `src/services/auth.service.js`, `src/controllers/auth.controller.js`, `src/routes/auth.routes.js`, `src/middleware/auth.js`, `src/validation/auth.schemas.js`
- Modify: `src/config/env.js` (`JWT_SECRET` required, min 32 chars; `JWT_EXPIRES_IN` default `1h`), route files, `openapi.yaml` (`bearerAuth` security scheme), existing integration tests (helper `authHeader(role)`)
- Test: `tests/integration/auth.test.js`

**Interfaces:**
- `User` model:
  - `email`: unique, lowercase
  - `passwordHash`: `select: false`
  - `role`: enum `['admin','driver']`, default `driver`
  - `driver`: ObjectId ref `Driver`, optional
  - `timestamps: true`
  - `pre('save')` hook hashes with bcrypt (cost 12) when the password is modified. Method `comparePassword(plain)`. `toJSON` never includes the hash.
- Routes:
  - `POST /auth/register` `{ email, password (≥8, 1 letter + 1 digit) }` → 201 user. Duplicate email → 409.
  - `POST /auth/login` → 200 `{ token }`. Wrong credentials → 401 `INVALID_CREDENTIALS` (same message for an unknown email and a wrong password).
  - `GET /auth/me`.
- Middleware:
  - `authenticate`: Bearer → `jwt.verify` → `req.user = { id, role, driverId }`. Missing or invalid token → 401.
  - `authorize(...roles)` → 403.
- Access rules:
  - Car and driver write operations: `admin`.
  - Reads: any authenticated user.
  - Reserve/start/complete/cancel: `admin`, or a `driver` acting only as their own linked `driverId`, else 403.
- Add 401/403 to the error constants and the OpenAPI responses.

- [ ] **Step 1: Write failing tests:** `register → 201 and password not in response, DB stores bcrypt hash ≠ plain`; `duplicate email → 409`; `login ok → token; wrong password → 401`; `POST /cars without token → 401; with driver token → 403; with admin token → 201`; `driver reserving for another driverId → 403`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Update the existing tests to send the admin header.
- [ ] **Step 4: Run** `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: JWT auth and role-based access control` (on `task-extra`). Add an "Authentication" section to the README in the same commit.
- [ ] **Step 6: Push the extra branch** with `git push -u origin task-extra`. Expected: the branch is on GitHub and `main` is unchanged (`git log origin/main` doesn't show the auth commit).
