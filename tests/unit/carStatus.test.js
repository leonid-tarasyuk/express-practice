import { describe, it, expect } from 'vitest';
import { ConflictError, BadRequestError } from '../../src/utils/errors.js';
import {
  CAR_STATUS,
  CAR_STATUSES,
  TRIP_TRANSITIONS,
  MANUAL_STATUSES,
  assertTransition,
  assertManualStatusChange,
} from '../../src/domain/carStatus.js';

const ACTIONS = ['reserve', 'cancel', 'start', 'complete'];
const STATUSES = ['Free', 'Reserved', 'In Use', 'Unavailable', 'In Service'];

// Hard-coded expected pairs (action|status), independent of the code under test.
const ALLOWED_PAIRS = new Set(['reserve|Free', 'cancel|Reserved', 'start|Reserved', 'complete|In Use']);

// Returns the thrown error, or undefined if nothing was thrown.
function catchError(fn) {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

describe('carStatus', () => {
  it('exposes the status constants', () => {
    expect(CAR_STATUS).toEqual({
      FREE: 'Free',
      RESERVED: 'Reserved',
      IN_USE: 'In Use',
      UNAVAILABLE: 'Unavailable',
      IN_SERVICE: 'In Service',
    });
    expect(CAR_STATUSES).toEqual(STATUSES);
    expect(MANUAL_STATUSES).toEqual(['Free', 'Unavailable', 'In Service']);
    expect(Object.isFrozen(CAR_STATUS)).toBe(true);
    expect(Object.isFrozen(TRIP_TRANSITIONS)).toBe(true);
  });

  describe('assertTransition', () => {
    it.each(
      ACTIONS.flatMap((action) => STATUSES.map((status) => [action, status])),
    )('%s from "%s"', (action, status) => {
      expect.assertions(ALLOWED_PAIRS.has(`${action}|${status}`) ? 1 : 2);
      const error = catchError(() => assertTransition(action, status));
      if (ALLOWED_PAIRS.has(`${action}|${status}`)) {
        expect(error).toBeUndefined();
      } else {
        expect(error).toBeInstanceOf(ConflictError);
        expect(error.status).toBe(409);
      }
    });

    it('allows exactly 4 of the 20 action/status pairs', () => {
      expect.assertions(2);
      const allowed = ACTIONS.flatMap((action) => STATUSES.map((status) => [action, status])).filter(
        ([action, status]) => catchError(() => assertTransition(action, status)) === undefined,
      );
      expect(allowed).toHaveLength(4);
      expect(allowed.map(([a, s]) => `${a}|${s}`).sort()).toEqual([...ALLOWED_PAIRS].sort());
    });

    it('builds the full conflict message', () => {
      expect.assertions(1);
      const error = catchError(() => assertTransition('start', 'Free'));
      expect(error.message).toBe('Cannot start trip: car is "Free", expected "Reserved"');
    });

    it('rejects start from In Use with the full message', () => {
      expect.assertions(2);
      const error = catchError(() => assertTransition('start', 'In Use'));
      expect(error).toBeInstanceOf(ConflictError);
      expect(error.message).toBe('Cannot start trip: car is "In Use", expected "Reserved"');
    });

    it('rejects an unknown action with 400', () => {
      expect.assertions(2);
      const error = catchError(() => assertTransition('explode', 'Free'));
      expect(error).toBeInstanceOf(BadRequestError);
      expect(error.status).toBe(400);
    });
  });

  describe('assertManualStatusChange', () => {
    it('allows a valid manual status from a non-trip status', () => {
      expect.assertions(1);
      expect(catchError(() => assertManualStatusChange('Free', 'In Service'))).toBeUndefined();
    });

    it('rejects a non-manual target status with 400', () => {
      expect.assertions(2);
      const error = catchError(() => assertManualStatusChange('Free', 'Reserved'));
      expect(error).toBeInstanceOf(BadRequestError);
      expect(error.status).toBe(400);
    });

    it('rejects changes while Reserved or In Use with 409 and the full message', () => {
      expect.assertions(6);
      const reserved = catchError(() => assertManualStatusChange('Reserved', 'Unavailable'));
      expect(reserved).toBeInstanceOf(ConflictError);
      expect(reserved.status).toBe(409);
      expect(reserved.message).toBe('Cannot change status manually: car is "Reserved" (active run)');

      const inUse = catchError(() => assertManualStatusChange('In Use', 'Unavailable'));
      expect(inUse).toBeInstanceOf(ConflictError);
      expect(inUse.status).toBe(409);
      expect(inUse.message).toBe('Cannot change status manually: car is "In Use" (active run)');
    });
  });
});
