import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { authenticate, authorize, authorizeActor, authorizeOwnDriver } from '../middleware/auth.js';
import { ROLE } from '../domain/roles.js';
import { idParams } from '../validation/common.js';
import {
  createDriverBody,
  replaceDriverBody,
  updateDriverBody,
  listDriversQuery,
} from '../validation/driver.schemas.js';
import { driverTripsQuery } from '../validation/trip.schemas.js';
import * as ctrl from '../controllers/driver.controller.js';

const router = Router();
const adminOnly = authorize(ROLE.ADMIN);
// Personal data: admin, or the driver user linked to this driver.
const selfOrAdmin = [authorizeActor, authorizeOwnDriver];

// List and writes: admin. One driver's record, trips and stats: admin or that driver.
router.use(authenticate);

router.get('/', adminOnly, validate({ query: listDriversQuery }), ctrl.list);
router.get('/:id', selfOrAdmin, validate({ params: idParams }), ctrl.get);
router.get('/:id/trips', selfOrAdmin, validate({ params: idParams, query: driverTripsQuery }), ctrl.trips);
router.get('/:id/stats', selfOrAdmin, validate({ params: idParams }), ctrl.stats);
router.post('/', adminOnly, validate({ body: createDriverBody }), ctrl.create);
router.patch('/:id', adminOnly, validate({ params: idParams, body: updateDriverBody }), ctrl.update);
router.put('/:id', adminOnly, validate({ params: idParams, body: replaceDriverBody }), ctrl.replace);
router.delete('/:id', adminOnly, validate({ params: idParams }), ctrl.remove);

export default router;
