import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env';
import { metricsRegistry } from '../middleware/observability';

let geminiInstance: GoogleGenAI | null = null;
let missingGeminiKeyWarned = false;

export class GeminiConfigurationError extends Error {
  constructor(message = 'GEMINI_API_KEY is not configured in backend environment variables.') {
    super(message);
    this.name = 'GeminiConfigurationError';
  }
}

export class GeminiAIError extends Error {
  public readonly status?: number;
  public readonly retryable: boolean;

  constructor(message: string, status?: number, retryable = false) {
    super(message);
    this.name = 'GeminiAIError';
    this.status = status;
    this.retryable = retryable;
  }
}

export function getGeminiApiKey(): string {
  return (process.env.GEMINI_API_KEY || env.GEMINI_API_KEY || '').trim();
}

export function getGeminiModelName(): string {
  return (process.env.GEMINI_MODEL || env.GEMINI_MODEL || 'gemini-3.5-flash').trim();
}

export function isGeminiConfigured(): boolean {
  return Boolean(getGeminiApiKey());
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    if (!missingGeminiKeyWarned) {
      missingGeminiKeyWarned = true;
      console.warn('⚠️ [Gemini AI] GEMINI_API_KEY is not set.');
    }
    throw new GeminiConfigurationError();
  }

  if (!geminiInstance) {
    geminiInstance = new GoogleGenAI({ apiKey });
  }
  return geminiInstance;
}

export function resetGeminiClientForTests(): void {
  geminiInstance = null;
  missingGeminiKeyWarned = false;
}

function isRetryableGeminiError(err: any): { retryable: boolean; status?: number; isTimeout: boolean } {
  const status = typeof err?.status === 'number' ? err.status : err?.response?.status ?? err?.code;
  const numericStatus = typeof status === 'number' ? status : undefined;
  const name = String(err?.name || '');
  const msg = String(err?.message || '').toLowerCase();

  const isTimeout =
    name === 'AbortError' ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('aborted') ||
    msg.includes('deadline exceeded');

  if (err instanceof GeminiConfigurationError) {
    return { retryable: false, status: undefined, isTimeout: false };
  }
  if (numericStatus && [400, 401, 403, 404, 422].includes(numericStatus)) {
    return { retryable: false, status: numericStatus, isTimeout: false };
  }

  // Malformed JSON / empty output from model is retryable within bounded retries so failover can occur if persistent
  if (
    numericStatus === 429 ||
    (numericStatus && numericStatus >= 500) ||
    isTimeout ||
    msg.includes('malformed json') ||
    msg.includes('empty response') ||
    msg.includes('failed schema validation') ||
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED'].includes(String(err?.code || ''))
  ) {
    return { retryable: true, status: numericStatus, isTimeout };
  }

  return { retryable: false, status: numericStatus, isTimeout };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface GeminiRetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
}

export interface GeminiExecutionResult<T> {
  value: T;
  retryCount: number;
}

export async function executeGeminiWithRetry<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  options: GeminiRetryOptions = {}
): Promise<GeminiExecutionResult<T>> {
  const maxRetries = options.maxRetries ?? Math.min(2, env.AI_MAX_RETRIES ?? 2);
  const baseDelayMs = options.baseDelayMs ?? 300;
  const timeoutMs = options.timeoutMs ?? env.AI_TIMEOUT_MS ?? 30000;

  let lastError: any;
  let retriesPerformed = 0;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | null = null;
    const startTime = Date.now();

    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new GeminiAIError(`Gemini AI request timed out after ${timeoutMs}ms`, 504, true));
        }, timeoutMs);
      });

      const value = await Promise.race([operation(controller.signal), timeoutPromise]);
      if (timer) clearTimeout(timer);
      metricsRegistry.recordAiCall(Date.now() - startTime, true);
      return { value, retryCount: retriesPerformed };
    } catch (err: any) {
      if (timer) clearTimeout(timer);
      const { retryable, status, isTimeout } = isRetryableGeminiError(err);
      metricsRegistry.recordAiCall(Date.now() - startTime, false, isTimeout);

      lastError = err;
      if (!retryable || attempt >= maxRetries) {
        if (err instanceof GeminiConfigurationError || err instanceof GeminiAIError) {
          throw err;
        }
        throw new GeminiAIError(
          status === 401 || status === 403
            ? 'Gemini API authentication failed.'
            : status === 429
            ? 'Gemini AI rate limit reached.'
            : err?.message || 'Gemini AI request failed.',
          status,
          retryable
        );
      }

      retriesPerformed++;
      const jitter = Math.floor(Math.random() * 80);
      await sleep(baseDelayMs * Math.pow(2, attempt) + jitter);
    }
  }

  throw lastError;
}

export function parseGeminiJson<T = any>(rawContent: string): T {
  const cleaned = (rawContent || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!cleaned) {
    throw new GeminiAIError('Gemini AI returned an empty response when JSON was expected.', 502, true);
  }

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        // Fall through
      }
    }
    throw new GeminiAIError('Gemini AI returned malformed JSON.', 502, true);
  }
}

export interface GeminiGenerateParams {
  contents: any;
  systemInstruction?: string;
  model?: string;
  temperature?: number;
  maxOutputTokens?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
  maxRetries?: number;
}

/**
 * Generates content via the official @google/genai SDK with timeout & bounded retry enforcement.
 */
export async function generateGeminiContent(
  params: GeminiGenerateParams
): Promise<{ text: string; model: string; retryCount: number }> {
  const client = getGeminiClient();
  const model = (params.model || getGeminiModelName()).trim();

  const { value, retryCount } = await executeGeminiWithRetry(
    async (signal) => {
      const response = await client.models.generateContent({
        model,
        contents: params.contents,
        config: {
          abortSignal: signal,
          temperature: params.temperature ?? 0.1,
          maxOutputTokens: params.maxOutputTokens ?? 1600,
          ...(params.systemInstruction ? { systemInstruction: params.systemInstruction } : {}),
          ...(params.jsonMode ? { responseMimeType: 'application/json' } : {}),
        },
      });

      const text = (response?.text || '').trim();
      if (!text) {
        throw new GeminiAIError('Gemini AI returned an empty response.', 502, true);
      }
      return text;
    },
    { timeoutMs: params.timeoutMs, maxRetries: params.maxRetries }
  );

  return { text: value, model, retryCount };
}
