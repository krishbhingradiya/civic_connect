import dotenv from 'dotenv';
import path from 'path';

// Load backend/.env first (takes precedence over root .env), then root .env for any shared defaults
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

export const env = {
  PORT: parseInt(process.env.PORT || '5001', 10),
  NODE_ENV: process.env.NODE_ENV || 'development',
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://localhost:27017/civicconnect',
  JWT_SECRET: process.env.JWT_SECRET || 'civicconnect-super-secret-jwt-key-2026',
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET || 'civicconnect-super-secret-refresh-key-2026',
  JWT_EXPIRY: process.env.JWT_EXPIRY || '1h',
  JWT_REFRESH_EXPIRY: process.env.JWT_REFRESH_EXPIRY || '7d',
  
  // Multimodal AI Primary (Google Gemini) & Automatic Failover (Groq)
  AI_PROVIDER: (process.env.AI_PROVIDER === 'fallback'
    ? 'fallback'
    : process.env.AI_PROVIDER === 'groq'
    ? 'groq'
    : 'gemini') as 'gemini' | 'groq' | 'fallback',
  GEMINI_API_KEY: (process.env.GEMINI_API_KEY || '').trim(),
  GEMINI_MODEL: (process.env.GEMINI_MODEL || 'gemini-3.5-flash').trim(),
  GROQ_API_KEY: (process.env.GROQ_API_KEY || '').trim(),
  GROQ_MODEL: (process.env.GROQ_MODEL || 'openai/gpt-oss-20b').trim(),
  GROQ_VISION_MODEL: (process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b').trim(),
  GROQ_TRANSCRIPTION_MODEL: (
    process.env.GROQ_TRANSCRIPTION_MODEL ||
    process.env.GROQ_AUDIO_MODEL ||
    'whisper-large-v3'
  ).trim(),
  GROQ_AUDIO_MODEL: (
    process.env.GROQ_TRANSCRIPTION_MODEL ||
    process.env.GROQ_AUDIO_MODEL ||
    'whisper-large-v3'
  ).trim(),
  GROQ_BASE_URL: (process.env.GROQ_BASE_URL || 'https://api.groq.com').trim(),
  AI_FALLBACK_ENABLED: process.env.AI_FALLBACK_ENABLED !== 'false',
  AI_TIMEOUT_MS: Math.max(1000, parseInt(process.env.AI_TIMEOUT_MS || '30000', 10) || 30000),
  AI_MAX_RETRIES: Math.max(0, parseInt(process.env.AI_MAX_RETRIES || '2', 10) || 2),
  AI_CONCURRENCY_LIMIT: Math.max(1, parseInt(process.env.AI_CONCURRENCY_LIMIT || '4', 10) || 4),
  AI_CACHE_TTL_MS: Math.max(0, parseInt(process.env.AI_CACHE_TTL_MS || '900000', 10) || 900000),
  AI_CONFIDENCE_THRESHOLD: Math.min(
    1,
    Math.max(0, parseFloat(process.env.AI_CONFIDENCE_THRESHOLD || '0.70') || 0.7)
  ),

  // Storage
  STORAGE_PROVIDER: (process.env.STORAGE_PROVIDER || 'local') as 'cloudinary' | 'local',
  CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME || '',
  CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY || '',
  CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET || '',

  // SLA & Automation
  SLA_MONITOR_ENABLED: process.env.SLA_MONITOR_ENABLED !== 'false',
  SLA_MONITOR_INTERVAL_MINUTES: parseInt(process.env.SLA_MONITOR_INTERVAL_MINUTES || '60', 10),
  SLA_DUE_SOON_HOURS: parseInt(process.env.SLA_DUE_SOON_HOURS || '6', 10),

  // Demo Data Isolation (strictly disabled by default in production unless explicitly enabled)
  ENABLE_DEMO_DATA:
    process.env.NODE_ENV === 'production'
      ? process.env.ENABLE_DEMO_DATA === 'true'
      : process.env.ENABLE_DEMO_DATA !== 'false',
  DEMO_CITIZEN_ENABLED: process.env.DEMO_CITIZEN_ENABLED !== 'false',
  DEMO_CITIZEN_EMAIL: (process.env.DEMO_CITIZEN_EMAIL || 'citizen.rahul@example.com').trim().toLowerCase(),
  DEMO_CITIZEN_NAME: (process.env.DEMO_CITIZEN_NAME || 'Rahul Mehta').trim(),
  DEMO_CITIZEN_PASSWORD: (process.env.DEMO_CITIZEN_PASSWORD || '').trim(),
  DEMO_GOV_ENABLED: process.env.DEMO_GOV_ENABLED !== 'false',
  DEMO_FIELD_WORKER_EMAIL: (process.env.DEMO_FIELD_WORKER_EMAIL || 'demo.fieldworker@civicconnect.gov.in').trim().toLowerCase(),
  DEMO_FIELD_WORKER_NAME: (process.env.DEMO_FIELD_WORKER_NAME || 'Rajesh Patel (Field Worker Demo)').trim(),
  DEMO_FIELD_WORKER_PASSWORD: (process.env.DEMO_FIELD_WORKER_PASSWORD || '').trim(),
  DEMO_MUNICIPALITY_EMAIL: (process.env.DEMO_MUNICIPALITY_EMAIL || 'demo.municipality@civicconnect.gov.in').trim().toLowerCase(),
  DEMO_MUNICIPALITY_NAME: (process.env.DEMO_MUNICIPALITY_NAME || 'Anand ULB Admin (Demo)').trim(),
  DEMO_MUNICIPALITY_PASSWORD: (process.env.DEMO_MUNICIPALITY_PASSWORD || '').trim(),
  DEMO_SUPER_ADMIN_EMAIL: (process.env.DEMO_SUPER_ADMIN_EMAIL || 'demo.superadmin@civicconnect.gov.in').trim().toLowerCase(),
  DEMO_SUPER_ADMIN_NAME: (process.env.DEMO_SUPER_ADMIN_NAME || 'State Apex Commissioner (Demo)').trim(),
  DEMO_SUPER_ADMIN_PASSWORD: (process.env.DEMO_SUPER_ADMIN_PASSWORD || '').trim(),

  // Web & Security
  FRONTEND_URL: process.env.FRONTEND_URL || 'http://localhost:5173',
  ALLOWED_ORIGINS: (process.env.ALLOWED_ORIGINS || '').trim(),
  MAX_IMAGE_SIZE_MB: parseInt(process.env.MAX_IMAGE_SIZE_MB || '10', 10),
  MAX_AUDIO_SIZE_MB: parseInt(process.env.MAX_AUDIO_SIZE_MB || '25', 10),
  MAX_VIDEO_SIZE_MB: parseInt(process.env.MAX_VIDEO_SIZE_MB || '50', 10),

  // Brevo & SMTP Transactional Email Service
  EMAIL_PROVIDER: (process.env.EMAIL_PROVIDER || 'auto').trim().toLowerCase() as 'auto' | 'brevo' | 'smtp',
  BREVO_API_KEY: (process.env.BREVO_API_KEY || '').trim(),
  BREVO_SENDER_EMAIL: (process.env.BREVO_SENDER_EMAIL || 'noreply@civicconnect.gov.in').trim(),
  BREVO_SENDER_NAME: (process.env.BREVO_SENDER_NAME || 'CivicConnect Citizen Services').trim(),
  SMTP_HOST: (process.env.SMTP_HOST || '').trim(),
  SMTP_PORT: parseInt(process.env.SMTP_PORT || '587', 10) || 587,
  SMTP_SECURE: process.env.SMTP_SECURE === 'true',
  SMTP_USER: (process.env.SMTP_USER || '').trim(),
  SMTP_PASS: (process.env.SMTP_PASS || '').trim(),
  EMAIL_DEV_MOCK: process.env.EMAIL_DEV_MOCK === 'true',
};

const DEFAULT_DEV_JWT_SECRETS = new Set([
  'civicconnect-super-secret-jwt-key-2026',
  'civicconnect-super-secret-refresh-key-2026',
  'your_jwt_access_secret_key_change_in_production',
  'your_jwt_refresh_secret_key_change_in_production',
]);

/**
 * Validates AI provider and failover configuration at startup without logging any secret values.
 */
export function validateAIConfiguration(): {
  valid: boolean;
  warnings: string[];
  primaryProvider: string;
  fallbackEnabled: boolean;
  geminiConfigured: boolean;
  groqConfigured: boolean;
} {
  const warnings: string[] = [];
  const geminiConfigured = Boolean(env.GEMINI_API_KEY);
  const groqConfigured = Boolean(env.GROQ_API_KEY);

  if (env.AI_PROVIDER === 'gemini' && !geminiConfigured) {
    warnings.push(
      groqConfigured && env.AI_FALLBACK_ENABLED
        ? 'GEMINI_API_KEY is not set; primary Gemini calls will fail over to Groq.'
        : 'GEMINI_API_KEY is not set and no active Groq fallback is available; verification will return AI_UNAVAILABLE.'
    );
  }
  if (env.AI_PROVIDER === 'groq' && !groqConfigured) {
    warnings.push('AI_PROVIDER=groq is selected without GROQ_API_KEY.');
  }
  if (env.AI_FALLBACK_ENABLED && !groqConfigured && env.AI_PROVIDER === 'gemini') {
    warnings.push('AI_FALLBACK_ENABLED=true but GROQ_API_KEY is empty; Groq fallback and Whisper STT will be unavailable.');
  }
  if (!env.GEMINI_MODEL) {
    warnings.push('GEMINI_MODEL is empty; defaulting to gemini-3.5-flash.');
  }
  if (!env.GROQ_VISION_MODEL) {
    warnings.push('GROQ_VISION_MODEL is empty; defaulting to qwen/qwen3.8-27b.');
  }
  if (!env.GROQ_TRANSCRIPTION_MODEL) {
    warnings.push('GROQ_TRANSCRIPTION_MODEL is empty; defaulting to whisper-large-v3.');
  }

  if (env.NODE_ENV !== 'test') {
    for (const w of warnings) {
      console.warn(`⚠️ [AI Config] ${w}`);
    }
  }

  return {
    valid: (env.AI_PROVIDER === 'gemini' && geminiConfigured) || (env.AI_PROVIDER === 'groq' && groqConfigured),
    warnings,
    primaryProvider: env.AI_PROVIDER,
    fallbackEnabled: env.AI_FALLBACK_ENABLED,
    geminiConfigured,
    groqConfigured,
  };
}

/**
 * Validates critical runtime settings for production boots without logging secret values.
 */
export function validateProductionConfig(): { warnings: string[] } {
  const warnings: string[] = [];
  if (env.NODE_ENV !== 'production') {
    return { warnings };
  }

  if (DEFAULT_DEV_JWT_SECRETS.has(env.JWT_SECRET) || env.JWT_SECRET.length < 32) {
    throw new Error('Production startup aborted: JWT_SECRET must be set to a unique >= 32-character secret.');
  }
  if (DEFAULT_DEV_JWT_SECRETS.has(env.JWT_REFRESH_SECRET) || env.JWT_REFRESH_SECRET.length < 32) {
    throw new Error('Production startup aborted: JWT_REFRESH_SECRET must be set to a unique >= 32-character secret.');
  }
  if (!process.env.MONGODB_URI || env.MONGODB_URI.includes('localhost') || env.MONGODB_URI.includes('127.0.0.1')) {
    warnings.push('MONGODB_URI appears empty or points to localhost in NODE_ENV=production.');
  }
  if (env.AI_PROVIDER === 'gemini' && !env.GEMINI_API_KEY && !env.GROQ_API_KEY) {
    warnings.push('AI_PROVIDER=gemini is selected without GEMINI_API_KEY or GROQ_API_KEY; AI verification will return AI_UNAVAILABLE.');
  } else if (env.AI_PROVIDER === 'groq' && !env.GROQ_API_KEY) {
    warnings.push('AI_PROVIDER=groq is selected without GROQ_API_KEY; AI verification will return AI_UNAVAILABLE.');
  }
  if (
    env.STORAGE_PROVIDER !== 'cloudinary' ||
    !env.CLOUDINARY_CLOUD_NAME ||
    !env.CLOUDINARY_API_KEY ||
    !env.CLOUDINARY_API_SECRET
  ) {
    warnings.push('STORAGE_PROVIDER is not fully configured for Cloudinary; local container storage is ephemeral.');
  }
  if (!env.ALLOWED_ORIGINS && env.FRONTEND_URL.includes('localhost')) {
    warnings.push('FRONTEND_URL still references localhost and ALLOWED_ORIGINS is empty.');
  }

  for (const w of warnings) {
    console.warn(`⚠️ [Production Config] ${w}`);
  }
  return { warnings };
}

/**
 * Shared CORS origin predicate used by both Express HTTP routes and Socket.IO WebSockets.
 */
export function isAllowedCorsOrigin(origin?: string): boolean {
  if (!origin) return true;
  const extraOrigins = (env.ALLOWED_ORIGINS || process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const normalizedOrigin = origin.trim().replace(/\/+$/, '');
  const allowedStatic = [
    env.FRONTEND_URL.replace(/\/+$/, ''),
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    ...extraOrigins,
  ];
  return (
    env.NODE_ENV === 'development' ||
    env.NODE_ENV === 'test' ||
    allowedStatic.includes(normalizedOrigin) ||
    normalizedOrigin.includes('localhost') ||
    normalizedOrigin.includes('127.0.0.1') ||
    normalizedOrigin.endsWith('.onrender.com') ||
    normalizedOrigin.endsWith('.vercel.app')
  );
}
