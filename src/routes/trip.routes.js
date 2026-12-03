import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { authenticate, authorize, authorizeActor } from '../middleware/auth.js';
import { ROLE } from '../domain/roles.js';
import {
  reserveBody,
  carIdParams,
  historyParams,
  completeBody,
  listTripsQuery,
} from '../validation/trip.schemas.js';
import * as ctrl from '../controllers/trip.controller.js';

const router = Router();

// Trip list and actions: admin, or a driver user reading / acting as their own driver (scoped in the
// controller/service). History deletion: admin.
router.use(authenticate);

// Literal-prefixed routes first so '/:carId/...' can never shadow them.
router.post('/reservations', authorizeActor, validate({ body: reserveBody }), ctrl.reserve);
router.delete('/reservations/:carId', authorizeActor, validate({ params: carIdParams }), ctrl.cancel);
router.get('/', authorizeActor, validate({ query: listTripsQuery }), ctrl.list);
router.post('/:carId/start', authorizeActor, validate({ params: carIdParams }), ctrl.start);
router.post('/:carId/complete', authorizeActor, validate({ params: carIdParams, body: completeBody }), ctrl.complete);
router.delete('/:carId/history/:tripId', authorize(ROLE.ADMIN), validate({ params: historyParams }), ctrl.removeHistory);

export default router;
