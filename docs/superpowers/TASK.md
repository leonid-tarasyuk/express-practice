# Task 8 - Express Practice

## 📖 Description

In this task, you will reinforce your backend development skills through practical work by developing a REST API for managing data in a car-sharing service.

You will practice building REST APIs with Express, working with MongoDB through Mongoose, implementing business logic, handling errors, securing an application, and containerizing services with Docker.

## 🛠️ Practical Part

You need to develop a **REST API for a car-sharing service**.

The application must:

- manage cars and drivers;
- reserve a car for a driver;
- start and complete a trip;
- store the history of completed trips;
- use MongoDB with Mongoose;
- implement request validation and centralized error handling;
- provide basic API security;
- run in Docker containers;
- provide Swagger / OpenAPI documentation for the API.

The main car workflow is:

**Free → Reserved → In Use → Free**

When a trip is completed, the trip data must be saved to the history.

## 📌 Requirements

### Express.js and API Architecture

- The application must use **Express** to implement the REST API with correct HTTP methods, status codes, JSON responses and error handling.
- The application must use Express routing with separate routers for different resources (cars, drivers, trips).
- The application must use **middleware** for common application tasks, such as request logging, input validation and error handling.
- The application must use `express.json()` to parse incoming JSON request bodies.
- The application must implement centralized error-handling middleware to handle application errors consistently.
- A 404 handler must be implemented for undefined routes and missing resources.
- The application must correctly handle asynchronous errors in controllers.
- Input validation must be implemented for incoming requests, including route parameters, query parameters and request bodies.
- The application must return appropriate HTTP status codes, including 400, 404, 409 and 500.
- The application must use environment variables for configuration.

### Security

- Basic API security must be implemented usin&#x67;**&#x20;CORS and Rate Limiting**.
- CORS must be configured to control which origins can access the API.
- Rate limiting must be implemented to prevent excessive requests.
- Sensitive configuration data must not be hardcoded in the source code.

### MongoDB and Mongoose

- The application must use a MongoDB database named **car-sharing** with collections for cars and drivers.
- **Car** and **Driver** models must be created using Mongoose, including schemas, sub-schemas, validation, default values and the required relationships between models.
- The application must use appropriate MongoDB data types and Mongoose schema definitions.
- Relationships between documents must be implemented using embedded documents and/or references (`ObjectId` and `ref`), depending on the data structure.
- Mongoose `populate()` must be used where appropriate to retrieve related documents.
- Mongoose validation must be implemented to ensure that documents contain valid data before being saved.
- Mongoose middleware (hooks) should be used where appropriate for operations that require additional processing before or after database operations.

### Car and Driver Models

- A car must contain **VIN, registration number, production information, status, fuel level, mileage, GeoJSON location, current run and bookings/trip history**.
- Allowed car statuses: **Free, Reserved, In Use, Unavailable, In Service**.
- A driver must contain a **license number, first name, last name** and the necessary data for booking.
- Appropriate validation rules and default values must be configured for both models.
- Unique fields, such as VIN, registration number and license number, must be protected against duplicates.

### CRUD Operations

- Full **CRUD** must be implemented for cars.
- Full **CRUD** must be implemented for drivers.
- MongoDB queries must support filtering and retrieving documents using appropriate query operators.
- MongoDB update operators such as `$set`, `$push`, `$pull` and `$inc` must be used where appropriate.

### Car Reservation and Trip Management

- A **car reservation** flow must be implemented, including checking car availability and validating driver data. The car must transition from Free to Reserved.
- A **trip start** flow must be implemented for a reserved car. The car must transition from Reserved to In Use.
- A **trip completion** flow must be implemented. After completion, the car must transition from In Use to Free and the trip data must be saved to the history.
- When completing a trip, **status, mileage and fuel level** must be updated correctly and the current trip data must be cleared.
- Trip history must contain at least the driver information, trip start and end times, initial and final mileage and fuel level.
- The application must prevent invalid state transitions, such as starting a trip for a car that is not Reserved or completing a trip that has not started.
- A car cannot be reserved or a trip cannot be started for a car in the Unavailable, In Service, or In Use state.
- A driver cannot have multiple active trips at the same time.
- The application must prevent conflicting bookings and handle concurrent reservation requests correctly.
- MongoDB atomic operations must be used where appropriate. Multi-document transactions should be used when multiple related documents must be updated as one atomic operation.

### MongoDB Indexes and Queries

- Appropriate MongoDB indexes must be created to optimize frequently used queries.
- Unique indexes must be configured for fields that require unique values, such as VIN, registration number and driver's license number.
- Compound indexes should be considered for queries involving multiple fields.
- Geospatial indexes must be used for location-based searches if the GeoJSON extra feature is implemented.
- MongoDB aggregation pipelines may be used for more complex data retrieval and processing when appropriate.

### Application Structure

- The application structure must be divided into logical layers, such as **routes, controllers, services and models**.
- Routes must define API endpoints and connect them to the appropriate controllers.
- Controllers must handle HTTP requests and responses.
- Services must contain business logic and coordinate operations between models.
- Models must define database schemas, validation and relationships.
- The application must have a separate configuration layer for environment variables and application settings.
- Reusable middleware must be separated from route and controller logic.

### Swagger / OpenAPI Documentation

- **Swagger / OpenAPI documentation** must be added for all endpoints, parameters, request bodies, responses, status codes and the main models.
- Swagger UI must be accessible after starting the application.
- The documentation must include examples of requests and responses, including possible error responses.

### Testing

- Basic tests must be implemented for the main API functionality.
- Unit tests should cover important service-level business logic.
- Integration tests should cover API endpoints and their interaction with MongoDB.
- Tests should cover successful operations as well as validation errors, missing resources and invalid car status transitions.

### Docker

- The application must be containerized using **Docker** and run together with MongoDB through **Docker Compose**.
- A Dockerfile must be created following common Docker best practices.
- A multi-stage Docker build should be used to optimize the final application image.
- Docker Compose must define the backend and MongoDB services.
- Environment variables must be used for configuration and a Docker volume must be used to persist MongoDB data.
- Containers must communicate through a shared Docker network.
- The application must connect to MongoDB using the appropriate service name and port within the Docker network.
- The application must be able to start together with MongoDB using a single Docker Compose command.

### Additional Knowledge

- Understand the differences between **ORM, ODM, Query Builders and raw SQL**.
- Understand the differences between **ACID and BASE** and the role of ACID transactions in MongoDB.
- Understand the differences between single-document atomicity and multi-document transactions in MongoDB.

### Additional Task (not necessary)

- Implement user registration with input validation and email uniqueness checks.
- Store passwords securely using password hashing (e.g., bcrypt).
- Implement user login with credential verification.
- Use JWT (JSON Web Tokens) for authentication.
- Implement middleware to verify JWT tokens and protect private API endpoints.
- Implement role-based access control (RBAC) with different user roles (e.g., Admin and Driver).
- Restrict access to car and driver management operations based on the user's role.
- If the authentication and authorization feature is implemented, create a User model containing the user's email, hashed password, role, and any other necessary authentication-related fields.
- If authentication and authorization are implemented, use middleware to verify JWT tokens and check user permissions before allowing access to protected routes.

## 📤 Task Submission

1. GitHub repository containing:
   - source code;
   - README.md with a project description, application architecture, API documentation, environment variables and setup instructions;
   - Dockerfile and Docker Compose configuration;
   - tests for the main application functionality.
2. Link to the Swagger UI available after starting the application.
3. Instructions for running the application and tests.
4. Oral assessment with the reviewer covering Express.js, MongoDB, Mongoose and Docker concepts.
5. **Deadline — 2 weeks.**

## ✅ Evaluation Criteria

- The application launches and works without errors.
- A REST API is implemented using **Express**.
- Routes, controllers, services and models are properly separated.
- Middleware is implemented and used correctly.
- Request validation and centralized error handling are implemented.
- Appropriate HTTP status codes are returned.
- Basic API security is implemented using Helmet, CORS and Rate Limiting.
- Full CRUD is implemented for cars and drivers.
- **MongoDB** and **Mongoose** are used.
- Car and Driver models are created and correctly configured, including schemas, sub-schemas, validation, default values and relationships.
- Mongoose references and `populate()` are used correctly where appropriate.
- Appropriate MongoDB indexes are configured.
- The **Free → Reserved → In Use → Free** workflow is implemented.
- Trip completion is implemented with trip data saved to the history.
- The car's **status, mileage and fuel level** are updated correctly.
- Restrictions are implemented for cars and drivers with active trips.
- Concurrent reservation requests are handled correctly.
- MongoDB atomic operations and transactions are used appropriately.
- Swagger / OpenAPI documentation is provided for all endpoints.
- Basic unit and integration tests are provided.
- The backend and MongoDB run through **Docker Compose**.
- Dockerfile follows common best practices and uses a multi-stage build.
- Environment variables, Docker networking and a Docker volume for MongoDB are configured correctly.
- The repository contains a README with setup instructions.
- *Extra*: User registration and login are implemented correctly.
- *Extra*: Passwords are securely hashed and never stored in plain text.
- *Extra*: JWT-based authentication is implemented correctly.
- *Extra*: Private API endpoints are protected using authentication middleware.
- *Extra*: Role-based access control is implemented correctly.
- More than **80% correct answers** to the reviewer's questions.

## 🔗 Resources

**Express.js**

- [Express Documentation](https://expressjs.com/?utm_source=chatgpt.com)
- [Express npm](https://www.npmjs.com/package/express?utm_source=chatgpt.com)
- [Using Middleware](https://expressjs.com/en/guide/using-middleware.html?utm_source=chatgpt.com)
- [Error Handling](https://expressjs.com/en/guide/error-handling.html?utm_source=chatgpt.com)
- [Security Best Practices](https://expressjs.com/en/advanced/best-practice-security.html?utm_source=chatgpt.com)

**MongoDB**

- [MongoDB Documentation](https://www.mongodb.com/docs/?utm_source=chatgpt.com)
- [CRUD Operations](https://www.mongodb.com/docs/manual/crud/?utm_source=chatgpt.com)
- [Indexes](https://www.mongodb.com/docs/manual/indexes/?utm_source=chatgpt.com)
- [Transactions](https://www.mongodb.com/docs/manual/core/transactions/?utm_source=chatgpt.com)
- [Aggregation Pipeline](https://www.mongodb.com/docs/manual/aggregation/?utm_source=chatgpt.com)

**Mongoose**

- [Mongoose Documentation](https://mongoosejs.com/docs/?utm_source=chatgpt.com)
- [Schemas](https://mongoosejs.com/docs/guide.html?utm_source=chatgpt.com)
- [Validation](https://mongoosejs.com/docs/validation.html?utm_source=chatgpt.com)
- [Subdocuments](https://mongoosejs.com/docs/subdocs.html?utm_source=chatgpt.com)
- [Populate](https://mongoosejs.com/docs/populate.html?utm_source=chatgpt.com)
- [Transactions](https://mongoosejs.com/docs/transactions.html?utm_source=chatgpt.com)

**Docker**

- [Docker Documentation](https://docs.docker.com/?utm_source=chatgpt.com)
- [Dockerfile Reference](https://docs.docker.com/reference/dockerfile/?utm_source=chatgpt.com)
- [Docker Build Best Practices](https://docs.docker.com/build/building/best-practices/?utm_source=chatgpt.com)
- [Multi-stage Builds](https://docs.docker.com/build/building/multi-stage/?utm_source=chatgpt.com)
- [Docker Compose Documentation](https://docs.docker.com/compose/?utm_source=chatgpt.com)
- [Docker Volumes](https://docs.docker.com/engine/storage/volumes/?utm_source=chatgpt.com)
- [Docker Networking](https://docs.docker.com/engine/network/?utm_source=chatgpt.com)

**Swagger / OpenAPI**

- [Swagger / OpenAPI Documentation](https://swagger.io/docs/?utm_source=chatgpt.com)
- [OpenAPI Specification](https://spec.openapis.org/oas/latest.html?utm_source=chatgpt.com)
