import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  register,
  login,
  demoLogin,
  getMe,
  updateProfile,
  changePassword,
  logout,
  sendEmailOtp,
  verifyEmailOtp,
} from '../controllers/authController';
import { authenticate } from '../middleware/auth';
import { upload } from '../middleware/upload';
import { env } from '../config/env';

const router = Router();

// Strict brute-force & OTP abuse rate limiter for auth endpoints in production
const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'AUTH_RATE_LIMIT_EXCEEDED',
      message: 'Too many authentication attempts. Please try again in 15 minutes.',
    },
  },
  skip: () => env.NODE_ENV === 'test' || env.NODE_ENV === 'development',
});

// Email OTP Verification Routes
router.post('/email/send-otp', authRateLimiter, sendEmailOtp);
router.post('/email/verify-otp', authRateLimiter, verifyEmailOtp);

// Standard Authentication & Isolated Demo Citizen Routes
router.post('/register', authRateLimiter, register);
router.post('/login', authRateLimiter, login);
router.post('/demo-login', authRateLimiter, demoLogin);
router.post('/logout', authenticate, logout);
router.get('/me', authenticate, getMe);
router.put('/me', authenticate, upload.single('avatar'), updateProfile);
router.post('/change-password', authRateLimiter, authenticate, changePassword);

export default router;
