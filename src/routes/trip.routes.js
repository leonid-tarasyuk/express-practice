import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { reserveBody, carIdParams } from '../validation/trip.schemas.js';
import * as ctrl from '../controllers/trip.controller.js';

const router = Router();

router.post('/reservations', validate({ body: reserveBody }), ctrl.reserve);
router.delete('/reservations/:carId', validate({ params: carIdParams }), ctrl.cancel);
router.post('/:carId/start', validate({ params: carIdParams }), ctrl.start);

export default router;
