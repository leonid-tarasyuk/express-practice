import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import config from '../config/env.js';
import { User, BCRYPT_COST } from '../models/user.model.js';
import { Driver } from '../models/driver.model.js';
import { ROLE } from '../domain/roles.js';
import { ConflictError, InvalidCredentialsError, NotFoundError, UnauthorizedError } from '../utils/errors.js';

export const JWT_ALGORITHM = 'HS256';

// Compared against when the email is unknown, so both failure paths cost one bcrypt compare
// (no timing hint about which emails exist). Computed once, on first use.
let dummyHash;
const getDummyHash = () => (dummyHash ??= bcrypt.hash('dummy-password-0', BCRYPT_COST));

export function signToken(user) {
  const payload = { role: user.role, driverId: user.driver ? String(user.driver) : null };
  return jwt.sign(payload, config.jwt.secret, {
    algorithm: JWT_ALGORITHM,
    subject: String(user._id),
    expiresIn: config.jwt.expiresIn,
  });
}

// Throws UnauthorizedError for a missing, malformed, expired or wrongly signed token.
export function verifyToken(token) {
  let payload;
  try {
    payload = jwt.verify(token, config.jwt.secret, { algorithms: [JWT_ALGORITHM] });
  } catch (err) {
    throw new UnauthorizedError(err.name === 'TokenExpiredError' ? 'Token has expired' : 'Invalid token');
  }
  if (typeof payload.sub !== 'string' || !Object.values(ROLE).includes(payload.role)) {
    throw new UnauthorizedError('Invalid token');
  }
  return { id: payload.sub, role: payload.role, driverId: payload.driverId ?? null };
}

export async function register({ email, password }) {
  if (await User.exists({ email })) throw new ConflictError('Email is already registered');
  // A concurrent duplicate still fails on the unique index (409 DUPLICATE_KEY).
  return User.create({ email, password, role: ROLE.DRIVER });
}

export async function login({ email, password }) {
  const user = await User.findOne({ email }).select('+passwordHash');
  const ok = user ? await user.comparePassword(password) : await bcrypt.compare(password, await getDummyHash());
  if (!user || !ok) throw new InvalidCredentialsError();
  return { token: signToken(user) };
}

export async function getUser(id) {
  const user = await User.findById(id);
  // The token is valid but its user is gone: treat as not authenticated.
  if (!user) throw new UnauthorizedError('User no longer exists');
  return user;
}

export async function updateUser(id, { role, driverId }) {
  const user = await User.findById(id);
  if (!user) throw new NotFoundError('User', id);

  if (driverId !== undefined && driverId !== null) {
    if (!(await Driver.exists({ _id: driverId }))) throw new NotFoundError('Driver', driverId);
    const owner = await User.exists({ driver: driverId, _id: { $ne: user._id } });
    if (owner) throw new ConflictError('Driver is already linked to another user');
  }

  if (role !== undefined) user.role = role;
  if (driverId !== undefined) user.driver = driverId;
  // A concurrent link of the same driver still fails on the unique index (409 DUPLICATE_KEY).
  return user.save();
}

// Startup bootstrap from ADMIN_EMAIL / ADMIN_PASSWORD. Idempotent: an existing admin is left as is.
// A non-admin user with that email is promoted AND gets ADMIN_PASSWORD, so whoever registered the
// address first cannot keep a password of their own on an admin account.
export async function ensureAdmin({ email, password }) {
  const normalized = email.trim().toLowerCase();
  const user = await User.findOne({ email: normalized });
  if (!user) {
    try {
      await User.create({ email: normalized, password, role: ROLE.ADMIN });
      return 'created';
    } catch (err) {
      // Another instance created it at the same moment: check again.
      if (err?.code === 11000) return ensureAdmin({ email, password });
      throw err;
    }
  }
  if (user.role === ROLE.ADMIN) return 'unchanged';
  user.role = ROLE.ADMIN;
  user.password = password;
  await user.save();
  return 'promoted';
}
