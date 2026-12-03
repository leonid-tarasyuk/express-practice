import mongoose from 'mongoose';
import { Driver } from '../models/driver.model.js';
import { User } from '../models/user.model.js';
import { NotFoundError, ConflictError } from '../utils/errors.js';

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function listDrivers({ page, limit, search, isBlocked, hasActiveTrip }) {
  const filter = {};
  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ firstName: rx }, { lastName: rx }, { licenseNumber: rx }];
  }
  if (isBlocked !== undefined) filter.isBlocked = isBlocked;
  if (hasActiveTrip !== undefined) filter.activeCar = hasActiveTrip ? { $ne: null } : null;

  let query = Driver.find(filter)
    .sort({ lastName: 1, firstName: 1, _id: 1 })
    .skip((page - 1) * limit)
    .limit(limit);
  // Car model is registered by a later task; populating an unregistered model throws.
  if (mongoose.models.Car) query = query.populate('activeCar', 'vin registrationNumber status');

  const [items, total] = await Promise.all([query, Driver.countDocuments(filter)]);
  return { items, page, limit, total };
}

export async function getDriver(id) {
  const driver = await Driver.findById(id);
  if (!driver) throw new NotFoundError('Driver', id);
  return driver;
}

export function createDriver(data) {
  return Driver.create(data);
}

export async function updateDriver(id, data) {
  const driver = await Driver.findByIdAndUpdate(id, { $set: data }, { new: true, runValidators: true });
  if (!driver) throw new NotFoundError('Driver', id);
  return driver;
}

// Full replace of client-managed fields. System-managed fields (activeCar, tripsCount)
// are untouched; omitted optional fields are cleared (phone) or kept (isBlocked).
export async function replaceDriver(id, data) {
  const update = { $set: data };
  if (data.phone === undefined) update.$unset = { phone: '' };
  const driver = await Driver.findByIdAndUpdate(id, update, { new: true, runValidators: true });
  if (!driver) throw new NotFoundError('Driver', id);
  return driver;
}

// Conditional delete; on a miss, re-read to pick 404 (gone, e.g. deleted concurrently) vs 409.
export async function deleteDriver(id) {
  const res = await Driver.deleteOne({ _id: id, activeCar: null });
  if (res.deletedCount === 1) {
    // A user linked to the deleted driver can no longer act as it.
    await User.updateMany({ driver: id }, { $set: { driver: null } });
    return;
  }
  const driver = await Driver.findById(id).select('activeCar');
  if (!driver) throw new NotFoundError('Driver', id);
  if (driver.activeCar) throw new ConflictError('Driver has an active reservation or trip');
  throw new ConflictError('Driver was modified concurrently, retry');
}
