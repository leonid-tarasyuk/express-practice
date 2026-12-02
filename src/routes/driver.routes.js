import { Router } from 'express';
import { validate } from '../middleware/validate.js';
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

router.get('/', validate({ query: listDriversQuery }), ctrl.list);
router.get('/:id', validate({ params: idParams }), ctrl.get);
router.get('/:id/trips', validate({ params: idParams, query: driverTripsQuery }), ctrl.trips);
router.get('/:id/stats', validate({ params: idParams }), ctrl.stats);
router.post('/', validate({ body: createDriverBody }), ctrl.create);
router.patch('/:id', validate({ params: idParams, body: updateDriverBody }), ctrl.update);
router.put('/:id', validate({ params: idParams, body: replaceDriverBody }), ctrl.replace);
router.delete('/:id', validate({ params: idParams }), ctrl.remove);

export default router;
