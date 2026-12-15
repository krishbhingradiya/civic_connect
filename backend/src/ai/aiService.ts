import crypto from 'crypto';
import { env } from '../config/env';
import { metricsRegistry } from '../middleware/observability';
import { detectLanguage, fallbackTranslate } from './fallbackTranslator';
import { isGeminiConfigured } from './geminiClient';
import { GroqAIError, isGroqConfigured } from './groqClient';
import { AIProviderOrchestrator, aiOrchestrator } from './providerOrchestrator';
import {
  AIAnalysisInput,
  AIAnalysisResult,
  ResolutionVerificationInput,
  ResolutionVerificationResult,
} from './types';

interface TimedCacheEntry<T> {
  value: T;
  expiresAt: number;
}

export class AIService {
  private orchestrator: AIProviderOrchestrator;
  private translationCache = new Map<string, TimedCacheEntry<string>>();
  private analysisCache = new Map<string, TimedCacheEntry<AIAnalysisResult>>();
  private translationInFlight = new Map<string, Promise<string>>();
  private analysisInFlight = new Map<string, Promise<AIAnalysisResult>>();

  constructor(orchestrator: AIProviderOrchestrator = aiOrchestrator) {
    this.orchestrator = orchestrator;
  }

  clearCaches(): void {
    this.translationCache.clear();
    this.analysisCache.clear();
    this.translationInFlight.clear();
    this.analysisInFlight.clear();
  }

  private hashKey(raw: string): string {
    return crypto.createHash('sha256').update(raw).digest('hex');
  }

  private getCached<T>(cache: Map<string, TimedCacheEntry<T>>, key: string): T | null {
    const entry = cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      cache.delete(key);
      return null;
    }
    return entry.value;
  }

  private setCached<T>(
    cache: Map<string, TimedCacheEntry<T>>,
    key: string,
    value: T,
    ttlMs: number,
    maxEntries: number
  ): void {
    if (ttlMs <= 0) return;
    if (cache.size >= maxEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey) cache.delete(oldestKey);
    }
    cache.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  async analyzeIssue(input: AIAnalysisInput): Promise<AIAnalysisResult> {
    const fullText = [input.description, input.voiceTranscript].filter(Boolean).join('. ');
    const hasImages = Array.isArray(input.photos) && input.photos.length > 0;
    const analysisTtlMs = Math.min(env.AI_CACHE_TTL_MS || 900_000, 300_000);
    const hasProviderConfigured = isGeminiConfigured() || isGroqConfigured();

    if (hasProviderConfigured && !hasImages) {
      const cacheKey = this.hashKey(
        JSON.stringify({
          t: input.title || '',
          d: fullText,
          c: input.category || '',
          sc: input.subcategory || '',
          oc: input.otherCategoryText || '',
          ps: input.problemSince || '',
          pi: input.problemImpact || [],
          lat: input.latitude ?? null,
          lng: input.longitude ?? null,
          addr: input.address || '',
        })
      );

      const cached = this.getCached(this.analysisCache, cacheKey);
      if (cached) {
        metricsRegistry.recordAiCacheHit();
        return { ...cached };
      }

      if (this.analysisInFlight.has(cacheKey)) {
        metricsRegistry.recordAiDeduplicated();
        return await this.analysisInFlight.get(cacheKey)!;
      }

      const promise = (async () => {
        const result = await this.orchestrator.validateComplaint(
          { ...input, description: fullText },
          { throwOnUnavailable: false }
        );
        if (result.overallDecision !== 'AI_UNAVAILABLE') {
          this.setCached(this.analysisCache, cacheKey, result, analysisTtlMs, 200);
        }
        return result;
      })().finally(() => {
        this.analysisInFlight.delete(cacheKey);
      });

      this.analysisInFlight.set(cacheKey, promise);
      return await promise;
    }

    return await this.orchestrator.validateComplaint(
      { ...input, description: fullText },
      { throwOnUnavailable: false }
    );
  }

  /**
   * Fail-closed strict multimodal consistency validation across photo, authenticity, description,
   * title, category, GIS location/ward, severity, and voice transcript.
   * Uses Gemini primary -> Groq independent failover. Never silently approves when both fail.
   */
  async validateSubmissionThreeWay(input: AIAnalysisInput): Promise<AIAnalysisResult> {
    if (!Array.isArray(input.photos) || input.photos.length === 0) {
      throw new GroqAIError('Photographic evidence is required for multimodal validation.', 400, false);
    }

    const fullText = [input.description, input.voiceTranscript].filter(Boolean).join('. ');
    return await this.orchestrator.validateComplaint(
      {
        ...input,
        description: fullText,
        strictThreeWay: true,
      },
      { throwOnUnavailable: true }
    );
  }

  async verifyResolution(
    input: ResolutionVerificationInput
  ): Promise<ResolutionVerificationResult> {
    return await this.orchestrator.verifyResolution(input);
  }

  async transcribeAudio(
    audioBuffer: Buffer,
    mimeType = 'audio/webm',
    targetLanguage = 'en'
  ): Promise<{
    originalTranscript: string;
    transcript: string;
    translatedText?: string;
    detectedLanguage?: string;
    provider: 'gemini' | 'groq' | 'none';
    model: string;
    fallbackUsed: boolean;
  }> {
    return await this.orchestrator.transcribeAudio(audioBuffer, mimeType, targetLanguage);
  }

  async translateText(
    text: string,
    targetLanguage: 'en' | 'hi' | 'gu'
  ): Promise<string> {
    const trimmed = text?.trim();
    if (!trimmed) return text;

    const sourceLang = detectLanguage(trimmed);
    if (sourceLang === targetLanguage) {
      return trimmed;
    }

    const cacheKey = this.hashKey(`${targetLanguage}:${trimmed}`);
    const cached = this.getCached(this.translationCache, cacheKey);
    if (cached) {
      metricsRegistry.recordAiCacheHit();
      return cached;
    }

    if (this.translationInFlight.has(cacheKey)) {
      metricsRegistry.recordAiDeduplicated();
      return await this.translationInFlight.get(cacheKey)!;
    }

    const promise = (async () => {
      const result = await this.orchestrator.translateText(trimmed, targetLanguage);
      if (result && result !== trimmed) {
        this.setCached(this.translationCache, cacheKey, result, env.AI_CACHE_TTL_MS || 900_000, 500);
        return result;
      }
      return await fallbackTranslate(trimmed, targetLanguage);
    })().finally(() => {
      this.translationInFlight.delete(cacheKey);
    });

    this.translationInFlight.set(cacheKey, promise);
    return await promise;
  }
}

export const aiService = new AIService();
export async function analyzeIssue(input: AIAnalysisInput): Promise<AIAnalysisResult> {
  return aiService.analyzeIssue(input);
}
export async function verifyResolution(
  input: ResolutionVerificationInput
): Promise<ResolutionVerificationResult> {
  return aiService.verifyResolution(input);
}
export async function transcribeAudio(
  audioBuffer: Buffer,
  mimeType = 'audio/webm',
  targetLanguage = 'en'
) {
  return aiService.transcribeAudio(audioBuffer, mimeType, targetLanguage);
}
export async function translateText(
  text: string,
  targetLanguage: 'en' | 'hi' | 'gu'
): Promise<string> {
  return aiService.translateText(text, targetLanguage);
}
export * from './types';
export * from './providerOrchestrator';
