import { Router } from 'express';
import driverRoutes from './driver.routes.js';
import carRoutes from './car.routes.js';
import tripRoutes from './trip.routes.js';
import authRoutes from './auth.routes.js';

// Single source of truth for mount prefixes (also read by the OpenAPI route-coverage test).
export const mounts = [
  ['/drivers', driverRoutes],
  ['/cars', carRoutes],
  ['/trips', tripRoutes],
  ['/auth', authRoutes],
];

const router = Router();
for (const [prefix, routes] of mounts) router.use(prefix, routes);

export default router;
