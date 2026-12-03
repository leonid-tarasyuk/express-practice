import config from './config/env.js';
import { connectDB, disconnectDB, assertReplicaSet } from './config/db.js';
import { createApp } from './app.js';
import { ensureAdmin } from './services/auth.service.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

try {
  await connectDB(config.mongoUri);
} catch (err) {
  // The URI is not logged: it may contain credentials.
  console.error(`Could not connect to MongoDB (check MONGO_URI): ${err.message}`);
  process.exit(1);
}

try {
  await assertReplicaSet();
} catch (err) {
  console.error(err.message);
  await disconnectDB().catch(() => {});
  process.exit(1);
}

if (config.admin) {
  try {
    const result = await ensureAdmin(config.admin);
    console.log(`Admin user ${config.admin.email}: ${result}`);
  } catch (err) {
    console.error(`Could not create the admin user: ${err.message}`);
    await disconnectDB().catch(() => {});
    process.exit(1);
  }
}

const server = createApp().listen(config.port, () => {
  console.log(`Listening on port ${config.port}`);
});

let shuttingDown = false;

function shutdown(signal) {
  // A second signal (e.g. Ctrl+C pressed twice) must not start a second close/disconnect.
  if (shuttingDown) {
    console.log(`${signal} received again, shutdown already in progress`);
    return;
  }
  shuttingDown = true;
  console.log(`${signal} received, shutting down`);

  // Do not hang forever on connections that never close.
  setTimeout(() => {
    console.error('Graceful shutdown timed out, forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();

  server.close(async (err) => {
    if (err) console.error(err);
    try {
      await disconnectDB();
    } catch (dbErr) {
      console.error(dbErr);
      process.exit(1);
    }
    process.exit(err ? 1 : 0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
