import mongoose from 'mongoose';
import { User } from '../../src/models/user.model.js';
import { signToken } from '../../src/services/auth.service.js';

let seq = 0;

// Inserts a user straight into the collection (no bcrypt cost: it never logs in with a password)
// and returns an Authorization header with a token for it.
export async function authHeader(role = 'admin', { driverId = null } = {}) {
  const _id = new mongoose.Types.ObjectId();
  const now = new Date();
  await User.collection.insertOne({
    _id,
    email: `${role}-${process.pid}-${seq++}@test.local`,
    passwordHash: 'not-a-real-hash',
    role,
    driver: driverId ? new mongoose.Types.ObjectId(String(driverId)) : null,
    createdAt: now,
    updatedAt: now,
  });
  return { Authorization: `Bearer ${signToken({ _id, role, driver: driverId })}` };
}
