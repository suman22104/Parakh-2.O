import express, { Router } from 'express';
import type {
  AuditLogRecord,
  ConsentLedgerRecord,
  ReviewCaseRecord,
  ReviewerRequestRecord,
  ScamAnalysisResult,
  UserRole,
  Verdict,
} from '../../../shared/types';
import type { AuthenticatedRequest } from '../middleware/auth';
import { requireFirebaseAuth, requireRole, requireVerifiedUser } from '../middleware/auth';
import { decodeBase64Image, validateImageBuffer } from '../services/imageAnalysisService';
import { localEmulatorStore } from '../services/localEmulatorStore';
import { sanitizePlainText } from '../utils/validators';

/**
 * Non-production-only local emulator API router.
 * Enables full real-browser testing of Auth, custom claims, Firestore, Storage, and live onSnapshot
 * even when Java (required by Firebase CLI's Firestore/Storage emulators) is absent.
 */
export function createLocalEmulatorRouter(): Router {
  const router = Router();

  // --- Auth endpoints ---
  router.post('/auth/google', (req, res) => {
    const email = sanitizePlainText(req.body?.email, 160) || 'citizen@parakh.local';
    const displayName = sanitizePlainText(req.body?.displayName, 120) || 'Parakh Citizen';
    const photoURL = sanitizePlainText(req.body?.photoURL, 400) || undefined;
    const session = localEmulatorStore.signInGoogle({ email, displayName, photoURL });
    return res.json(session);
  });

  router.post('/auth/guest', (_req, res) => {
    const session = localEmulatorStore.signInGuest();
    return res.json(session);
  });

  router.post('/auth/link-google', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const email = sanitizePlainText(req.body?.email, 160);
    if (!email || !email.includes('@')) {
      return res.status(400).json({ code: 'INVALID_EMAIL', error: 'A valid Google email is required.' });
    }
    const displayName = sanitizePlainText(req.body?.displayName, 120) || undefined;
    const photoURL = sanitizePlainText(req.body?.photoURL, 400) || undefined;
    const result = localEmulatorStore.linkGuestToGoogle(req.authUser!.uid, {
      email,
      displayName,
      photoURL,
    });
    if ('errorCode' in result) {
      return res.status(409).json({ code: result.errorCode, error: result.error });
    }
    return res.json(result);
  });

  router.post('/auth/link-email', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const email = sanitizePlainText(req.body?.email, 160);
    if (!email || !email.includes('@')) {
      return res.status(400).json({ code: 'INVALID_EMAIL', error: 'A valid email is required.' });
    }
    const displayName = sanitizePlainText(req.body?.displayName, 120) || undefined;
    const result = localEmulatorStore.linkGuestToEmail(req.authUser!.uid, {
      email,
      displayName,
    });
    if ('errorCode' in result) {
      return res.status(409).json({ code: result.errorCode, error: result.error });
    }
    return res.json(result);
  });

  router.get('/auth/me', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const latest = localEmulatorStore.getUserByUid(req.authUser!.uid);
    if (!latest) {
      return res.status(404).json({ code: 'USER_NOT_FOUND', error: 'User not found.' });
    }
    return res.json({ user: latest });
  });

  // CLI endpoint used by `npm run grant-reviewer -- <email> <reviewer|admin>` in local emulator mode
  router.post('/auth/grant-role', (req, res) => {
    const email = sanitizePlainText(req.body?.email, 160);
    const role = req.body?.role as UserRole;
    if (!email || !email.includes('@')) {
      return res.status(400).json({ code: 'INVALID_EMAIL', error: 'Valid email required.' });
    }
    if (role !== 'citizen' && role !== 'reviewer' && role !== 'admin') {
      return res.status(400).json({ code: 'INVALID_ROLE', error: 'Role must be citizen, reviewer, or admin.' });
    }
    const updated = localEmulatorStore.setRoleByEmail(email, role);
    return res.json({ ok: true, user: updated });
  });

  router.delete('/auth/account', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const summary = localEmulatorStore.deleteUserAccount(req.authUser!.uid);
    return res.json({ ok: true, ...summary });
  });

  // --- Data sync endpoints ---
  router.get('/state', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.authUser!.uid;
    return res.json({
      analyses: localEmulatorStore.listAnalyses(uid),
      consents: localEmulatorStore.listConsents(uid),
      reviewCases: localEmulatorStore.listReviewCasesForUser(uid),
      auditLogs: localEmulatorStore.listAuditLogs(uid),
      profile: localEmulatorStore.getUserProfile(uid),
      reviewerRequest: localEmulatorStore.getReviewerRequest(uid),
      evidenceCount: localEmulatorStore.listEvidenceForUser(uid).length,
    });
  });

  router.post('/analyses', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const analysis = req.body as ScamAnalysisResult;
    if (!analysis || !analysis.id) {
      return res.status(400).json({ error: 'Invalid analysis document.' });
    }
    localEmulatorStore.saveAnalysis(req.authUser!.uid, analysis);
    return res.json({ ok: true });
  });

  router.post('/consents', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const consent = req.body as ConsentLedgerRecord;
    if (!consent || !consent.id) {
      return res.status(400).json({ error: 'Invalid consent document.' });
    }
    localEmulatorStore.saveConsent(req.authUser!.uid, consent);
    return res.json({ ok: true });
  });

  router.post('/audit-logs', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const log = req.body as AuditLogRecord;
    if (!log || !log.id) {
      return res.status(400).json({ error: 'Invalid audit log document.' });
    }
    localEmulatorStore.saveAuditLog(req.authUser!.uid, log);
    return res.json({ ok: true });
  });

  router.post('/profile', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const patch = {
      displayName: sanitizePlainText(req.body?.displayName, 120) || undefined,
      preferredLanguage:
        req.body?.preferredLanguage === 'hi' || req.body?.preferredLanguage === 'bn'
          ? req.body.preferredLanguage
          : 'en',
    } as const;
    const saved = localEmulatorStore.saveUserProfile(req.authUser!.uid, patch);
    return res.json({ ok: true, profile: saved });
  });

  // --- Reviewer Requests ---
  router.post(
    '/reviewer-requests',
    requireFirebaseAuth,
    requireVerifiedUser,
    (req: AuthenticatedRequest, res) => {
      const uid = req.authUser!.uid;
      const existing = localEmulatorStore.getReviewerRequest(uid);
      if (existing) {
        return res.status(409).json({
          code: 'ALREADY_REQUESTED',
          error: 'You have already submitted a reviewer access request.',
          request: existing,
        });
      }
      const name = sanitizePlainText(req.body?.name, 120);
      const organisation = sanitizePlainText(req.body?.organisation, 160);
      const reason = sanitizePlainText(req.body?.reason, 800);
      if (!name || !organisation || !reason) {
        return res.status(400).json({
          code: 'INVALID_REQUEST',
          error: 'Please fill in your name, organisation, and reason.',
        });
      }
      const record: ReviewerRequestRecord = {
        uid,
        name,
        email: req.authUser!.email || '',
        organisation,
        reason,
        status: 'PENDING',
        createdAt: new Date().toISOString(),
      };
      const saved = localEmulatorStore.createReviewerRequest(record);
      return res.status(201).json({ ok: true, request: saved });
    }
  );

  // --- Review Cases ---
  router.post(
    '/review-cases',
    requireFirebaseAuth,
    requireVerifiedUser,
    (req: AuthenticatedRequest, res) => {
      const body = req.body as Partial<ReviewCaseRecord>;
      if (!body.id || !body.analysisId || body.consentHumanReview !== true) {
        return res.status(400).json({
          code: 'INVALID_REVIEW_CASE',
          error: 'Human review requires explicit consentHumanReview == true.',
        });
      }
      const record: ReviewCaseRecord = {
        id: sanitizePlainText(body.id, 100),
        analysisId: sanitizePlainText(body.analysisId, 100),
        userId: req.authUser!.uid,
        maskedText: sanitizePlainText(body.maskedText, 4000),
        inputType: body.inputType || 'sms',
        language: body.language || 'en',
        aiVerdict: body.aiVerdict || 'SUSPICIOUS',
        riskScore: typeof body.riskScore === 'number' ? body.riskScore : 50,
        status: 'PENDING',
        consentHumanReview: true,
        evidencePath: body.evidencePath ? sanitizePlainText(body.evidencePath, 260) : undefined,
        createdAt: new Date().toISOString(),
      };
      localEmulatorStore.saveReviewCase(record);
      return res.status(201).json({ ok: true, reviewCase: record });
    }
  );

  router.get(
    '/review-cases/queue',
    requireFirebaseAuth,
    requireRole(['reviewer', 'admin']),
    (_req, res) => {
      return res.json({ cases: localEmulatorStore.listConsentedReviewCases() });
    }
  );

  router.get('/review-cases/:caseId', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const found = localEmulatorStore.getReviewCase(String(req.params.caseId));
    if (!found) return res.status(404).json({ error: 'Not found.' });
    const caller = req.authUser!;
    const isOwner = found.userId === caller.uid;
    const isReviewer =
      !caller.isAnonymous &&
      caller.emailVerified &&
      (caller.role === 'reviewer' || caller.role === 'admin') &&
      found.consentHumanReview === true;
    if (!isOwner && !isReviewer) {
      return res.status(403).json({ error: 'Forbidden.' });
    }
    return res.json({ reviewCase: found });
  });

  router.post(
    '/review-cases/:caseId/decision',
    requireFirebaseAuth,
    requireRole(['reviewer', 'admin']),
    (req: AuthenticatedRequest, res) => {
      const caseId = String(req.params.caseId);
      const status = req.body?.status;
      if (status !== 'REVIEWED' && status !== 'ESCALATED' && status !== 'CLOSED') {
        return res.status(400).json({ error: 'Invalid review status.' });
      }
      const existing = localEmulatorStore.getReviewCase(caseId);
      if (!existing || !existing.consentHumanReview) {
        return res.status(404).json({ error: 'Consented review case not found.' });
      }
      const humanVerdict = req.body?.humanVerdict as Verdict | undefined;
      const agreesWithAi =
        typeof req.body?.agreesWithAi === 'boolean'
          ? req.body.agreesWithAi
          : humanVerdict
            ? humanVerdict === existing.aiVerdict
            : true;
      const notes = sanitizePlainText(req.body?.reviewerNotes, 1000);

      const updated = localEmulatorStore.updateReviewCase(caseId, {
        status,
        reviewerNotes: notes,
        humanVerdict: humanVerdict ?? existing.aiVerdict,
        agreesWithAi,
        reviewedByName: req.authUser!.displayName || req.authUser!.email || 'Verified Reviewer',
        reviewedByPhoto: req.authUser!.photoURL || undefined,
        reviewedAt: new Date().toISOString(),
      });

      const auditId = `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      localEmulatorStore.saveAuditLog(req.authUser!.uid, {
        id: auditId,
        eventType: 'REVIEW_DECISION',
        actorRole: req.authUser!.role === 'admin' ? 'admin' : 'reviewer',
        relatedAnalysisId: existing.analysisId,
        summary: `Marked case ${caseId} as ${status} (${agreesWithAi ? 'confirmed AI' : `overrode to ${humanVerdict}`})`,
        createdAt: new Date().toISOString(),
      });

      return res.json({ ok: true, reviewCase: updated });
    }
  );

  // --- Evidence Storage upload (route-specific 8mb limit) ---
  router.post(
    '/evidence',
    express.json({ limit: '8mb' }),
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res) => {
      const caseId = sanitizePlainText(req.body?.caseId, 100);
      const imageBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64 : '';
      if (!caseId || !imageBase64) {
        return res.status(400).json({ error: 'caseId and imageBase64 are required.' });
      }
      const decoded = decodeBase64Image(imageBase64);
      if (!decoded) {
        return res.status(400).json({ error: 'Invalid base64 image.' });
      }
      const validated = validateImageBuffer(decoded.buffer, req.body?.mimeType || decoded.dataUrlMime);
      if (!validated.valid || !validated.detectedMime) {
        return res.status(400).json({ code: validated.code, error: validated.error });
      }
      const ext = validated.detectedMime === 'image/png' ? 'png' : validated.detectedMime === 'image/jpeg' ? 'jpg' : 'webp';
      const storagePath = `evidence/${req.authUser!.uid}/${caseId}.${ext}`;
      localEmulatorStore.putEvidence({
        path: storagePath,
        ownerUid: req.authUser!.uid,
        caseId,
        mimeType: validated.detectedMime,
        dataBase64: decoded.buffer.toString('base64'),
        sizeBytes: decoded.buffer.length,
        createdAt: new Date().toISOString(),
      });
      return res.status(201).json({ ok: true, evidencePath: storagePath });
    }
  );

  // --- Server-Sent Events stream for real-time onSnapshot updates ---
  router.get('/stream', (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const caller = token ? localEmulatorStore.verifyToken(token) : null;
    if (!caller) {
      return res.status(401).json({ error: 'Valid token query parameter required for stream.' });
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ uid: caller.uid })}\n\n`);

    const unsubscribe = localEmulatorStore.subscribe((eventName, payload) => {
      if (eventName === 'review_case_updated') {
        const rc = payload as ReviewCaseRecord;
        const canSee =
          rc.userId === caller.uid ||
          (rc.consentHumanReview === true && (caller.role === 'reviewer' || caller.role === 'admin'));
        if (!canSee) return;
      }
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    });

    req.on('close', () => {
      unsubscribe();
    });
  });

  return router;
}
