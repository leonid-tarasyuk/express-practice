import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import {
  reserveBody,
  carIdParams,
  historyParams,
  completeBody,
  listTripsQuery,
} from '../validation/trip.schemas.js';
import * as ctrl from '../controllers/trip.controller.js';

const router = Router();

// Literal-prefixed routes first so '/:carId/...' can never shadow them.
router.post('/reservations', validate({ body: reserveBody }), ctrl.reserve);
router.delete('/reservations/:carId', validate({ params: carIdParams }), ctrl.cancel);
router.get('/', validate({ query: listTripsQuery }), ctrl.list);
router.post('/:carId/start', validate({ params: carIdParams }), ctrl.start);
router.post('/:carId/complete', validate({ params: carIdParams, body: completeBody }), ctrl.complete);
router.delete('/:carId/history/:tripId', validate({ params: historyParams }), ctrl.removeHistory);

export default router;
