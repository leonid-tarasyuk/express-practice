import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { authenticate, authorize } from '../middleware/auth.js';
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

// Reads: any authenticated user. Writes: admin.
router.use(authenticate);

router.get('/', validate({ query: listDriversQuery }), ctrl.list);
router.get('/:id', validate({ params: idParams }), ctrl.get);
router.get('/:id/trips', validate({ params: idParams, query: driverTripsQuery }), ctrl.trips);
router.get('/:id/stats', validate({ params: idParams }), ctrl.stats);
router.post('/', adminOnly, validate({ body: createDriverBody }), ctrl.create);
router.patch('/:id', adminOnly, validate({ params: idParams, body: updateDriverBody }), ctrl.update);
router.put('/:id', adminOnly, validate({ params: idParams, body: replaceDriverBody }), ctrl.replace);
router.delete('/:id', adminOnly, validate({ params: idParams }), ctrl.remove);

export default router;
