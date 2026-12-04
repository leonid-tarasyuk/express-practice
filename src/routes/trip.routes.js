import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import {
  reserveBody,
  carIdParams,
  historyParams,
  tripIdParams,
  completeBody,
  listTripsQuery,
} from '../validation/trip.schemas.js';
import * as ctrl from '../controllers/trip.controller.js';

const router = Router();

// Literal-prefixed routes first so '/:carId/...' and '/:tripId' can never shadow them.
router.post('/reservations', validate({ body: reserveBody }), ctrl.reserve);
router.delete('/reservations/:carId', validate({ params: carIdParams }), ctrl.cancel);
router.get('/', validate({ query: listTripsQuery }), ctrl.list);
router.get('/:tripId', validate({ params: tripIdParams }), ctrl.get);
router.delete('/:tripId', validate({ params: tripIdParams }), ctrl.remove);
router.post('/:carId/start', validate({ params: carIdParams }), ctrl.start);
router.post('/:carId/complete', validate({ params: carIdParams, body: completeBody }), ctrl.complete);
// Deprecated: use DELETE /trips/:tripId.
router.delete('/:carId/history/:tripId', validate({ params: historyParams }), ctrl.removeHistory);

export default router;
