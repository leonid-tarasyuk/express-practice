import { ConflictError, BadRequestError } from '../utils/errors.js';

export const CAR_STATUS = Object.freeze({
  FREE: 'Free',
  RESERVED: 'Reserved',
  IN_USE: 'In Use',
  UNAVAILABLE: 'Unavailable',
  IN_SERVICE: 'In Service',
});

export const CAR_STATUSES = Object.freeze(Object.values(CAR_STATUS));

// action -> statuses in which the trip action is allowed
export const TRIP_TRANSITIONS = Object.freeze({
  reserve: Object.freeze(['Free', 'Reserved']),
  cancel: Object.freeze(['Reserved', 'Free']),
  start: Object.freeze(['Reserved', 'In Use']),
  complete: Object.freeze(['In Use', 'Free']),
});

export const MANUAL_STATUSES = Object.freeze(['Free', 'Unavailable', 'In Service']);

const LOCKED_BY_TRIP = Object.freeze(['Reserved', 'In Use']);

export function assertTransition(action, currentStatus) {
  const allowed = TRIP_TRANSITIONS[action];
  if (!allowed) {
    throw new BadRequestError(`Unknown trip action "${action}"`);
  }
  if (!allowed.includes(currentStatus)) {
    throw new ConflictError(
      `Cannot ${action} trip: car is "${currentStatus}", expected "${allowed.join('" or "')}"`,
    );
  }
}

export function assertManualStatusChange(currentStatus, nextStatus) {
  if (!MANUAL_STATUSES.includes(nextStatus)) {
    throw new BadRequestError(`Status "${nextStatus}" cannot be set manually`);
  }
  if (LOCKED_BY_TRIP.includes(currentStatus)) {
    throw new ConflictError(`Cannot change status: car is "${currentStatus}" by an active trip`);
  }
}
