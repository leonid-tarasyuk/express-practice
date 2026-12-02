import { z } from 'zod';
import { pagination } from './common.js';
import { CAR_STATUSES, MANUAL_STATUSES } from '../domain/carStatus.js';

const currentYear = new Date().getFullYear();

const production = z
  .object({
    make: z.string().trim().min(1),
    model: z.string().trim().min(1),
    year: z.number().int().min(1990).max(currentYear + 1),
    color: z.string().trim().min(1).optional(),
    manufacturedAt: z.coerce.date().optional(),
  })
  .strict();

export const location = z
  .object({
    type: z.literal('Point').default('Point'),
    coordinates: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]),
  })
  .strict();

const base = {
  vin: z.string().trim().toUpperCase().regex(/^[A-HJ-NPR-Z0-9]{17}$/, 'Invalid VIN'),
  registrationNumber: z.string().trim().min(1).toUpperCase(),
  production,
  status: z.enum(CAR_STATUSES),
  fuelLevel: z.number().min(0).max(100),
  mileage: z.number().min(0),
  location,
};

// .strict() rejects currentRun, history and unknown keys.
export const createCarBody = z
  .object({
    ...base,
    status: z.enum(MANUAL_STATUSES).optional(),
    fuelLevel: base.fuelLevel.optional(),
    mileage: base.mileage.optional(),
  })
  .strict();

export const replaceCarBody = createCarBody;

// PATCH: production may be partial (service flattens it to dotted paths).
export const updateCarBody = z
  .object({
    ...Object.fromEntries(Object.entries(base).map(([k, v]) => [k, v.optional()])),
    production: production.partial().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, 'At least one field is required');

const boolQuery = z.enum(['true', 'false']).transform((v) => v === 'true');

const statusList = z
  .string()
  .transform((s) => s.split(',').map((x) => x.trim()))
  .pipe(z.array(z.enum(CAR_STATUSES)).min(1));

const near = z.string().transform((s, ctx) => {
  const parts = s.split(',').map((x) => x.trim());
  const [lng, lat] = parts.map((x) => (x === '' ? NaN : Number(x)));
  if (
    parts.length !== 2 ||
    !Number.isFinite(lng) ||
    !Number.isFinite(lat) ||
    Math.abs(lng) > 180 ||
    Math.abs(lat) > 90
  ) {
    ctx.issues.push({ code: 'custom', message: 'near must be "lng,lat" within valid ranges', input: s });
    return z.NEVER;
  }
  return { lng, lat };
});

export const SORTS = ['mileage', '-mileage', 'fuelLevel', '-fuelLevel', 'createdAt', '-createdAt'];

export const listCarsQuery = z.object({
  ...pagination,
  status: statusList.optional(),
  make: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
  minFuel: z.coerce.number().min(0).max(100).optional(),
  minYear: z.coerce.number().int().optional(),
  maxYear: z.coerce.number().int().optional(),
  maxMileage: z.coerce.number().min(0).optional(),
  near: near.optional(),
  maxDistance: z.coerce.number().int().min(1).default(5000),
  sort: z.enum(SORTS).optional(),
});

export const getCarQuery = z.object({ includeHistory: boolQuery.optional() });
