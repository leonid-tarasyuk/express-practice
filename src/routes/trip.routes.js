import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { authenticate, authorize, authorizeTripActor } from '../middleware/auth.js';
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

// Reads: any authenticated user. Trip actions: admin, or a driver user acting as their own driver
// (checked in the controller/service). History deletion: admin.
router.use(authenticate);

// Literal-prefixed routes first so '/:carId/...' can never shadow them.
router.post('/reservations', authorizeTripActor, validate({ body: reserveBody }), ctrl.reserve);
router.delete('/reservations/:carId', authorizeTripActor, validate({ params: carIdParams }), ctrl.cancel);
router.get('/', validate({ query: listTripsQuery }), ctrl.list);
router.post('/:carId/start', authorizeTripActor, validate({ params: carIdParams }), ctrl.start);
router.post('/:carId/complete', authorizeTripActor, validate({ params: carIdParams, body: completeBody }), ctrl.complete);
router.delete('/:carId/history/:tripId', authorize(ROLE.ADMIN), validate({ params: historyParams }), ctrl.removeHistory);

export default router;
