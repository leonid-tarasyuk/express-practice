import { z } from 'zod';
import { pagination } from './common.js';

const base = {
  licenseNumber: z.string().trim().regex(/^[A-Za-z0-9-]{5,20}$/, 'Invalid license number'),
  firstName: z.string().trim().min(2).max(50),
  lastName: z.string().trim().min(2).max(50),
  email: z.email(),
  phone: z.string().regex(/^\+[1-9]\d{7,14}$/, 'Phone must be in E.164 format'),
  dateOfBirth: z.coerce.date(),
  licenseExpiresAt: z.coerce.date(),
  isBlocked: z.boolean(),
};

// .strict() rejects system-managed fields (activeCar, tripsCount) and unknown keys.
export const createDriverBody = z
  .object({ ...base, phone: base.phone.optional(), isBlocked: base.isBlocked.optional() })
  .strict();

export const replaceDriverBody = createDriverBody;

export const updateDriverBody = z
  .object(Object.fromEntries(Object.entries(base).map(([k, v]) => [k, v.optional()])))
  .strict()
  .refine((b) => Object.keys(b).length > 0, 'At least one field is required');

const boolQuery = z.enum(['true', 'false']).transform((v) => v === 'true');

export const listDriversQuery = z
  .object({
    ...pagination,
    search: z.string().trim().min(1).max(100).optional(),
    isBlocked: boolQuery.optional(),
    hasActiveTrip: boolQuery.optional(),
  })
  .strict();
