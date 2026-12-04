import { withTransaction } from '../config/db.js';
import { Car, CASE_INSENSITIVE } from '../models/car.model.js';
import { Trip } from '../models/trip.model.js';
import { assertManualStatusChange, CAR_STATUS } from '../domain/carStatus.js';
import { NotFoundError, ConflictError, BadRequestError } from '../utils/errors.js';
import { carTripHistory } from './trip.service.js';

const DRIVER_FIELDS = 'firstName lastName licenseNumber';
const LOCKED = [CAR_STATUS.RESERVED, CAR_STATUS.IN_USE];
const DEFAULT_MAX_DISTANCE = 5000; // metres
// Radius MongoDB uses to turn $centerSphere radians into distance.
const EARTH_RADIUS_M = 6378100;

// viewer: null = sees everything (admin); { driverId } = sees currentTrip only on the car they hold,
// so drivers cannot tell who reserved or drives the other cars, or since when.
function forViewer(car, viewer) {
  const json = typeof car.toJSON === 'function' ? car.toJSON() : car;
  if (viewer && json.currentTrip) {
    const holder = json.currentTrip.driver?._id ?? json.currentTrip.driver;
    if (String(holder) !== viewer.driverId) delete json.currentTrip;
  }
  return json;
}

export async function listCars(q, { viewer = null } = {}) {
  const { page, limit, status, make, model, minFuel, minYear, maxYear, maxMileage, near, sort } = q;
  const maxDistance = q.maxDistance ?? DEFAULT_MAX_DISTANCE;
  const filter = {};
  if (status) filter.status = { $in: status };
  // Equality under a case-insensitive collation: uses the make_model_ci index.
  if (make) filter['production.make'] = make;
  if (model) filter['production.model'] = model;
  if (minFuel !== undefined) filter.fuelLevel = { $gte: minFuel };
  if (minYear !== undefined || maxYear !== undefined) {
    filter['production.year'] = {
      ...(minYear !== undefined && { $gte: minYear }),
      ...(maxYear !== undefined && { $lte: maxYear }),
    };
  }
  if (maxMileage !== undefined) filter.mileage = { $lte: maxMileage };

  // $nearSphere (sorted by distance) is not allowed in countDocuments; $geoWithin over the same
  // circle selects the same cars and is.
  const countFilter = { ...filter };
  if (near) {
    const center = [near.lng, near.lat];
    filter.location = { $nearSphere: { $geometry: { type: 'Point', coordinates: center }, $maxDistance: maxDistance } };
    countFilter.location = { $geoWithin: { $centerSphere: [center, maxDistance / EARTH_RADIUS_M] } };
  }

  let query = Car.find(filter);
  let count = Car.countDocuments(countFilter);
  // Only with a make/model filter: a non-default collation would keep the other string
  // filters (status) from using their indexes.
  if (make || model) {
    query = query.collation(CASE_INSENSITIVE);
    count = count.collation(CASE_INSENSITIVE);
  }
  // With $nearSphere results are ordered by distance unless a sort is requested.
  if (sort) {
    const field = sort.replace(/^-/, '');
    query = query.sort({ [field]: sort.startsWith('-') ? -1 : 1, _id: 1 });
  } else if (!near) {
    query = query.sort({ createdAt: -1, _id: 1 });
  }
  query = query.skip((page - 1) * limit).limit(limit);

  const [cars, total] = await Promise.all([query, count]);
  return { items: cars.map((c) => forViewer(c, viewer)), page, limit, total };
}

// includeHistory (admin only, checked by the controller) adds the populated currentTrip driver and
// the `historyLimit` most recent completed trips; all of them are paged by GET /trips?carId=.
export async function getCar(id, { includeHistory = false, historyLimit = 20, viewer = null } = {}) {
  if (!includeHistory) {
    const car = await Car.findById(id);
    if (!car) throw new NotFoundError('Car', id);
    return forViewer(car, viewer);
  }

  const car = await Car.findById(id).populate('currentTrip.driver', DRIVER_FIELDS);
  if (!car) throw new NotFoundError('Car', id);
  const { items, total } = await carTripHistory(id, historyLimit);
  return { ...car.toJSON(), tripHistory: items, tripHistoryTotal: total };
}

export async function createCar(data) {
  return Car.create(data);
}

// Flatten a partial production object into dotted $set paths.
function flatten(data) {
  const set = {};
  for (const [k, v] of Object.entries(data)) {
    if (k === 'production') {
      for (const [pk, pv] of Object.entries(v)) set[`production.${pk}`] = pv;
    } else {
      set[k] = v;
    }
  }
  return set;
}

async function applyUpdate(id, data, { partial }) {
  const current = await Car.findById(id).select('status mileage');
  if (!current) throw new NotFoundError('Car', id);

  if (data.status !== undefined) assertManualStatusChange(current.status, data.status);
  if (data.mileage !== undefined && data.mileage < current.mileage) {
    throw new BadRequestError(`mileage cannot decrease (current ${current.mileage})`);
  }

  // Conditional filter: fail rather than overwrite if the car changed concurrently
  // (e.g. got reserved or its mileage was bumped) between the read above and this write.
  const filter = { _id: id, status: current.status, mileage: current.mileage };

  const car = await Car.findOneAndUpdate(
    filter,
    { $set: partial ? flatten(data) : data },
    { new: true, runValidators: true },
  );
  if (!car) throw new ConflictError('Car was modified concurrently, retry');
  return car;
}

export const updateCar = (id, data) => applyUpdate(id, data, { partial: true });

// Full replace of client-managed fields; currentTrip is never touched.
export const replaceCar = (id, data) => applyUpdate(id, data, { partial: false });

// A car with completed trips is never deleted (they reference it). One transaction: a trip being
// completed concurrently writes the same car document, so one of the two retries and sees the other.
export async function deleteCar(id) {
  await withTransaction(async (session) => {
    const car = await Car.findById(id).select('status').session(session);
    if (!car) throw new NotFoundError('Car', id);
    if (LOCKED.includes(car.status)) {
      throw new ConflictError(`Cannot delete a car that is "${car.status}"`);
    }
    if (await Trip.exists({ car: id }).session(session)) {
      throw new ConflictError('Cannot delete a car with trip history; set its status to "Unavailable" to retire it');
    }
    const res = await Car.deleteOne({ _id: id, status: car.status }, { session });
    if (res.deletedCount !== 1) throw new ConflictError('Car was modified concurrently, retry');
  });
}
