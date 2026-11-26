import { Router } from 'express';
import {
  forgotPassword,
  googleLogin,
  login,
  logout,
  refresh,
  register,
  resetPassword,
} from '../controllers/authController';

// Router for authentication, token lifecycle, and password recovery endpoints
const router = Router();

// Account registration and session sign-in routes
router.post('/register', register);
router.post('/login', login);
router.post('/google', googleLogin);

// Token refresh and sign-out routes
router.post('/refresh', refresh);
router.post('/logout', logout);

// Password reset request and confirmation routes
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);

export default router;