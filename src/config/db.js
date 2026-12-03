import mongoose from 'mongoose';

mongoose.set('strictQuery', true);
mongoose.set('autoIndex', true);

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
