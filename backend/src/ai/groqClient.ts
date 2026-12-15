import Groq, { toFile } from 'groq-sdk';
import { env } from '../config/env';
import { metricsRegistry } from '../middleware/observability';

let groqInstance: Groq | null = null;
let missingKeyWarned = false;

// Bounded concurrency semaphore + singleflight in-flight deduplication for Groq calls
let activeRequests = 0;
const waitQueue: Array<() => void> = [];
const inFlightRequests = new Map<string, Promise<any>>();

function getConcurrencyLimit(): number {
  const configured = parseInt(process.env.AI_CONCURRENCY_LIMIT || '', 10);
  if (!Number.isNaN(configured) && configured >= 1) return configured;
  return env.AI_CONCURRENCY_LIMIT || 4;
}

async function acquireConcurrencySlot(): Promise<void> {
  const limit = getConcurrencyLimit();
  if (activeRequests < limit) {
    activeRequests++;
    metricsRegistry.setAiConcurrencyState(activeRequests, waitQueue.length);
    return;
  }

  await new Promise<void>((resolve) => {
    waitQueue.push(resolve);
    metricsRegistry.setAiConcurrencyState(activeRequests, waitQueue.length);
  });
  activeRequests++;
  metricsRegistry.setAiConcurrencyState(activeRequests, waitQueue.length);
}

function releaseConcurrencySlot(): void {
  activeRequests = Math.max(0, activeRequests - 1);
  const next = waitQueue.shift();
  metricsRegistry.setAiConcurrencyState(activeRequests, waitQueue.length);
  if (next) next();
}

export function getGroqQueueState(): { activeInFlight: number; queued: number; limit: number } {
  return {
    activeInFlight: activeRequests,
    queued: waitQueue.length,
    limit: getConcurrencyLimit(),
  };
}

export class GroqConfigurationError extends Error {
  constructor(message = 'GROQ_API_KEY is not configured in backend environment variables.') {
    super(message);
    this.name = 'GroqConfigurationError';
  }
}

export class GroqAIError extends Error {
  public readonly status?: number;
  public readonly retryable: boolean;

  constructor(message: string, status?: number, retryable = false) {
    super(message);
    this.name = 'GroqAIError';
    this.status = status;
    this.retryable = retryable;
  }
}

/**
 * Returns the singleton Groq client initialized once from process.env.GROQ_API_KEY.
 * Throws GroqConfigurationError without crashing the server when the key is missing.
 */
export function getGroqClient(): Groq {
  const apiKey = (process.env.GROQ_API_KEY || env.GROQ_API_KEY || '').trim();
  if (!apiKey) {
    if (!missingKeyWarned) {
      missingKeyWarned = true;
      console.warn('⚠️ [Groq AI] GROQ_API_KEY is not set. Using deterministic fallback engines.');
    }
    throw new GroqConfigurationError();
  }

  if (!groqInstance) {
    // Normalize base URL: groq-sdk appends /openai/v1 internally
    const rawBase = (process.env.GROQ_BASE_URL || env.GROQ_BASE_URL || 'https://api.groq.com').trim();
    const baseURL = rawBase.replace(/\/openai\/v1\/?$/i, '').replace(/\/+$/, '');

    groqInstance = new Groq({
      apiKey,
      baseURL,
      maxRetries: 0, // Retries are controlled explicitly via executeWithRetry()
      timeout: env.AI_TIMEOUT_MS,
    });
  }

  return groqInstance;
}

export function isGroqConfigured(): boolean {
  return Boolean((process.env.GROQ_API_KEY || env.GROQ_API_KEY || '').trim());
}

export function resetGroqClientForTests(): void {
  groqInstance = null;
  missingKeyWarned = false;
  inFlightRequests.clear();
  activeRequests = 0;
  waitQueue.length = 0;
  metricsRegistry.setAiConcurrencyState(0, 0);
}

/**
 * Sanitizes untrusted citizen input before embedding inside LLM prompts to reduce prompt-injection risk.
 */
export function sanitizeUntrustedText(input: unknown, maxLength = 4000): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/\0/g, '')
    .replace(/<\/?(?:citizen_report_data|system|assistant|instruction)[^>]*>/gi, ' ')
    .trim()
    .slice(0, maxLength);
}

/**
 * Safely parses JSON from an LLM response, stripping optional markdown code fences.
 */
export function parseStructuredJson<T = any>(rawContent: string): T {
  const cleaned = (rawContent || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!cleaned) {
    throw new GroqAIError('Groq AI returned an empty response when JSON was expected.', 502, true);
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
        // Fall through to error
      }
    }
    throw new GroqAIError('Groq AI returned malformed JSON.', 502, true);
  }
}

function isRetryableError(err: any): { retryable: boolean; status?: number; isTimeout: boolean } {
  const status = typeof err?.status === 'number' ? err.status : err?.response?.status;
  const name = String(err?.name || '');
  const msg = String(err?.message || '').toLowerCase();

  const isTimeout =
    name === 'APIConnectionTimeoutError' ||
    name === 'AbortError' ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('aborted');

  // Never retry missing key, 400 Bad Request, 401/403 Auth/Permission, 404 Not Found, 422 Validation
  if (err instanceof GroqConfigurationError) {
    return { retryable: false, status: undefined, isTimeout: false };
  }
  if (status && [400, 401, 403, 404, 422].includes(status)) {
    return { retryable: false, status, isTimeout: false };
  }

  // Retry 429 Rate Limit, 5xx Server Errors, timeouts, malformed JSON, and transient connection errors
  if (
    status === 429 ||
    (status && status >= 500) ||
    isTimeout ||
    msg.includes('malformed json') ||
    msg.includes('empty response') ||
    name === 'APIConnectionError' ||
    ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND'].includes(err?.code)
  ) {
    return { retryable: true, status, isTimeout };
  }

  return { retryable: false, status, isTimeout };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  dedupeKey?: string;
}

/**
 * Executes a Groq operation with bounded concurrency, optional in-flight singleflight deduplication,
 * strict timeout enforcement, and exponential backoff for retryable errors.
 */
export async function executeWithRetry<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  if (options.dedupeKey && inFlightRequests.has(options.dedupeKey)) {
    metricsRegistry.recordAiDeduplicated();
    return inFlightRequests.get(options.dedupeKey) as Promise<T>;
  }

  const run = async (): Promise<T> => {
    await acquireConcurrencySlot();
    try {
      const maxRetries = options.maxRetries ?? env.AI_MAX_RETRIES ?? 2;
      const baseDelayMs = options.baseDelayMs ?? 300;
      const timeoutMs = options.timeoutMs ?? env.AI_TIMEOUT_MS;

      let lastError: any;

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        const controller = new AbortController();
        let timer: NodeJS.Timeout | null = null;
        const startTime = Date.now();

        try {
          const timeoutPromise = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(new GroqAIError(`Groq AI request timed out after ${timeoutMs}ms`, 504, true));
            }, timeoutMs);
          });

          const result = await Promise.race([operation(controller.signal), timeoutPromise]);
          if (timer) clearTimeout(timer);
          metricsRegistry.recordAiCall(Date.now() - startTime, true);
          return result;
        } catch (err: any) {
          if (timer) clearTimeout(timer);
          const { retryable, status, isTimeout } = isRetryableError(err);
          metricsRegistry.recordAiCall(Date.now() - startTime, false, isTimeout);

          lastError = err;
          if (!retryable || attempt >= maxRetries) {
            if (err instanceof GroqConfigurationError || err instanceof GroqAIError) {
              throw err;
            }
            throw new GroqAIError(
              status === 401
                ? 'Groq API authentication failed. Please verify GROQ_API_KEY.'
                : status === 429
                ? 'Groq AI rate limit reached. Please try again shortly.'
                : err?.message || 'Groq AI request failed.',
              status,
              retryable
            );
          }

          const jitter = Math.floor(Math.random() * 100);
          const delayMs = baseDelayMs * Math.pow(2, attempt) + jitter;
          await sleep(delayMs);
        }
      }

      throw lastError;
    } finally {
      releaseConcurrencySlot();
    }
  };

  if (!options.dedupeKey) {
    return run();
  }

  const sharedPromise = run().finally(() => {
    inFlightRequests.delete(options.dedupeKey!);
  });
  inFlightRequests.set(options.dedupeKey, sharedPromise);
  return sharedPromise;
}

export interface GroqChatParams {
  messages: Array<{
    role: 'system' | 'user' | 'assistant';
    content: string | Array<any>;
  }>;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
}

/**
 * Runs a chat completion against the singleton Groq client with retries, timeout, and telemetry.
 */
export async function createGroqChatCompletion(params: GroqChatParams): Promise<string> {
  const client = getGroqClient();
  const model = params.model || (process.env.GROQ_MODEL || env.GROQ_MODEL || 'openai/gpt-oss-20b').trim();

  return executeWithRetry(
    async (signal) => {
      const completion = await client.chat.completions.create(
        {
          model,
          messages: params.messages as any,
          temperature: params.temperature ?? 0.1,
          max_tokens: params.maxTokens ?? 1024,
          ...(params.jsonMode ? { response_format: { type: 'json_object' } } : {}),
        },
        { signal }
      );

      const content = completion?.choices?.[0]?.message?.content;
      if (!content || typeof content !== 'string') {
        throw new GroqAIError('Groq AI returned an empty completion.');
      }
      return content.trim();
    },
    { timeoutMs: params.timeoutMs }
  );
}

/**
 * Transcribes citizen voice notes using Groq Whisper.
 */
export async function createGroqAudioTranscription(
  audioBuffer: Buffer,
  mimeType = 'audio/webm',
  languageHint?: string
): Promise<string> {
  const client = getGroqClient();
  const model = (
    process.env.GROQ_TRANSCRIPTION_MODEL ||
    env.GROQ_TRANSCRIPTION_MODEL ||
    process.env.GROQ_AUDIO_MODEL ||
    env.GROQ_AUDIO_MODEL ||
    'whisper-large-v3'
  ).trim();
  const ext = mimeType.includes('mp4')
    ? 'mp4'
    : mimeType.includes('wav')
    ? 'wav'
    : mimeType.includes('mpeg') || mimeType.includes('mp3')
    ? 'mp3'
    : mimeType.includes('ogg')
    ? 'ogg'
    : 'webm';

  return executeWithRetry(async (signal) => {
    const file = await toFile(audioBuffer, `voice_note.${ext}`, { type: mimeType });
    const transcription = await client.audio.transcriptions.create(
      {
        file,
        model,
        ...(languageHint && ['en', 'hi', 'gu'].includes(languageHint) ? { language: languageHint } : {}),
      },
      { signal }
    );
    return (transcription?.text || '').trim();
  });
}
