import { verifyToken } from '../services/auth.service.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';
import { ROLE } from '../domain/roles.js';

// Bearer token -> req.user = { id, role, driverId }. Missing or invalid token -> 401.
// Stateless: role/driverId come from the token, so changes apply from the next login.
export function authenticate(req, res, next) {
  // The auth scheme name is case-insensitive (RFC 9110 section 11.1).
  const match = /^Bearer +(\S+)$/i.exec(req.get('authorization') ?? '');
  if (!match) return next(new UnauthorizedError());
  const token = match[1];
  try {
    req.user = verifyToken(token);
  } catch (err) {
    return next(err);
  }
  next();
}

// Must run after authenticate. A role outside `roles` -> 403.
export function authorize(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user?.role)) return next(new ForbiddenError());
    next();
  };
}

// An admin, or a driver user linked to a Driver. Which driver they may act on or read is
// checked per route (authorizeOwnDriver, tripActor). Used for trip actions and driver-scoped reads.
export function authorizeActor(req, res, next) {
  const { role, driverId } = req.user ?? {};
  if (role === ROLE.ADMIN) return next();
  if (role === ROLE.DRIVER && driverId) return next();
  next(new ForbiddenError(role === ROLE.DRIVER ? 'Your account is not linked to a driver' : undefined));
}

// Must run after authorizeActor: an admin, or the driver user whose linked driver is req.params.id.
export function authorizeOwnDriver(req, res, next) {
  const actor = tripActor(req.user);
  if (actor && actor.driverId !== String(req.params.id).toLowerCase()) {
    return next(new ForbiddenError("You may only access your own driver's data"));
  }
  next();
}

// What a trip call may act on or read: null = anything (admin), else only this driver's own runs/trips.
export function tripActor(user) {
  return user.role === ROLE.ADMIN ? null : { driverId: String(user.driverId) };
}
