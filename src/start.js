import { connectDB, disconnectDB, assertReplicaSet, ensureIndexes } from './config/db.js';
import { createApp } from './app.js';
import { ensureAdmin } from './services/auth.service.js';
import { startReservationSweeper } from './jobs/reservationSweeper.js';

const RESERVATION_SWEEP_MS = 60_000;

// Thrown by start(): `message` is safe to log (it never contains the MongoDB URI).
export class StartupError extends Error {}

async function step(failure, fn) {
  try {
    return await fn();
  } catch (err) {
    throw new StartupError(`${failure}${err.message}`);
  }
}

/**
 * Starts the API: connect to MongoDB, check it is a replica set, create the declared indexes (warning
 * about extra ones), bootstrap the admin, listen on `port` (0 = any free port) and start the
 * reservation sweeper. On a failure it disconnects and throws a StartupError.
 * Resolves with { server, port, sweeper, stop }; stop() stops the sweeper, closes the HTTP server
 * and the MongoDB connection.
 */
export async function start({ mongoUri, port, admin = null, sweepIntervalMs = RESERVATION_SWEEP_MS, log = console }) {
  // The URI is not logged: it may contain credentials.
  await step('Could not connect to MongoDB (check MONGO_URI): ', () => connectDB(mongoUri));
  try {
    await step('', () => assertReplicaSet());
    const extra = await step('Could not build the MongoDB indexes: ', () => ensureIndexes());
    for (const [model, names] of Object.entries(extra)) {
      log.warn(
        `Indexes not declared in the ${model} schema: ${names.join(', ')} ` +
          '(kept; run "npm run db:sync-indexes" to drop them)',
      );
    }
    if (admin) {
      const result = await step('Could not create the admin user: ', () => ensureAdmin(admin));
      log.log(`Admin user ${admin.email}: ${result}`);
    }
  } catch (err) {
    await disconnectDB().catch(() => {});
    throw err;
  }

  const server = createApp().listen(port);
  try {
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
  } catch (err) {
    await disconnectDB().catch(() => {});
    throw new StartupError(`Could not listen on port ${port}: ${err.message}`);
  }
  const actualPort = server.address().port;
  log.log(`Listening on port ${actualPort}`);

  const sweeper = startReservationSweeper({ intervalMs: sweepIntervalMs, log });

  let stopping = null;
  function stop() {
    stopping ??= (async () => {
      await sweeper.stop();
      await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      await disconnectDB();
    })();
    return stopping;
  }

  return { server, port: actualPort, sweeper, stop };
}
