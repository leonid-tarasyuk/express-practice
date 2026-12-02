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

const allowedPairs = new Set(
  ACTIONS.flatMap((action) => TRIP_TRANSITIONS[action].map((status) => `${action}|${status}`)),
);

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
      if (allowedPairs.has(`${action}|${status}`)) {
        expect(() => assertTransition(action, status)).not.toThrow();
      } else {
        let error;
        try {
          assertTransition(action, status);
        } catch (e) {
          error = e;
        }
        expect(error).toBeInstanceOf(ConflictError);
        expect(error.status).toBe(409);
      }
    });

    it('builds a descriptive message on conflict', () => {
      expect(() => assertTransition('start', 'Free')).toThrow(
        'Cannot start trip: car is "Free", expected "Reserved"',
      );
    });
  });

  describe('assertManualStatusChange', () => {
    it('allows a valid manual status from a non-trip status', () => {
      expect(() => assertManualStatusChange('Free', 'In Service')).not.toThrow();
    });

    it('rejects a non-manual target status with 400', () => {
      expect(() => assertManualStatusChange('Free', 'Reserved')).toThrow(BadRequestError);
      try {
        assertManualStatusChange('Free', 'Reserved');
      } catch (e) {
        expect(e.status).toBe(400);
      }
    });

    it('rejects changes while Reserved or In Use with 409', () => {
      for (const current of ['Reserved', 'In Use']) {
        expect(() => assertManualStatusChange(current, 'Unavailable')).toThrow(ConflictError);
      }
      try {
        assertManualStatusChange('In Use', 'Unavailable');
      } catch (e) {
        expect(e.status).toBe(409);
      }
    });
  });
});
