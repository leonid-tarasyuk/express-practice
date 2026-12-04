import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { authenticate, authorize, authorizeActor } from '../middleware/auth.js';
import { ROLE } from '../domain/roles.js';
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

// Trip list, reads and actions: admin, or a driver user reading / acting as their own driver (scoped
// in the controller/service). Trip deletion: admin.
router.use(authenticate);

// Literal-prefixed routes first so '/:carId/...' and '/:tripId' can never shadow them.
router.post('/reservations', authorizeActor, validate({ body: reserveBody }), ctrl.reserve);
router.delete('/reservations/:carId', authorizeActor, validate({ params: carIdParams }), ctrl.cancel);
router.get('/', authorizeActor, validate({ query: listTripsQuery }), ctrl.list);
router.get('/:tripId', authorizeActor, validate({ params: tripIdParams }), ctrl.get);
router.delete('/:tripId', authorize(ROLE.ADMIN), validate({ params: tripIdParams }), ctrl.remove);
router.post('/:carId/start', authorizeActor, validate({ params: carIdParams }), ctrl.start);
router.post('/:carId/complete', authorizeActor, validate({ params: carIdParams, body: completeBody }), ctrl.complete);
// Deprecated: use DELETE /trips/:tripId.
router.delete('/:carId/history/:tripId', authorize(ROLE.ADMIN), validate({ params: historyParams }), ctrl.removeHistory);

export default router;
