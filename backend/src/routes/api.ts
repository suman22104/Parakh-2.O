import express, { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { SYNTHETIC_TEST_CASES } from '../../../shared/syntheticDataset';
import type { ProviderHealthStatus } from '../../../shared/types';
import type { ServerConfig } from '../config/env';
import {
  createRequireFirebaseAuth,
  requireRole,
  requireVerifiedUser,
  type AuthenticatedRequest,
  type TokenVerifier,
} from '../middleware/auth';
import { createAiProvider } from '../services/aiProvider';
import { getAdminFirestoreDb, verifyFirebaseIdToken } from '../services/firebaseAdmin';
import { localEmulatorStore } from '../services/localEmulatorStore';
import { analyzeMessageHybrid } from '../services/hybridAnalysisService';
import { analyzeEvidenceImage } from '../services/imageAnalysisService';
import {
  approveReviewerRequest,
  getEvidenceSignedUrlForReviewer,
  listReviewerRequests,
  rejectReviewerRequest,
} from '../services/reviewerService';
import { synthesizeSpeech, translateSafetyContent } from '../services/speechTranslationService';
import {
  confirmVpaReputationStatus,
  isValidVpaFormat,
  lookupVpaReputation,
  reportVpaReputation,
} from '../services/vpaReputationService';
import {
  sanitizePlainText,
  validateAnalyzeImageRequest,
  validateAnalyzeRequest,
  validateTranslateRequest,
  validateTtsRequest,
} from '../utils/validators';
import { createLocalEmulatorRouter } from './emulator';

export interface ApiRouterDeps {
  tokenVerifier?: TokenVerifier;
}

export function createApiRouter(config: ServerConfig, deps: ApiRouterDeps = {}): Router {
  const router = Router();
  const aiProvider = createAiProvider(config);
  const requireAuth = createRequireFirebaseAuth(deps.tokenVerifier ?? verifyFirebaseIdToken);

  router.get('/health', (_req, res) => {
    const firestoreConfigured = fs.existsSync(
      path.resolve(process.cwd(), 'firebase/firebase-applet-config.json')
    );
    const mysqlSchemaAvailable = fs.existsSync(
      path.resolve(process.cwd(), 'backend/src/database/mysql_schema.sql')
    );

    const status: ProviderHealthStatus = {
      status: 'ok',
      activeProvider: aiProvider.isConfigured() ? aiProvider.name : 'rules_fallback',
      aiConfigured: aiProvider.isConfigured(),
      ruleEngineReady: true,
      firestoreEnabled: firestoreConfigured,
      mysqlSchemaAvailable,
      emulatorMode: config.localEmulatorMode || Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST),
      timestamp: new Date().toISOString(),
    };

    res.json(status);
  });

  router.get('/test-cases', (_req, res) => {
    res.json({
      count: SYNTHETIC_TEST_CASES.length,
      cases: SYNTHETIC_TEST_CASES,
    });
  });

  router.post('/analyze', async (req, res) => {
    const validation = validateAnalyzeRequest(req.body);
    if (!validation.valid || !validation.payload) {
      return res.status(400).json({
        code: validation.code || 'VALIDATION_ERROR',
        error: validation.error || 'Invalid request payload.',
      });
    }

    try {
      const result = await analyzeMessageHybrid(validation.payload, aiProvider);
      return res.json(result);
    } catch (error) {
      console.error('Analysis route error:', error);
      return res.status(500).json({
        code: 'ANALYSIS_ERROR',
        error: 'Unable to complete analysis right now. Please try local offline check.',
      });
    }
  });

  // Route-specific raised JSON body limit (8 MB covers base64 of a 5 MB screenshot); global limit remains 64 KB
  router.post('/analyze-image', express.json({ limit: '8mb' }), async (req, res) => {
    const validation = validateAnalyzeImageRequest(req.body);
    if (!validation.valid || !validation.payload) {
      return res.status(400).json({
        code: validation.code || 'VALIDATION_ERROR',
        error: validation.error || 'Invalid image request payload.',
      });
    }

    try {
      const outcome = await analyzeEvidenceImage(validation.payload, config, aiProvider);
      if (!outcome.ok) {
        return res.status(outcome.status).json({
          code: outcome.code,
          error: outcome.error,
        });
      }
      return res.json(outcome.result);
    } catch {
      // Never log raw OCR text or image bytes
      return res.status(500).json({
        code: 'IMAGE_ANALYSIS_ERROR',
        error: 'Unable to analyze this screenshot right now. Please retry or paste the text instead.',
      });
    }
  });

  router.post('/translate', async (req, res) => {
    const validation = validateTranslateRequest(req.body);
    if (!validation.valid || !validation.payload) {
      return res.status(400).json({
        code: validation.code || 'VALIDATION_ERROR',
        error: validation.error || 'Invalid translation payload.',
      });
    }

    try {
      const translated = await translateSafetyContent(validation.payload, config);
      return res.json(translated);
    } catch (error) {
      console.error('Translation route error:', error);
      return res.status(503).json({
        code: 'TRANSLATION_UNAVAILABLE',
        error: 'Live AI translation is temporarily unavailable.',
      });
    }
  });

  router.post('/tts', async (req, res) => {
    const validation = validateTtsRequest(req.body);
    if (!validation.valid || !validation.payload) {
      return res.status(400).json({
        code: validation.code || 'VALIDATION_ERROR',
        error: validation.error || 'Invalid speech payload.',
      });
    }

    try {
      const audio = await synthesizeSpeech(validation.payload, config);
      return res.json(audio);
    } catch (error) {
      console.error('TTS route error:', error);
      return res.status(503).json({
        code: 'TTS_UNAVAILABLE',
        error: 'Live neural speech synthesis is temporarily unavailable.',
      });
    }
  });

  // --- VPA Reputation endpoints (salted HMAC only, never logs or stores raw VPA) ---
  router.post('/vpa-reputation/lookup', async (req, res) => {
    const vpa = sanitizePlainText(req.body?.vpa, 120);
    if (!vpa || !isValidVpaFormat(vpa)) {
      return res.status(400).json({
        code: 'INVALID_VPA',
        error: 'A valid UPI VPA (for example merchant@sbi) is required.',
      });
    }
    try {
      const summary = await lookupVpaReputation(vpa, config);
      return res.json(summary);
    } catch {
      return res.status(500).json({
        code: 'REPUTATION_LOOKUP_ERROR',
        error: 'Unable to look up UPI reputation right now.',
      });
    }
  });

  router.post(
    '/vpa-reputation/report',
    requireAuth,
    requireVerifiedUser,
    async (req: AuthenticatedRequest, res) => {
      const vpa = sanitizePlainText(req.body?.vpa, 120);
      const consentReport = req.body?.consentReport === true;
      if (!consentReport) {
        return res.status(400).json({
          code: 'CONSENT_REQUIRED',
          error: 'Explicit consent is required before submitting a UPI reputation report.',
        });
      }
      if (!vpa || !isValidVpaFormat(vpa)) {
        return res.status(400).json({
          code: 'INVALID_VPA',
          error: 'A valid UPI VPA is required.',
        });
      }
      try {
        const { summary } = await reportVpaReputation({
          vpa,
          reporterUid: req.authUser!.uid,
          config,
        });
        return res.json(summary);
      } catch {
        return res.status(500).json({
          code: 'REPUTATION_REPORT_ERROR',
          error: 'Unable to record this report right now.',
        });
      }
    }
  );

  router.post(
    '/vpa-reputation/confirm',
    requireAuth,
    requireRole(['reviewer', 'admin']),
    async (req: AuthenticatedRequest, res) => {
      const vpa = sanitizePlainText(req.body?.vpa, 120);
      const status = req.body?.status;
      if (!vpa || !isValidVpaFormat(vpa)) {
        return res.status(400).json({
          code: 'INVALID_VPA',
          error: 'A valid UPI VPA is required.',
        });
      }
      if (status !== 'confirmed_scam' && status !== 'verified_genuine') {
        return res.status(400).json({
          code: 'INVALID_STATUS',
          error: 'Status must be confirmed_scam or verified_genuine.',
        });
      }
      try {
        const { summary } = await confirmVpaReputationStatus({
          vpa,
          status,
          reviewerUid: req.authUser!.uid,
          reviewerName: req.authUser!.displayName || req.authUser!.email || 'Verified Reviewer',
          config,
        });
        return res.json(summary);
      } catch {
        return res.status(500).json({
          code: 'REPUTATION_CONFIRM_ERROR',
          error: 'Unable to update UPI verification status right now.',
        });
      }
    }
  );

  // --- Admin reviewer request management ---
  router.get(
    '/admin/reviewer-requests',
    requireAuth,
    requireRole(['admin']),
    async (_req, res) => {
      try {
        const requests = await listReviewerRequests(config);
        return res.json({ requests });
      } catch {
        return res.status(500).json({
          code: 'REVIEWER_REQUESTS_ERROR',
          error: 'Unable to load reviewer requests right now.',
        });
      }
    }
  );

  router.post(
    '/admin/reviewer-requests/:uid/approve',
    requireAuth,
    requireRole(['admin']),
    async (req: AuthenticatedRequest, res) => {
      const targetUid = sanitizePlainText(req.params.uid, 128);
      if (!targetUid) {
        return res.status(400).json({ code: 'INVALID_UID', error: 'Target user UID is required.' });
      }
      try {
        const result = await approveReviewerRequest({
          targetUid,
          adminUser: req.authUser!,
          config,
        });
        if (!result.ok) {
          return res.status(400).json({ code: 'APPROVE_FAILED', error: result.error });
        }
        return res.json({ ok: true, request: result.request });
      } catch {
        return res.status(500).json({
          code: 'APPROVE_ERROR',
          error: 'Unable to approve reviewer request right now.',
        });
      }
    }
  );

  router.post(
    '/admin/reviewer-requests/:uid/reject',
    requireAuth,
    requireRole(['admin']),
    async (req: AuthenticatedRequest, res) => {
      const targetUid = sanitizePlainText(req.params.uid, 128);
      if (!targetUid) {
        return res.status(400).json({ code: 'INVALID_UID', error: 'Target user UID is required.' });
      }
      try {
        const result = await rejectReviewerRequest({
          targetUid,
          adminUser: req.authUser!,
          config,
        });
        if (!result.ok) {
          return res.status(400).json({ code: 'REJECT_FAILED', error: result.error });
        }
        return res.json({ ok: true, request: result.request });
      } catch {
        return res.status(500).json({
          code: 'REJECT_ERROR',
          error: 'Unable to reject reviewer request right now.',
        });
      }
    }
  );

  // --- Consented evidence signed URL for reviewers ---
  router.post(
    '/evidence/signed-url',
    requireAuth,
    requireRole(['reviewer', 'admin']),
    async (req: AuthenticatedRequest, res) => {
      const caseId = sanitizePlainText(req.body?.caseId, 128);
      if (!caseId) {
        return res.status(400).json({ code: 'INVALID_CASE_ID', error: 'caseId is required.' });
      }
      try {
        const outcome = await getEvidenceSignedUrlForReviewer({
          caseId,
          reviewer: req.authUser!,
          config,
        });
        if (!outcome.ok) {
          return res.status(outcome.status).json({ error: outcome.error });
        }
        return res.json({
          url: outcome.url,
          expiresInSeconds: outcome.expiresInSeconds,
        });
      } catch {
        return res.status(500).json({
          code: 'SIGNED_URL_ERROR',
          error: 'Unable to fetch evidence image right now.',
        });
      }
    }
  );

  // --- Authenticated account lifecycle audit log endpoint ---
  const CLIENT_AUDIT_EVENT_ALLOWLIST = new Set([
    'DATA_EXPORTED',
    'ACCOUNT_DELETED',
    'ACCOUNT_LINKED',
  ] as const);

  router.post('/audit-logs', requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const rawEvent = typeof req.body?.eventType === 'string' ? req.body.eventType.trim() : '';
    if (!CLIENT_AUDIT_EVENT_ALLOWLIST.has(rawEvent as 'DATA_EXPORTED' | 'ACCOUNT_DELETED' | 'ACCOUNT_LINKED')) {
      return res.status(400).json({
        code: 'INVALID_AUDIT_EVENT',
        error: 'eventType must be DATA_EXPORTED, ACCOUNT_DELETED, or ACCOUNT_LINKED.',
      });
    }

    const eventType = rawEvent as 'DATA_EXPORTED' | 'ACCOUNT_DELETED' | 'ACCOUNT_LINKED';
    const summary =
      sanitizePlainText(req.body?.summary, 280) || `Account lifecycle event: ${eventType}`;
    const actorRole =
      authUser.role === 'admin'
        ? 'admin'
        : authUser.role === 'reviewer'
          ? 'reviewer'
          : 'citizen';
    const createdAt = new Date().toISOString();

    const id = `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    try {
      if (config.localEmulatorMode) {
        localEmulatorStore.saveAuditLog(authUser.uid, {
          id,
          eventType,
          actorRole,
          summary,
          createdAt,
        });
        return res.status(201).json({
          ok: true,
          id,
          eventType,
          createdAt,
        });
      }

      const db = getAdminFirestoreDb();
      if (db) {
        await db.collection('auditLogs').doc(id).set({
          ownerId: authUser.uid,
          eventType,
          actorRole,
          assessmentSource: 'system',
          consentGranted: true,
          summary,
          createdAt,
        });
      }

      return res.status(201).json({ ok: true, id, eventType, createdAt });
    } catch {
      return res.status(500).json({
        code: 'AUDIT_LOG_ERROR',
        error: 'Unable to record audit log event right now.',
      });
    }
  });

  // Non-production local emulator API bridge
  if (config.localEmulatorMode) {
    router.use('/emulator', createLocalEmulatorRouter());
  }

  return router;
}
