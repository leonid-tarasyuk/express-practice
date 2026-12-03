import { z } from 'zod';
import { objectId } from './common.js';
import { ROLES } from '../domain/roles.js';

export const email = z.string().trim().toLowerCase().pipe(z.email());

// bcrypt only uses the first 72 bytes of a password, so longer ones are rejected rather than cut.
export const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .refine((p) => Buffer.byteLength(p, 'utf8') <= 72, 'Password must be at most 72 bytes')
  .refine((p) => /\p{L}/u.test(p) && /\d/.test(p), 'Password must contain at least one letter and one digit');

// .strict() rejects role and any other system field: self-registration always creates a driver.
export const registerBody = z.object({ email, password }).strict();

export const loginBody = z.object({ email, password: z.string().min(1) }).strict();

export const updateUserBody = z
  .object({
    role: z.enum(ROLES).optional(),
    driverId: objectId.nullable().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, 'At least one field is required');
