import { Router } from 'express';
import { validate } from '../middleware/validate.js';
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

router.get('/', validate({ query: listCarsQuery }), ctrl.list);
router.get('/:id', validate({ params: idParams, query: getCarQuery }), ctrl.get);
router.post('/', validate({ body: createCarBody }), ctrl.create);
router.patch('/:id', validate({ params: idParams, body: updateCarBody }), ctrl.update);
router.put('/:id', validate({ params: idParams, body: replaceCarBody }), ctrl.replace);
router.delete('/:id', validate({ params: idParams }), ctrl.remove);

export default router;
