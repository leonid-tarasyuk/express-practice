import mongoose from 'mongoose';
import { Car } from '../models/car.model.js';
import { Driver } from '../models/driver.model.js';
import { assertTransition, CAR_STATUS } from '../domain/carStatus.js';
import { NotFoundError, ConflictError } from '../utils/errors.js';

const DRIVER_FIELDS = 'firstName lastName licenseNumber';

/**
 * Runs fn(session) inside a MongoDB transaction via mongoose.connection.transaction,
 * which delegates to the driver's session.withTransaction:
 * - errors labelled TransientTransactionError (e.g. WriteConflict when two transactions
 *   touch the same document) restart fn from scratch, so fn must be idempotent apart
 *   from its writes through `session`;
 * - commits labelled UnknownTransactionCommitResult are retried;
 * - any other error (our ConflictError/NotFoundError included) aborts the transaction
 *   and is rethrown unchanged, so the error handler maps it to its own status.
 */
export function withTransaction(fn) {
  return mongoose.connection.transaction(fn);
}

// Picks 404 vs 409 after a conditional update matched nothing.
async function explainMiss(carId, action, session) {
  const car = await Car.findById(carId).select('status').session(session ?? null);
  if (!car) throw new NotFoundError('Car', carId);
  assertTransition(action, car.status);
  // Status matched on re-read: the car changed between the two reads.
  throw new ConflictError(`Car was modified concurrently, retry`);
}

export async function reserveCar({ carId, driverId }) {
  return withTransaction(async (session) => {
    const driver = await Driver.findById(driverId).session(session);
    if (!driver) throw new NotFoundError('Driver', driverId);
    const check = driver.canBook();
    if (!check.ok) throw new ConflictError(check.reason);

    const car = await Car.findOneAndUpdate(
      { _id: carId, status: CAR_STATUS.FREE },
      { $set: { status: CAR_STATUS.RESERVED, currentRun: { driver: driver._id, reservedAt: new Date() } } },
      { new: true, session, runValidators: true },
    )
      .select('-history')
      .populate('currentRun.driver', DRIVER_FIELDS);
    if (!car) await explainMiss(carId, 'reserve', session);

    const claimed = await Driver.findOneAndUpdate(
      { _id: driverId, activeCar: null },
      { $set: { activeCar: carId } },
      { session },
    );
    if (!claimed) throw new ConflictError('Driver already has an active reservation or trip');

    return car;
  });
}

export async function cancelReservation({ carId }) {
  return withTransaction(async (session) => {
    // new: false returns the pre-update document, so we learn which driver to release.
    const before = await Car.findOneAndUpdate(
      { _id: carId, status: CAR_STATUS.RESERVED },
      { $set: { status: CAR_STATUS.FREE }, $unset: { currentRun: 1 } },
      { new: false, session, projection: { currentRun: 1 } },
    );
    if (!before) await explainMiss(carId, 'cancel', session);

    await Driver.updateOne(
      { _id: before.currentRun.driver, activeCar: carId },
      { $set: { activeCar: null } },
      { session },
    );

    return Car.findById(carId).select('-history').session(session);
  });
}

// Single-document pipeline update: atomic on its own, so no transaction is needed.
// The pipeline copies mileage/fuelLevel from the same document in the same write,
// and leaves currentRun.driver/reservedAt untouched.
export async function startTrip({ carId }) {
  const car = await Car.findOneAndUpdate(
    { _id: carId, status: CAR_STATUS.RESERVED },
    [
      {
        $set: {
          status: CAR_STATUS.IN_USE,
          'currentRun.startedAt': '$$NOW',
          'currentRun.startMileage': '$mileage',
          'currentRun.startFuelLevel': '$fuelLevel',
        },
      },
    ],
    { new: true },
  )
    .select('-history')
    .populate('currentRun.driver', DRIVER_FIELDS);
  if (!car) await explainMiss(carId, 'start');
  return car;
}
