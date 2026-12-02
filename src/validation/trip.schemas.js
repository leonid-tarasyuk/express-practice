import { z } from 'zod';
import { objectId, pagination } from './common.js';
import { location } from './car.schemas.js';

export const reserveBody = z.object({ carId: objectId, driverId: objectId }).strict();

export const carIdParams = z.object({ carId: objectId });

export const historyParams = z.object({ carId: objectId, tripId: objectId });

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

export const listTripsQuery = z.object({
  driverId: objectId.optional(),
  carId: objectId.optional(),
  ...dateRange,
  ...pagination,
});

export const driverTripsQuery = z.object({ ...dateRange, ...pagination });
