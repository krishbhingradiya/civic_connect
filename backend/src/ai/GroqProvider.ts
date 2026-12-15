import { analyzeRawWithGroq, classifyComplaintWithGroq } from './complaintClassification';
import { verifyResolutionWithGroq } from './complaintPriority';
import { summarizeComplaintWithGroq, translateTextWithGroq } from './complaintSummary';
import { createGroqAudioTranscription, isGroqConfigured } from './groqClient';
import { detectLanguage } from './fallbackTranslator';
import { env } from '../config/env';
import {
  AIAnalysisInput,
  AIAnalysisResult,
  RawMultimodalAnalysis,
  ResolutionVerificationInput,
  ResolutionVerificationResult,
} from './types';

export class GroqProvider {
  constructor() {
    if (!isGroqConfigured()) {
      throw new Error('GROQ_API_KEY is not configured in environment variables');
    }
  }

  async analyzeRaw(input: AIAnalysisInput): Promise<{
    raw: RawMultimodalAnalysis;
    model: string;
    retryCount: number;
  }> {
    const { raw, model } = await analyzeRawWithGroq(input);
    return { raw, model, retryCount: 0 };
  }

  async analyze(input: AIAnalysisInput): Promise<AIAnalysisResult> {
    return classifyComplaintWithGroq(input);
  }

  async summarize(description: string, category?: string): Promise<string> {
    return summarizeComplaintWithGroq(description, category);
  }

  async verifyResolution(input: ResolutionVerificationInput): Promise<ResolutionVerificationResult> {
    return verifyResolutionWithGroq(input);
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
    model: string;
  }> {
    const model = (
      process.env.GROQ_TRANSCRIPTION_MODEL ||
      env.GROQ_TRANSCRIPTION_MODEL ||
      process.env.GROQ_AUDIO_MODEL ||
      env.GROQ_AUDIO_MODEL ||
      'whisper-large-v3'
    ).trim();

    const rawTranscript = await createGroqAudioTranscription(audioBuffer, mimeType);
    if (!rawTranscript) {
      return { originalTranscript: '', transcript: '', model };
    }

    const detectedLanguage = detectLanguage(rawTranscript);
    const target = (['en', 'hi', 'gu'].includes(targetLanguage) ? targetLanguage : 'en') as 'en' | 'hi' | 'gu';

    let translatedText = rawTranscript;
    if (detectedLanguage !== target) {
      try {
        translatedText = await translateTextWithGroq(rawTranscript, target);
      } catch {
        translatedText = rawTranscript;
      }
    }

    // Preserve citizen's original spoken transcript without silently overwriting its meaning
    return {
      originalTranscript: rawTranscript,
      transcript: rawTranscript,
      translatedText,
      detectedLanguage,
      model,
    };
  }

  async translateText(text: string, targetLanguage: 'en' | 'hi' | 'gu'): Promise<string> {
    return translateTextWithGroq(text, targetLanguage);
  }
}
