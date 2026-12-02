import { z } from 'zod';
import { objectId } from './common.js';

export const reserveBody = z.object({ carId: objectId, driverId: objectId }).strict();

export const carIdParams = z.object({ carId: objectId });
