import { z } from 'zod';
import { objectId, pagination } from './common.js';
import { location } from './car.schemas.js';

export const reserveBody = z.object({ carId: objectId, driverId: objectId }).strict();

export const carIdParams = z.object({ carId: objectId });

export const historyParams = z.object({ carId: objectId, tripId: objectId });

export const tripIdParams = z.object({ tripId: objectId });

export const completeBody = z
  .object({
    mileage: z.number().min(0),
    fuelLevel: z.number().min(0).max(100),
    location: location.optional(),
  })
  .strict();

const dateRange = {
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
};

const checkRange = (q, ctx) => {
  if (q.from && q.to && q.from > q.to) {
    ctx.addIssue({ code: 'custom', path: ['from'], message: 'from must not be after to' });
  }
};

export const listTripsQuery = z
  .object({
    driverId: objectId.optional(),
    carId: objectId.optional(),
    ...dateRange,
    ...pagination,
  })
  .strict()
  .superRefine(checkRange);

export const driverTripsQuery = z.object({ ...dateRange, ...pagination }).strict().superRefine(checkRange);
