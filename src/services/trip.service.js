import mongoose from 'mongoose';
import config from '../config/env.js';
import { withTransaction } from '../config/db.js';
import { Car } from '../models/car.model.js';
import { Driver } from '../models/driver.model.js';
import { Trip } from '../models/trip.model.js';
import { assertTransition, CAR_STATUS } from '../domain/carStatus.js';
import {
  assertCompletionReadings,
  buildTripRecord,
  isReservationExpired,
  reservationCutoff,
} from '../domain/trip.js';
import { NotFoundError, ConflictError, ForbiddenError } from '../utils/errors.js';

export { withTransaction };

const DRIVER_FIELDS = 'firstName lastName licenseNumber';

// Picks 404 vs 409 after a conditional update matched nothing.
async function explainMiss(carId, action, session) {
  const car = await Car.findById(carId).select('status').session(session ?? null);
  if (!car) throw new NotFoundError('Car', carId);
  assertTransition(action, car.status);
  // Status matched on re-read: the car changed between the two reads.
  throw new ConflictError(`Car was modified concurrently, retry`);
}

// actor: null = may act on any trip (admin); { driverId } = only on that driver's own trip.
function assertOwnTrip(actor, tripDriverId) {
  if (actor && String(tripDriverId) !== actor.driverId) {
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
      { $set: { status: CAR_STATUS.RESERVED, currentTrip: { driver: driver._id, reservedAt: new Date() } } },
      { new: true, session, runValidators: true },
    ).populate('currentTrip.driver', DRIVER_FIELDS);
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

// Frees a Reserved car matching `filter` and releases its driver. Returns the car before the
// update, or null when nothing matched.
async function releaseReservation(filter, session) {
  // new: false returns the pre-update document, so we learn which driver to release.
  const before = await Car.findOneAndUpdate(
    { ...filter, status: CAR_STATUS.RESERVED },
    { $set: { status: CAR_STATUS.FREE }, $unset: { currentTrip: 1 } },
    { new: false, session, projection: { currentTrip: 1 } },
  );
  // Guard: a Reserved car without currentTrip is inconsistent data; the car is still freed.
  if (before?.currentTrip?.driver) {
    await Driver.updateOne(
      { _id: before.currentTrip.driver, activeCar: before._id },
      { $set: { activeCar: null } },
      { session },
    );
  }
  return before;
}

export async function cancelReservation({ carId, actor = null }) {
  return withTransaction(async (session) => {
    const filter = { _id: carId };
    if (actor) {
      // Drivers may cancel only their own reservation: check it, then make the write conditional on it.
      const current = await Car.findById(carId).select('status currentTrip').session(session);
      if (!current) throw new NotFoundError('Car', carId);
      assertTransition('cancel', current.status);
      assertOwnTrip(actor, current.currentTrip?.driver);
      filter['currentTrip.driver'] = actor.driverId;
    }
    const before = await releaseReservation(filter, session);
    if (!before) await explainMiss(carId, 'cancel', session);
    return Car.findById(carId).session(session);
  });
}

// Releases every reservation older than RESERVATION_TTL_MINUTES. Each car is released in its own
// transaction with the age condition in the write filter, so a reservation started or cancelled
// meanwhile is left alone. Returns the number of reservations released.
export async function releaseExpiredReservations(now = new Date()) {
  const cutoff = reservationCutoff(now, config.reservationTtlMinutes);
  const expired = { status: CAR_STATUS.RESERVED, 'currentTrip.reservedAt': { $lt: cutoff } };
  const cars = await Car.find(expired).select('_id').lean();
  let released = 0;
  for (const { _id } of cars) {
    const before = await withTransaction((session) => releaseReservation({ ...expired, _id }, session));
    if (before) released += 1;
  }
  return released;
}

// Re-checks the reserving driver (blocked / license expired since the reservation) and the
// reservation age, then moves the car with one conditional pipeline update. The pipeline copies
// mileage/fuelLevel from the same document in the same write and leaves currentTrip.driver and
// reservedAt untouched. The transaction gives the driver read and the car write one consistent snapshot.
export async function startTrip({ carId, actor = null }) {
  return withTransaction(async (session) => {
    const now = new Date(); // same clock as reserve/complete (app time, not server $$NOW)
    const current = await Car.findById(carId).select('status currentTrip').session(session);
    if (!current) throw new NotFoundError('Car', carId);
    assertTransition('start', current.status);
    const driverId = current.currentTrip?.driver;
    if (!driverId) throw new ConflictError('Car is Reserved but has no current trip');
    assertOwnTrip(actor, driverId);
    if (isReservationExpired(current.currentTrip.reservedAt, now, config.reservationTtlMinutes)) {
      throw new ConflictError(
        `Reservation has expired (not started within ${config.reservationTtlMinutes} minutes)`,
      );
    }

    const driver = await Driver.findById(driverId).session(session);
    if (!driver) throw new NotFoundError('Driver', driverId);
    // activeCar is not checked: it points to this car.
    const check = driver.canDrive(now);
    if (!check.ok) throw new ConflictError(check.reason);

    const car = await Car.findOneAndUpdate(
      { _id: carId, status: CAR_STATUS.RESERVED, 'currentTrip.driver': driverId },
      [
        {
          $set: {
            status: CAR_STATUS.IN_USE,
            'currentTrip.startedAt': { $literal: now },
            'currentTrip.startMileage': '$mileage',
            'currentTrip.startFuelLevel': '$fuelLevel',
          },
        },
      ],
      { new: true, session },
    ).populate('currentTrip.driver', DRIVER_FIELDS);
    if (!car) await explainMiss(carId, 'start', session);
    return car;
  });
}

export async function completeTrip({ carId, mileage, fuelLevel, location, actor = null }) {
  return withTransaction(async (session) => {
    const current = await Car.findById(carId).session(session);
    if (!current) throw new NotFoundError('Car', carId);
    assertTransition('complete', current.status);

    const currentTrip = current.currentTrip;
    if (!currentTrip?.driver) throw new ConflictError('Car is In Use but has no current trip');
    assertOwnTrip(actor, currentTrip.driver);
    assertCompletionReadings({
      mileage,
      startMileage: currentTrip.startMileage,
      currentMileage: current.mileage,
    });

    const driver = await Driver.findById(currentTrip.driver).session(session);
    if (!driver) throw new NotFoundError('Driver', currentTrip.driver);
    const record = buildTripRecord({ carId: current._id, currentTrip, driver, endedAt: new Date(), mileage, fuelLevel });

    const $set = { status: CAR_STATUS.FREE, mileage, fuelLevel };
    if (location) $set.location = location;

    const car = await Car.findOneAndUpdate(
      { _id: carId, status: CAR_STATUS.IN_USE, 'currentTrip.driver': currentTrip.driver, mileage: { $lte: mileage } },
      { $set, $unset: { currentTrip: '' } },
      { session, new: true, runValidators: true },
    );
    if (!car) await explainMiss(carId, 'complete', session);

    const [trip] = await Trip.create([record], { session });

    await Driver.updateOne(
      { _id: currentTrip.driver, activeCar: carId },
      { $set: { activeCar: null }, $inc: { tripsCount: 1 } },
      { session },
    );

    return { car, trip };
  });
}

const toOid = (id) => new mongoose.Types.ObjectId(id);

const NEWEST_FIRST = { endedAt: -1, _id: -1 };

// The trip as the API returns it: car identifiers and the driver's current names, falling back to
// the snapshot taken at completion when the driver has been deleted.
const TRIP_VIEW = {
  _id: 0,
  tripId: '$_id',
  car: { _id: '$car', vin: '$carDoc.vin', registrationNumber: '$carDoc.registrationNumber' },
  driver: {
    _id: '$driver',
    firstName: { $ifNull: ['$driverDoc.firstName', '$driverSnapshot.firstName'] },
    lastName: { $ifNull: ['$driverDoc.lastName', '$driverSnapshot.lastName'] },
    licenseNumber: { $ifNull: ['$driverDoc.licenseNumber', '$driverSnapshot.licenseNumber'] },
  },
  reservedAt: 1,
  startedAt: 1,
  endedAt: 1,
  startMileage: 1,
  endMileage: 1,
  distance: 1,
  startFuelLevel: 1,
  endFuelLevel: 1,
  fuelUsed: { $subtract: ['$startFuelLevel', '$endFuelLevel'] },
};

const lookupOne = (from, localField, as) => [
  { $lookup: { from, localField, foreignField: '_id', as } },
  { $set: { [as]: { $first: `$${as}` } } },
];

// Pipeline stages turning trips documents into the API format.
const toTripView = () => [
  ...lookupOne(Driver.collection.name, 'driver', 'driverDoc'),
  ...lookupOne(Car.collection.name, 'car', 'carDoc'),
  { $project: TRIP_VIEW },
];

// Each filter combination is served by one of the trips indexes ({driver|car|-, endedAt, _id}).
export async function listTrips({ driverId, carId, from, to, page = 1, limit = 20 }) {
  const filter = {};
  if (driverId) filter.driver = toOid(driverId);
  if (carId) filter.car = toOid(carId);
  if (from || to) {
    filter.endedAt = {};
    if (from) filter.endedAt.$gte = from;
    if (to) filter.endedAt.$lte = to;
  }

  const [items, total] = await Promise.all([
    Trip.aggregate([
      { $match: filter },
      { $sort: NEWEST_FIRST },
      { $skip: (page - 1) * limit },
      { $limit: limit },
      ...toTripView(),
    ]),
    Trip.countDocuments(filter),
  ]);
  return { items, page, limit, total };
}

// One trip in the listTrips item format. A driver actor may read only their own trips (403).
export async function getTrip(tripId, { actor = null } = {}) {
  const [trip] = await Trip.aggregate([{ $match: { _id: toOid(tripId) } }, ...toTripView()]);
  if (!trip) throw new NotFoundError('Trip', tripId);
  assertOwnTrip(actor, trip.driver._id);
  return trip;
}

// The most recent `limit` trips of one car, in the listTrips item format, and how many there are.
export async function carTripHistory(carId, limit) {
  const { items, total } = await listTrips({ carId, page: 1, limit });
  return { items, total };
}

export async function assertDriverExists(driverId) {
  if (!(await Driver.exists({ _id: driverId }))) throw new NotFoundError('Driver', driverId);
}

export async function getDriverStats(driverId) {
  await assertDriverExists(driverId);
  const [stats] = await Trip.aggregate([
    { $match: { driver: toOid(driverId) } },
    {
      $group: {
        _id: null,
        tripsCount: { $sum: 1 },
        totalDistance: { $sum: '$distance' },
        totalMs: { $sum: { $subtract: ['$endedAt', '$startedAt'] } },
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
// With carId (the deprecated /trips/:carId/history/:tripId route) the trip must belong to that car.
export async function deleteTrip({ tripId, carId }) {
  return withTransaction(async (session) => {
    const filter = { _id: tripId };
    if (carId) filter.car = carId;
    const trip = await Trip.findOneAndDelete(filter, { session });
    if (!trip) throw new NotFoundError('Trip', tripId);
    await Driver.updateOne({ _id: trip.driver, tripsCount: { $gt: 0 } }, { $inc: { tripsCount: -1 } }, { session });
  });
}
