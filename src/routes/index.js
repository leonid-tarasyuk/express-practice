import { Router } from 'express';
import driverRoutes from './driver.routes.js';
import carRoutes from './car.routes.js';

const router = Router();

router.use('/drivers', driverRoutes);
router.use('/cars', carRoutes);

export default router;
