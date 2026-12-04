import mongoose from 'mongoose';
import config from './env.js';

mongoose.set('strictQuery', true);
// Outside tests indexes are not built implicitly in the background: ensureIndexes() runs at start-up
// and a failure stops the server instead of going unnoticed.
mongoose.set('autoIndex', config.nodeEnv === 'test');

export async function connectDB(uri) {
  await mongoose.connect(uri);
}

export async function disconnectDB() {
  await mongoose.disconnect();
}

// Trip operations use multi-document transactions, which need a replica set.
// Resolves with the replica set name, rejects on a standalone server.
export async function assertReplicaSet(connection = mongoose.connection) {
  const hello = await connection.db.admin().command({ hello: 1 });
  if (!hello.setName) {
    throw new Error(
      'MongoDB must be a replica set (transactions). Add ?replicaSet=rs0 to MONGO_URI and run mongod ' +
        'with --replSet rs0 (see README "Run locally").',
    );
  }
  return hello.setName;
}

// Start-up: creates the indexes every registered model declares (idempotent, safe on several
// instances at once) and drops nothing. Returns { modelName: [index names not in the schema] } for
// models that have such extra indexes, so they can be reported; remove them with syncIndexes().
export async function ensureIndexes() {
  const extra = {};
  for (const model of Object.values(mongoose.models)) {
    await model.createIndexes();
    const { toDrop } = await model.diffIndexes();
    if (toDrop.length) extra[model.modelName] = toDrop;
  }
  return extra;
}

// Maintenance (npm run db:sync-indexes): makes the indexes of every registered model match its
// schema, creating missing ones and DROPPING those no longer declared, including ones created by
// hand. Returns { modelName: [dropped index names] } for models that dropped any.
export async function syncIndexes() {
  const dropped = {};
  for (const model of Object.values(mongoose.models)) {
    const names = await model.syncIndexes();
    if (names.length) dropped[model.modelName] = names;
  }
  return dropped;
}

/**
 * Runs fn(session) inside a MongoDB transaction via mongoose.connection.transaction,
 * which delegates to the driver's session.withTransaction:
 * - errors labelled TransientTransactionError (e.g. WriteConflict when two transactions
 *   touch the same document) restart fn from scratch, so fn must be idempotent apart
 *   from its writes through `session`;
 * - commits labelled UnknownTransactionCommitResult are retried;
 * - any other error (our ConflictError/NotFoundError included) aborts the transaction
 *   and is rethrown unchanged, so the error handler maps it to its own status.
 */
export function withTransaction(fn) {
  return mongoose.connection.transaction(fn);
}
