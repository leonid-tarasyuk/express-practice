import { describe, it, expect } from 'vitest';
import { BadRequestError, ConflictError } from '../../src/utils/errors.js';
import {
  isReservationExpired,
  reservationCutoff,
  assertCompletionReadings,
  buildTripRecord,
} from '../../src/domain/trip.js';

const at = (iso) => new Date(iso);

describe('isReservationExpired', () => {
  const reservedAt = at('2026-01-01T10:00:00Z');

  it('is false before the TTL and true from the TTL on', () => {
    expect(isReservationExpired(reservedAt, at('2026-01-01T10:29:59Z'), 30)).toBe(false);
    expect(isReservationExpired(reservedAt, at('2026-01-01T10:30:00Z'), 30)).toBe(true);
    expect(isReservationExpired(reservedAt, at('2026-01-02T10:00:00Z'), 30)).toBe(true);
  });

  it('a missing reservedAt never expires', () => {
    expect(isReservationExpired(undefined, at('2030-01-01T00:00:00Z'), 30)).toBe(false);
    expect(isReservationExpired(null, at('2030-01-01T00:00:00Z'), 30)).toBe(false);
  });
});

describe('reservationCutoff', () => {
  it('is now minus the TTL', () => {
    expect(reservationCutoff(at('2026-01-01T10:30:00Z'), 30)).toEqual(at('2026-01-01T10:00:00Z'));
  });
});

describe('assertCompletionReadings', () => {
  it('accepts a reading at or above both the start and the current mileage', () => {
    expect(() => assertCompletionReadings({ mileage: 100, startMileage: 100, currentMileage: 100 })).not.toThrow();
    expect(() => assertCompletionReadings({ mileage: 150, startMileage: 100, currentMileage: 120 })).not.toThrow();
  });

  it('rejects a reading below the trip start mileage', () => {
    expect(() => assertCompletionReadings({ mileage: 99, startMileage: 100, currentMileage: 50 })).toThrow(
      BadRequestError,
    );
    expect(() => assertCompletionReadings({ mileage: 99, startMileage: 100, currentMileage: 50 })).toThrow(
      /start mileage 100/,
    );
  });

  it("rejects a reading below the car's current mileage (raised during the trip)", () => {
    expect(() => assertCompletionReadings({ mileage: 110, startMileage: 100, currentMileage: 120 })).toThrow(
      /current mileage 120/,
    );
  });
});

describe('buildTripRecord', () => {
  const driver = { _id: 'd1', firstName: 'John', lastName: 'Smith', licenseNumber: 'LIC-1', email: 'x@y.z' };
  const currentTrip = {
    driver: 'd1',
    reservedAt: at('2026-01-01T09:50:00Z'),
    startedAt: at('2026-01-01T10:00:00Z'),
    startMileage: 1000,
    startFuelLevel: 80,
  };

  it('builds the record with distance and a driver snapshot', () => {
    const endedAt = at('2026-01-01T11:00:00Z');
    expect(buildTripRecord({ carId: 'c1', currentTrip, driver, endedAt, mileage: 1150, fuelLevel: 60 })).toEqual({
      car: 'c1',
      driver: 'd1',
      driverSnapshot: { firstName: 'John', lastName: 'Smith', licenseNumber: 'LIC-1' },
      reservedAt: currentTrip.reservedAt,
      startedAt: currentTrip.startedAt,
      endedAt,
      startMileage: 1000,
      endMileage: 1150,
      startFuelLevel: 80,
      endFuelLevel: 60,
      distance: 150,
    });
  });

  it('allows refuelling (end fuel above start fuel)', () => {
    const record = buildTripRecord({
      carId: 'c1', currentTrip, driver, endedAt: at('2026-01-01T11:00:00Z'), mileage: 1000, fuelLevel: 100,
    });
    expect(record.endFuelLevel).toBe(100);
    expect(record.distance).toBe(0);
  });

  it('an end before the start (clock skew) -> ConflictError', () => {
    expect(() =>
      buildTripRecord({ carId: 'c1', currentTrip, driver, endedAt: at('2026-01-01T09:59:59Z'), mileage: 1000, fuelLevel: 50 }),
    ).toThrow(ConflictError);
  });
});
