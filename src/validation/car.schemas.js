import { z } from 'zod';
import { pagination } from './common.js';
import { CAR_STATUSES, MANUAL_STATUSES } from '../domain/carStatus.js';
import { REGISTRATION_NUMBER, VIN } from '../models/car.model.js';

// Evaluated on every validation, not once at module load.
const nextYear = () => new Date().getFullYear() + 1;

const production = z
  .object({
    make: z.string().trim().min(1).max(50),
    model: z.string().trim().min(1).max(50),
    year: z
      .number()
      .int()
      .min(1990)
      .refine((y) => y <= nextYear(), { message: 'year must not be after next year' }),
    color: z.string().trim().min(1).max(30).optional(),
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
  vin: z.string().trim().toUpperCase().regex(VIN, 'Invalid VIN'),
  registrationNumber: z
    .string()
    .trim()
    .toUpperCase()
    .regex(REGISTRATION_NUMBER, 'Invalid registration number: 2-15 letters, digits, spaces or hyphens'),
  production,
  status: z.enum(CAR_STATUSES),
  fuelLevel: z.number().min(0).max(100),
  mileage: z.number().min(0),
  location,
};

// .strict() rejects currentTrip and unknown keys.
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
    production: production
      .partial()
      .refine((p) => Object.keys(p).length > 0, 'production must contain at least one field')
      .optional(),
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

export const listCarsQuery = z
  .object({
    ...pagination,
    status: statusList.optional(),
    make: z.string().trim().min(1).max(50).optional(),
    model: z.string().trim().min(1).max(50).optional(),
    minFuel: z.coerce.number().min(0).max(100).optional(),
    minYear: z.coerce.number().int().optional(),
    maxYear: z.coerce.number().int().optional(),
    maxMileage: z.coerce.number().min(0).optional(),
    near: near.optional(),
    // Default (5000 m) is applied by the service, only together with near.
    maxDistance: z.coerce.number().int().min(1).optional(),
    sort: z.enum(SORTS).optional(),
  })
  // Unknown query parameters (e.g. a misspelt filter) are a 400, not silently ignored.
  .strict()
  .superRefine((q, ctx) => {
    if (q.minYear !== undefined && q.maxYear !== undefined && q.minYear > q.maxYear) {
      ctx.addIssue({ code: 'custom', path: ['minYear'], message: 'minYear must not be greater than maxYear' });
    }
    if (q.maxDistance !== undefined && !q.near) {
      ctx.addIssue({ code: 'custom', path: ['maxDistance'], message: 'maxDistance requires near' });
    }
  });

export const getCarQuery = z
  .object({
    includeHistory: boolQuery.optional(),
    // How many of the most recent trips includeHistory returns (default 20, set by the service);
    // all of them: GET /trips?carId=.
    historyLimit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict()
  .superRefine((q, ctx) => {
    if (q.historyLimit !== undefined && q.includeHistory !== true) {
      ctx.addIssue({ code: 'custom', path: ['historyLimit'], message: 'historyLimit requires includeHistory=true' });
    }
  });
