import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  classifyComplaint,
  analyzeResolution,
  transcribeVoiceAudio,
  translateComplaintText,
} from '../controllers/aiController';
import { authenticate, optionalAuthenticate } from '../middleware/auth';
import { upload } from '../middleware/upload';
import { env } from '../config/env';

const router = Router();

// Dedicated rate limiter for AI endpoints to protect Groq API quota and prevent abuse
const aiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'AI_RATE_LIMIT_EXCEEDED', message: 'Too many AI requests. Please wait a moment and try again.' },
  },
  skip: () => env.NODE_ENV === 'test',
});

router.use(aiRateLimiter);

router.post('/classify-complaint', optionalAuthenticate, upload.array('photos', 5), classifyComplaint);
router.post('/analyze-resolution', authenticate, analyzeResolution);
router.post('/transcribe-audio', upload.single('audio'), transcribeVoiceAudio);
router.post('/translate-text', translateComplaintText);

export default router;
