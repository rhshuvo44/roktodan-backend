import { Router } from 'express';
import { AuthController } from './auth.controller';
import { requireAuth } from '../../common/middleware/auth';

const router = Router();
router.post('/otp/request', AuthController.requestOtp);
router.post('/otp/verify', AuthController.verifyOtp);
router.post('/refresh', AuthController.refresh);
router.post('/logout', requireAuth, AuthController.logout);
router.post('/logout-all', requireAuth, AuthController.logoutAll);
router.get('/me', requireAuth, AuthController.me);
export default router;
