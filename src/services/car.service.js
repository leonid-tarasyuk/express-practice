import { Car } from '../models/car.model.js';
import { Driver } from '../models/driver.model.js';
import { assertManualStatusChange } from '../domain/carStatus.js';
import { NotFoundError, ConflictError, BadRequestError } from '../utils/errors.js';

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exactCI = (s) => new RegExp(`^${escapeRegex(s)}$`, 'i');

const DRIVER_FIELDS = 'firstName lastName licenseNumber';
const LOCKED = ['Reserved', 'In Use'];
const DEFAULT_MAX_DISTANCE = 5000; // metres

export async function listCars(q) {
  const { page, limit, status, make, model, minFuel, minYear, maxYear, maxMileage, near, sort } = q;
  const maxDistance = q.maxDistance ?? DEFAULT_MAX_DISTANCE;
  const filter = {};
  if (status) filter.status = { $in: status };
  if (make) filter['production.make'] = exactCI(make);
  if (model) filter['production.model'] = exactCI(model);
  if (minFuel !== undefined) filter.fuelLevel = { $gte: minFuel };
  if (minYear !== undefined || maxYear !== undefined) {
    filter['production.year'] = {
      ...(minYear !== undefined && { $gte: minYear }),
      ...(maxYear !== undefined && { $lte: maxYear }),
    };
  }
  if (maxMileage !== undefined) filter.mileage = { $lte: maxMileage };
  if (near) {
    filter.location = {
      $nearSphere: { $geometry: { type: 'Point', coordinates: [near.lng, near.lat] }, $maxDistance: maxDistance },
    };
  }

  let query = Car.find(filter).select('-history');
  // With $nearSphere results are ordered by distance unless a sort is requested.
  if (sort) {
    const field = sort.replace(/^-/, '');
    query = query.sort({ [field]: sort.startsWith('-') ? -1 : 1, _id: 1 });
  } else if (!near) {
    query = query.sort({ createdAt: -1, _id: 1 });
  }
  query = query.skip((page - 1) * limit).limit(limit);

  if (near) {
    // $nearSphere is not supported by countDocuments: total is the size of this page.
    const items = await query;
    return { items, page, limit, total: items.length };
  }
  const [items, total] = await Promise.all([query, Car.countDocuments(filter)]);
  return { items, page, limit, total };
}

export async function getCar(id, { includeHistory = false } = {}) {
  if (!includeHistory) {
    const car = await Car.findById(id).select('-history');
    if (!car) throw new NotFoundError('Car', id);
    return car;
  }

  const car = await Car.findById(id).populate('currentRun.driver', DRIVER_FIELDS);
  if (!car) throw new NotFoundError('Car', id);

  // History drivers are joined by hand rather than with populate(): populate turns the reference of
  // a deleted driver into null, while here it keeps the id (driverSnapshot still has the name).
  const json = car.toJSON();
  const ids = [...new Set(json.history.map((t) => String(t.driver)))];
  const drivers = await Driver.find({ _id: { $in: ids } }).select(DRIVER_FIELDS);
  const byId = new Map(drivers.map((d) => [String(d._id), d.toJSON()]));
  json.history = json.history.map((t) => ({ ...t, driver: byId.get(String(t.driver)) ?? t.driver }));
  return json;
}

export async function createCar(data) {
  const car = await Car.create(data);
  const obj = car.toObject();
  delete obj.history;
  return obj;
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
  ).select('-history');
  if (!car) throw new ConflictError('Car was modified concurrently, retry');
  return car;
}

export const updateCar = (id, data) => applyUpdate(id, data, { partial: true });

// Full replace of client-managed fields; currentRun/history are never touched.
export const replaceCar = (id, data) => applyUpdate(id, data, { partial: false });

// A car with trip history is never deleted: the history lives inside the car document.
// Both conditions sit in the delete filter, so a concurrent reserve/complete cannot slip in.
export async function deleteCar(id) {
  const res = await Car.deleteOne({ _id: id, status: { $nin: LOCKED }, 'history.0': { $exists: false } });
  if (res.deletedCount === 1) return;

  // Nothing deleted: re-read to pick 404 vs 409 and the reason.
  const car = await Car.findById(id).select({ status: 1, history: { $slice: 1 } }).lean();
  if (!car) throw new NotFoundError('Car', id);
  if (LOCKED.includes(car.status)) {
    throw new ConflictError(`Cannot delete a car that is "${car.status}"`);
  }
  if (car.history?.length) {
    throw new ConflictError('Cannot delete a car with trip history; set its status to "Unavailable" to retire it');
  }
  throw new ConflictError('Car was modified concurrently, retry');
}
