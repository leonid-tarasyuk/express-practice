import mongoose from 'mongoose';
import { withTransaction } from '../config/db.js';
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

// Conditional delete and unlinking of the user, in one transaction: a user can never stay linked
// to a driver that no longer exists. On a miss, re-read to pick 404 (gone) vs 409.
export async function deleteDriver(id) {
  await withTransaction(async (session) => {
    const res = await Driver.deleteOne({ _id: id, activeCar: null }, { session });
    if (res.deletedCount === 1) {
      // A user linked to the deleted driver can no longer act as it.
      await User.updateMany({ driver: id }, { $set: { driver: null } }, { session });
      return;
    }
    const driver = await Driver.findById(id).select('activeCar').session(session);
    if (!driver) throw new NotFoundError('Driver', id);
    if (driver.activeCar) throw new ConflictError('Driver has an active reservation or trip');
    throw new ConflictError('Driver was modified concurrently, retry');
  });
}
