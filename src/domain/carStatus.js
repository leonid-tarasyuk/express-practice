import { ConflictError, BadRequestError } from '../utils/errors.js';

export const CAR_STATUS = Object.freeze({
  FREE: 'Free',
  RESERVED: 'Reserved',
  IN_USE: 'In Use',
  UNAVAILABLE: 'Unavailable',
  IN_SERVICE: 'In Service',
});

export const CAR_STATUSES = Object.freeze(Object.values(CAR_STATUS));

// action -> [from, to]: `from` is the only status the action is allowed from,
// `to` is the status the car ends up in.
export const TRIP_TRANSITIONS = Object.freeze({
  reserve: Object.freeze(['Free', 'Reserved']),
  cancel: Object.freeze(['Reserved', 'Free']),
  start: Object.freeze(['Reserved', 'In Use']),
  complete: Object.freeze(['In Use', 'Free']),
});

export const MANUAL_STATUSES = Object.freeze(['Free', 'Unavailable', 'In Service']);

const LOCKED_BY_TRIP = Object.freeze(['Reserved', 'In Use']);

export function assertTransition(action, currentStatus) {
  const transition = TRIP_TRANSITIONS[action];
  if (!transition) {
    throw new BadRequestError(`Unknown trip action "${action}"`);
  }
  const [from] = transition;
  if (currentStatus !== from) {
    throw new ConflictError(`Cannot ${action} trip: car is "${currentStatus}", expected "${from}"`);
  }
}

export function assertManualStatusChange(currentStatus, nextStatus) {
  if (!MANUAL_STATUSES.includes(nextStatus)) {
    throw new BadRequestError(`Status "${nextStatus}" cannot be set manually`);
  }
  if (LOCKED_BY_TRIP.includes(currentStatus)) {
    throw new ConflictError(`Cannot change status manually: car is "${currentStatus}" (active run)`);
  }
}
