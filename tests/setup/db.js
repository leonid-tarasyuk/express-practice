import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

let replSet;

export async function startDb() {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const uri = replSet.getUri('car-sharing-test');
  await mongoose.connect(uri);
  return uri;
}

export async function stopDb() {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
  replSet = undefined;
}

export async function clearDb() {
  const collections = Object.values(mongoose.connection.collections);
  await Promise.all(collections.map((c) => c.deleteMany({})));
}
