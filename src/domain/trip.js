import { BadRequestError, ConflictError } from '../utils/errors.js';

const MS_PER_MINUTE = 60_000;

// A reservation is expired once `ttlMinutes` have passed since `reservedAt`.
export function isReservationExpired(reservedAt, now, ttlMinutes) {
  if (!(reservedAt instanceof Date)) return false;
  return now.getTime() - reservedAt.getTime() >= ttlMinutes * MS_PER_MINUTE;
}

// Reservations made before this moment are expired at `now`.
export function reservationCutoff(now, ttlMinutes) {
  return new Date(now.getTime() - ttlMinutes * MS_PER_MINUTE);
}

// The final odometer reading may not go below the trip start, nor below the car's current mileage
// (it may have been raised with PATCH/PUT during the trip; mileage never decreases).
export function assertCompletionReadings({ mileage, startMileage, currentMileage }) {
  if (mileage < startMileage) {
    throw new BadRequestError(`mileage ${mileage} is below the trip start mileage ${startMileage}`);
  }
  if (mileage < currentMileage) {
    throw new BadRequestError(`mileage ${mileage} is below the car's current mileage ${currentMileage}`);
  }
}

// The completed-trip record written to the trips collection.
export function buildTripRecord({ carId, currentTrip, driver, endedAt, mileage, fuelLevel }) {
  if (currentTrip.startedAt && endedAt < currentTrip.startedAt) {
    throw new ConflictError('Trip end time is before its start time (clock skew), retry');
  }
  return {
    car: carId,
    driver: driver._id,
    driverSnapshot: {
      firstName: driver.firstName,
      lastName: driver.lastName,
      licenseNumber: driver.licenseNumber,
    },
    reservedAt: currentTrip.reservedAt,
    startedAt: currentTrip.startedAt,
    endedAt,
    startMileage: currentTrip.startMileage,
    endMileage: mileage,
    startFuelLevel: currentTrip.startFuelLevel,
    endFuelLevel: fuelLevel,
    distance: mileage - currentTrip.startMileage,
  };
}
