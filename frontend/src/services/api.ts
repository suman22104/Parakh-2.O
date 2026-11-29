import { runRuleBasedAnalysis } from '../../../shared/ruleEngine';
import type {
  AnalyzeRequestPayload,
  ConsentOptions,
  LanguageCode,
  ProviderHealthStatus,
  ReviewerRequestRecord,
  ScamAnalysisResult,
  VpaReputationSummary,
} from '../../../shared/types';

export interface LocalizedResultFields {
  language: LanguageCode;
  explanation: string;
  warningSigns: string[];
  recommendedActions: string[];
  advisoryDisclaimer: string;
  translationSource: 'original' | 'gemini_translate' | 'local_rules';
}

export interface TtsAudioResponse {
  audioBase64: string;
  mimeType: string;
  language: LanguageCode;
  source: 'gemini_tts';
}

const translationCache = new Map<string, LocalizedResultFields>();
const ttsAudioCache = new Map<string, TtsAudioResponse>();

function authHeaders(token?: string | null): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

export async function analyzeMessageRequest(
  payload: AnalyzeRequestPayload,
  isOnline: boolean
): Promise<ScamAnalysisResult> {
  if (!isOnline) {
    return runRuleBasedAnalysis({
      message: payload.message,
      inputType: payload.inputType,
      language: payload.language,
      consent: payload.consent,
      assessmentSource: 'offline_rules',
      fallbackReason: 'Device is offline; analyzed locally on your device using safety rules.',
    });
  }

  try {
    const res = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
      if (res.status === 400 || res.status === 429) {
        throw new Error(errData.error || 'Please check your input and try again.');
      }
      throw new Error('Server analysis temporarily unavailable.');
    }

    return (await res.json()) as ScamAnalysisResult;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Please') || error.message.includes('Too many'))
    ) {
      throw error;
    }

    return runRuleBasedAnalysis({
      message: payload.message,
      inputType: payload.inputType,
      language: payload.language,
      consent: payload.consent,
      assessmentSource: 'offline_rules',
      fallbackReason:
        'Could not reach server; safely analyzed locally on your device using deterministic rules.',
    });
  }
}

export async function analyzeImageRequest(params: {
  imageBase64: string;
  mimeType: string;
  fileName: string;
  language: LanguageCode;
  consent: ConsentOptions;
  clientOcrText?: string;
  isOnline: boolean;
}): Promise<{ ok: true; result: ScamAnalysisResult } | { ok: false; code: string; error: string }> {
  if (!params.isOnline) {
    if (params.clientOcrText && params.clientOcrText.trim()) {
      const localResult = runRuleBasedAnalysis({
        message: params.clientOcrText.trim(),
        inputType: 'image',
        language: params.language,
        consent: params.consent,
        assessmentSource: 'rule_based_fallback',
        fallbackReason: 'Device is offline; analyzed using local Tesseract OCR and safety rules.',
      });
      return {
        ok: true,
        result: { ...localResult, ocrEngine: 'tesseract_fallback' },
      };
    }
    return {
      ok: false,
      code: 'OFFLINE_OCR_NEEDED',
      error: 'Device is offline; trying local browser OCR fallback.',
    };
  }

  try {
    const res = await fetch('/api/analyze-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: params.imageBase64,
        mimeType: params.mimeType,
        fileName: params.fileName,
        language: params.language,
        consent: params.consent,
        clientOcrText: params.clientOcrText,
      }),
    });

    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
      return {
        ok: false,
        code: errData.code || `HTTP_${res.status}`,
        error: errData.error || 'Could not analyze this screenshot right now.',
      };
    }

    const result = (await res.json()) as ScamAnalysisResult;
    return { ok: true, result };
  } catch {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: 'Could not reach the server to read this screenshot.',
    };
  }
}

export async function lookupVpaReputation(
  vpa: string,
  isOnline: boolean
): Promise<VpaReputationSummary | null> {
  if (!isOnline || !vpa.includes('@')) return null;
  try {
    const res = await fetch('/api/vpa-reputation/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vpa }),
    });
    if (!res.ok) return null;
    return (await res.json()) as VpaReputationSummary;
  } catch {
    return null;
  }
}

export async function reportVpaReputationRequest(
  vpa: string,
  token: string
): Promise<VpaReputationSummary> {
  const res = await fetch('/api/vpa-reputation/report', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ vpa, consentReport: true }),
  });
  const data = (await res.json().catch(() => ({}))) as VpaReputationSummary & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to submit UPI reputation report.');
  }
  return data;
}

export async function confirmVpaReputationRequest(
  vpa: string,
  status: 'confirmed_scam' | 'verified_genuine',
  token: string
): Promise<VpaReputationSummary> {
  const res = await fetch('/api/vpa-reputation/confirm', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ vpa, status }),
  });
  const data = (await res.json().catch(() => ({}))) as VpaReputationSummary & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to confirm UPI reputation status.');
  }
  return data;
}

export async function fetchAdminReviewerRequests(token: string): Promise<ReviewerRequestRecord[]> {
  const res = await fetch('/api/admin/reviewer-requests', {
    method: 'GET',
    headers: authHeaders(token),
  });
  const data = (await res.json().catch(() => ({}))) as {
    requests?: ReviewerRequestRecord[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load reviewer requests.');
  }
  return data.requests ?? [];
}

export async function approveReviewerRequestApi(
  uid: string,
  token: string
): Promise<ReviewerRequestRecord | undefined> {
  const res = await fetch(`/api/admin/reviewer-requests/${encodeURIComponent(uid)}/approve`, {
    method: 'POST',
    headers: authHeaders(token),
  });
  const data = (await res.json().catch(() => ({}))) as {
    request?: ReviewerRequestRecord;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to approve reviewer request.');
  }
  return data.request;
}

export async function rejectReviewerRequestApi(
  uid: string,
  token: string
): Promise<ReviewerRequestRecord | undefined> {
  const res = await fetch(`/api/admin/reviewer-requests/${encodeURIComponent(uid)}/reject`, {
    method: 'POST',
    headers: authHeaders(token),
  });
  const data = (await res.json().catch(() => ({}))) as {
    request?: ReviewerRequestRecord;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to reject reviewer request.');
  }
  return data.request;
}

export async function fetchEvidenceSignedUrl(
  caseId: string,
  token: string
): Promise<{ url: string; expiresInSeconds: number }> {
  const res = await fetch('/api/evidence/signed-url', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ caseId }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    url?: string;
    expiresInSeconds?: number;
    error?: string;
  };
  if (!res.ok || !data.url) {
    throw new Error(data.error || 'Unable to fetch consented evidence image.');
  }
  return { url: data.url, expiresInSeconds: data.expiresInSeconds ?? 300 };
}

export async function recordAccountAuditLog(
  eventType: 'DATA_EXPORTED' | 'ACCOUNT_DELETED' | 'ACCOUNT_LINKED',
  summary: string,
  token: string
): Promise<boolean> {
  try {
    const res = await fetch('/api/audit-logs', {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ eventType, summary }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function translateResultContent(
  result: ScamAnalysisResult,
  targetLanguage: LanguageCode,
  isOnline: boolean
): Promise<LocalizedResultFields> {
  if (result.language === targetLanguage) {
    return {
      language: result.language,
      explanation: result.explanation,
      warningSigns: result.warningSigns,
      recommendedActions: result.recommendedActions,
      advisoryDisclaimer: result.advisoryDisclaimer,
      translationSource: 'original',
    };
  }

  const cacheKey = `${result.id}:${targetLanguage}`;
  const cached = translationCache.get(cacheKey);
  if (cached) return cached;

  const shouldCallAiTranslate =
    isOnline &&
    result.assessmentSource === 'hybrid_ai' &&
    result.consentSnapshot.allowExternalAi;

  if (shouldCallAiTranslate) {
    try {
      const res = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetLanguage,
          explanation: result.explanation,
          warningSigns: result.warningSigns,
          recommendedActions: result.recommendedActions,
          advisoryDisclaimer: result.advisoryDisclaimer,
        }),
      });

      if (res.ok) {
        const data = (await res.json()) as {
          explanation: string;
          warningSigns: string[];
          recommendedActions: string[];
          advisoryDisclaimer: string;
        };
        const translated: LocalizedResultFields = {
          language: targetLanguage,
          explanation: data.explanation,
          warningSigns: data.warningSigns.length > 0 ? data.warningSigns : result.warningSigns,
          recommendedActions:
            data.recommendedActions.length > 0
              ? data.recommendedActions
              : result.recommendedActions,
          advisoryDisclaimer: data.advisoryDisclaimer || result.advisoryDisclaimer,
          translationSource: 'gemini_translate',
        };
        translationCache.set(cacheKey, translated);
        return translated;
      }
    } catch {
      // Fall through to deterministic local re-localization
    }
  }

  const localRecomputed = runRuleBasedAnalysis({
    message: result.maskedText,
    inputType: result.inputType,
    language: targetLanguage,
    consent: result.consentSnapshot,
    assessmentSource: result.assessmentSource,
  });

  const fallback: LocalizedResultFields = {
    language: targetLanguage,
    explanation: localRecomputed.explanation,
    warningSigns:
      localRecomputed.warningSigns.length > 0 ? localRecomputed.warningSigns : result.warningSigns,
    recommendedActions: localRecomputed.recommendedActions,
    advisoryDisclaimer: localRecomputed.advisoryDisclaimer,
    translationSource: 'local_rules',
  };
  translationCache.set(cacheKey, fallback);
  return fallback;
}

export async function synthesizeSpeechRequest(
  text: string,
  language: LanguageCode,
  isOnline: boolean,
  signal?: AbortSignal
): Promise<TtsAudioResponse | null> {
  const cleanText = text.trim().slice(0, 1800);
  if (!isOnline || !cleanText) return null;

  const cacheKey = `${language}:${cleanText}`;
  const cached = ttsAudioCache.get(cacheKey);
  if (cached) return cached;

  try {
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: cleanText, language }),
      signal,
    });
    if (!res.ok) return null;

    const data = (await res.json()) as TtsAudioResponse;
    if (!data.audioBase64) return null;
    if (ttsAudioCache.size > 24) {
      const oldestKey = ttsAudioCache.keys().next().value;
      if (oldestKey) ttsAudioCache.delete(oldestKey);
    }
    ttsAudioCache.set(cacheKey, data);
    return data;
  } catch {
    return null;
  }
}

export async function fetchHealthStatus(): Promise<ProviderHealthStatus | null> {
  try {
    const res = await fetch('/api/health');
    if (!res.ok) return null;
    return (await res.json()) as ProviderHealthStatus;
  } catch {
    return null;
  }
}
