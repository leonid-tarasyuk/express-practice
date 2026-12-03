import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { authLimiter } from '../middleware/security.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { idParams } from '../validation/common.js';
import { registerBody, loginBody, updateUserBody } from '../validation/auth.schemas.js';
import { ROLE } from '../domain/roles.js';
import * as ctrl from '../controllers/auth.controller.js';

const router = Router();

router.post('/register', authLimiter, validate({ body: registerBody }), ctrl.register);
router.post('/login', authLimiter, validate({ body: loginBody }), ctrl.login);
router.get('/me', authenticate, ctrl.me);
router.patch(
  '/users/:id',
  authenticate,
  authorize(ROLE.ADMIN),
  validate({ params: idParams, body: updateUserBody }),
  ctrl.updateUser,
);

export default router;
