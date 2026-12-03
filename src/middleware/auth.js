import { verifyToken } from '../services/auth.service.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';
import { ROLE } from '../domain/roles.js';

// Bearer token -> req.user = { id, role, driverId }. Missing or invalid token -> 401.
// Stateless: role/driverId come from the token, so changes apply from the next login.
export function authenticate(req, res, next) {
  const [scheme, token] = (req.get('authorization') ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) return next(new UnauthorizedError());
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

// Trip writes: an admin, or a driver user linked to a Driver (which driver is checked per action).
export function authorizeTripActor(req, res, next) {
  const { role, driverId } = req.user ?? {};
  if (role === ROLE.ADMIN) return next();
  if (role === ROLE.DRIVER && driverId) return next();
  next(new ForbiddenError(role === ROLE.DRIVER ? 'Your account is not linked to a driver' : undefined));
}

// What a trip service call may act on: null = any run (admin), else only this driver's own run.
export const tripActor = (user) => (user.role === ROLE.ADMIN ? null : { driverId: String(user.driverId) });
