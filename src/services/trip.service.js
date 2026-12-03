import mongoose from 'mongoose';
import { Car } from '../models/car.model.js';
import { Driver } from '../models/driver.model.js';
import { assertTransition, CAR_STATUS } from '../domain/carStatus.js';
import { NotFoundError, ConflictError, BadRequestError, ForbiddenError } from '../utils/errors.js';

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

// actor: null = may act on any run (admin); { driverId } = only on that driver's own run.
function assertOwnRun(actor, runDriverId) {
  if (actor && String(runDriverId) !== actor.driverId) {
    throw new ForbiddenError('This reservation or trip belongs to another driver');
  }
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

export async function cancelReservation({ carId, actor = null }) {
  return withTransaction(async (session) => {
    const filter = { _id: carId, status: CAR_STATUS.RESERVED };
    if (actor) {
      // Drivers may cancel only their own reservation: check it, then make the write conditional on it.
      const current = await Car.findById(carId).select('status currentRun').session(session);
      if (!current) throw new NotFoundError('Car', carId);
      assertTransition('cancel', current.status);
      assertOwnRun(actor, current.currentRun?.driver);
      filter['currentRun.driver'] = actor.driverId;
    }
    // new: false returns the pre-update document, so we learn which driver to release.
    const before = await Car.findOneAndUpdate(
      filter,
      { $set: { status: CAR_STATUS.FREE }, $unset: { currentRun: 1 } },
      { new: false, session, projection: { currentRun: 1 } },
    );
    if (!before) await explainMiss(carId, 'cancel', session);

    // Guard: a Reserved car without currentRun is inconsistent data; still free the car.
    if (before.currentRun?.driver) {
      await Driver.updateOne(
        { _id: before.currentRun.driver, activeCar: carId },
        { $set: { activeCar: null } },
        { session },
      );
    }

    return Car.findById(carId).select('-history').session(session);
  });
}

// Re-checks the reserving driver (blocked / license expired since the reservation), then moves
// the car with one conditional pipeline update. The pipeline copies mileage/fuelLevel from the
// same document in the same write and leaves currentRun.driver/reservedAt untouched.
// The transaction gives the driver read and the car write one consistent snapshot.
export async function startTrip({ carId, actor = null }) {
  return withTransaction(async (session) => {
    const now = new Date(); // same clock as reserve/complete (app time, not server $$NOW)
    const current = await Car.findById(carId).select('status currentRun').session(session);
    if (!current) throw new NotFoundError('Car', carId);
    assertTransition('start', current.status);
    const driverId = current.currentRun?.driver;
    if (!driverId) throw new ConflictError('Car is Reserved but has no active run');
    assertOwnRun(actor, driverId);

    const driver = await Driver.findById(driverId).session(session);
    if (!driver) throw new NotFoundError('Driver', driverId);
    // activeCar is not checked: it points to this car.
    const check = driver.canDrive(now);
    if (!check.ok) throw new ConflictError(check.reason);

    const car = await Car.findOneAndUpdate(
      { _id: carId, status: CAR_STATUS.RESERVED, 'currentRun.driver': driverId },
      [
        {
          $set: {
            status: CAR_STATUS.IN_USE,
            'currentRun.startedAt': { $literal: now },
            'currentRun.startMileage': '$mileage',
            'currentRun.startFuelLevel': '$fuelLevel',
          },
        },
      ],
      { new: true, session },
    )
      .select('-history')
      .populate('currentRun.driver', DRIVER_FIELDS);
    if (!car) await explainMiss(carId, 'start', session);
    return car;
  });
}

export async function completeTrip({ carId, mileage, fuelLevel, location, actor = null }) {
  return withTransaction(async (session) => {
    const current = await Car.findById(carId).select('-history').session(session);
    if (!current) throw new NotFoundError('Car', carId);
    assertTransition('complete', current.status);

    const run = current.currentRun;
    if (!run?.driver) throw new ConflictError('Car is In Use but has no active run');
    assertOwnRun(actor, run.driver);
    if (mileage < run.startMileage) {
      throw new BadRequestError(`mileage ${mileage} is below the trip start mileage ${run.startMileage}`);
    }
    // The car mileage may have been raised by PATCH/PUT during the trip; it never decreases.
    if (mileage < current.mileage) {
      throw new BadRequestError(`mileage ${mileage} is below the car's current mileage ${current.mileage}`);
    }
    const endedAt = new Date();
    // The tripSchema hook does not run for $push via findOneAndUpdate, so enforce it here.
    if (run.startedAt && endedAt < run.startedAt) {
      throw new ConflictError('Trip end time is before its start time (clock skew), retry');
    }

    const driver = await Driver.findById(run.driver).session(session);
    if (!driver) throw new NotFoundError('Driver', run.driver);

    const trip = {
      _id: new mongoose.Types.ObjectId(),
      driver: driver._id,
      driverSnapshot: {
        firstName: driver.firstName,
        lastName: driver.lastName,
        licenseNumber: driver.licenseNumber,
      },
      reservedAt: run.reservedAt,
      startedAt: run.startedAt,
      endedAt,
      startMileage: run.startMileage,
      endMileage: mileage,
      startFuelLevel: run.startFuelLevel,
      endFuelLevel: fuelLevel,
      distance: mileage - run.startMileage,
    };

    const $set = { status: CAR_STATUS.FREE, mileage, fuelLevel };
    if (location) $set.location = location;

    const car = await Car.findOneAndUpdate(
      { _id: carId, status: CAR_STATUS.IN_USE, 'currentRun.driver': run.driver, mileage: { $lte: mileage } },
      { $set, $push: { history: trip }, $unset: { currentRun: '' } },
      { session, new: true, runValidators: true },
    ).select('-history');
    if (!car) await explainMiss(carId, 'complete', session);

    await Driver.updateOne(
      { _id: run.driver, activeCar: carId },
      { $set: { activeCar: null }, $inc: { tripsCount: 1 } },
      { session },
    );

    return { car, trip };
  });
}

const toOid = (id) => new mongoose.Types.ObjectId(id);

export async function listTrips({ driverId, carId, from, to, page = 1, limit = 20 }) {
  const carMatch = {};
  if (carId) carMatch._id = toOid(carId);
  if (driverId) carMatch['history.driver'] = toOid(driverId);

  const tripMatch = {};
  if (driverId) tripMatch['history.driver'] = toOid(driverId);
  if (from || to) {
    tripMatch['history.endedAt'] = {};
    if (from) tripMatch['history.endedAt'].$gte = from;
    if (to) tripMatch['history.endedAt'].$lte = to;
  }

  const [result] = await Car.aggregate([
    { $match: carMatch },
    { $unwind: '$history' },
    { $match: tripMatch },
    { $sort: { 'history.endedAt': -1, 'history._id': -1 } },
    {
      $facet: {
        items: [
          { $skip: (page - 1) * limit },
          { $limit: limit },
          {
            $lookup: {
              from: Driver.collection.name,
              localField: 'history.driver',
              foreignField: '_id',
              as: 'driverDoc',
            },
          },
          { $set: { driverDoc: { $first: '$driverDoc' } } },
          {
            $project: {
              _id: 0,
              tripId: '$history._id',
              car: { _id: '$_id', vin: '$vin', registrationNumber: '$registrationNumber' },
              driver: {
                _id: '$history.driver',
                firstName: { $ifNull: ['$driverDoc.firstName', '$history.driverSnapshot.firstName'] },
                lastName: { $ifNull: ['$driverDoc.lastName', '$history.driverSnapshot.lastName'] },
                licenseNumber: {
                  $ifNull: ['$driverDoc.licenseNumber', '$history.driverSnapshot.licenseNumber'],
                },
              },
              startedAt: '$history.startedAt',
              endedAt: '$history.endedAt',
              startMileage: '$history.startMileage',
              endMileage: '$history.endMileage',
              distance: '$history.distance',
              startFuelLevel: '$history.startFuelLevel',
              endFuelLevel: '$history.endFuelLevel',
              fuelUsed: { $subtract: ['$history.startFuelLevel', '$history.endFuelLevel'] },
            },
          },
        ],
        total: [{ $count: 'n' }],
      },
    },
  ]);
  return { items: result.items, page, limit, total: result.total[0]?.n ?? 0 };
}

export async function assertDriverExists(driverId) {
  if (!(await Driver.exists({ _id: driverId }))) throw new NotFoundError('Driver', driverId);
}

export async function getDriverStats(driverId) {
  await assertDriverExists(driverId);
  const [stats] = await Car.aggregate([
    { $match: { 'history.driver': toOid(driverId) } },
    { $unwind: '$history' },
    { $match: { 'history.driver': toOid(driverId) } },
    {
      $group: {
        _id: null,
        tripsCount: { $sum: 1 },
        totalDistance: { $sum: '$history.distance' },
        totalMs: { $sum: { $subtract: ['$history.endedAt', '$history.startedAt'] } },
      },
    },
    {
      $project: {
        _id: 0,
        tripsCount: 1,
        totalDistance: 1,
        totalDurationMinutes: { $round: [{ $divide: ['$totalMs', 60000] }, 0] },
      },
    },
  ]);
  return stats ?? { tripsCount: 0, totalDistance: 0, totalDurationMinutes: 0 };
}

// Removing a trip also takes it off the driver's tripsCount (never below 0), in one transaction.
export async function deleteHistoryEntry({ carId, tripId }) {
  return withTransaction(async (session) => {
    // Positional projection: only the matched history entry is returned.
    const car = await Car.findOne({ _id: carId, 'history._id': tripId }, { 'history.$': 1 }).session(session);
    if (!car) throw new NotFoundError('Trip', tripId);
    const driverId = car.history[0].driver;

    const { modifiedCount } = await Car.updateOne(
      { _id: carId, 'history._id': tripId },
      { $pull: { history: { _id: tripId } } },
      { session },
    );
    if (modifiedCount === 0) throw new NotFoundError('Trip', tripId);

    await Driver.updateOne({ _id: driverId, tripsCount: { $gt: 0 } }, { $inc: { tripsCount: -1 } }, { session });
  });
}
