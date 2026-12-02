import config from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { createApp } from './app.js';

await connectDB(config.mongoUri);
const server = createApp().listen(config.port, () => {
  console.log(`Listening on port ${config.port}`);
});

function shutdown() {
  server.close(async () => {
    await disconnectDB();
    process.exit(0);
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
