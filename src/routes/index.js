import { Router } from 'express';
import driverRoutes from './driver.routes.js';
import carRoutes from './car.routes.js';
import tripRoutes from './trip.routes.js';

const router = Router();

router.use('/drivers', driverRoutes);
router.use('/cars', carRoutes);
router.use('/trips', tripRoutes);

export default router;
