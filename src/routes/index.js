import { Router } from 'express';
import driverRoutes from './driver.routes.js';

const router = Router();

router.use('/drivers', driverRoutes);

export default router;
