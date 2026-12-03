import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { ROLE } from '../domain/roles.js';
import { idParams } from '../validation/common.js';
import {
  createCarBody,
  replaceCarBody,
  updateCarBody,
  listCarsQuery,
  getCarQuery,
} from '../validation/car.schemas.js';
import * as ctrl from '../controllers/car.controller.js';

const router = Router();
const adminOnly = authorize(ROLE.ADMIN);

// Reads: any authenticated user (includeHistory=true: admin, checked in the controller). Writes: admin.
router.use(authenticate);

router.get('/', validate({ query: listCarsQuery }), ctrl.list);
router.get('/:id', validate({ params: idParams, query: getCarQuery }), ctrl.get);
router.post('/', adminOnly, validate({ body: createCarBody }), ctrl.create);
router.patch('/:id', adminOnly, validate({ params: idParams, body: updateCarBody }), ctrl.update);
router.put('/:id', adminOnly, validate({ params: idParams, body: replaceCarBody }), ctrl.replace);
router.delete('/:id', adminOnly, validate({ params: idParams }), ctrl.remove);

export default router;
