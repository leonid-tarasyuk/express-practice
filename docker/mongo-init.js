// Run by the mongo image on first start (empty data volume), authenticated as the root user.
// Creates the API's own user with access to the car-sharing database only.
db.getSiblingDB('car-sharing').createUser({
  user: process.env.MONGO_APP_USERNAME,
  pwd: process.env.MONGO_APP_PASSWORD,
  roles: [{ role: 'readWrite', db: 'car-sharing' }],
});
