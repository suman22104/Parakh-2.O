import type { ReviewerRequestRecord } from '../../../shared/types';
import type { ServerConfig } from '../config/env';
import {
  getAdminFirestoreDb,
  getAdminStorageBucket,
  setUserRoleClaimByUid,
  type VerifiedAuthUser,
} from './firebaseAdmin';
import { localEmulatorStore } from './localEmulatorStore';

export async function listReviewerRequests(
  config: ServerConfig
): Promise<ReviewerRequestRecord[]> {
  if (config.localEmulatorMode) {
    return localEmulatorStore.listReviewerRequests();
  }

  const db = getAdminFirestoreDb();
  if (!db) return [];

  const snap = await db.collection('reviewerRequests').orderBy('createdAt', 'desc').limit(100).get();
  return snap.docs.map((d: { data: () => unknown }) => d.data() as ReviewerRequestRecord);
}

export async function approveReviewerRequest(params: {
  targetUid: string;
  adminUser: VerifiedAuthUser;
  config: ServerConfig;
}): Promise<{ ok: boolean; request?: ReviewerRequestRecord; error?: string }> {
  const { targetUid, adminUser, config } = params;

  const claimUpdated = await setUserRoleClaimByUid(targetUid, 'reviewer');
  if (!claimUpdated) {
    return {
      ok: false,
      error: 'Unable to set Firebase custom claim for this user.',
    };
  }

  const decidedAt = new Date().toISOString();
  const auditId = `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  if (config.localEmulatorMode) {
    const updated = localEmulatorStore.updateReviewerRequestStatus(
      targetUid,
      'APPROVED',
      adminUser.uid,
      adminUser.displayName || adminUser.email || 'Admin'
    );
    localEmulatorStore.saveAuditLog(adminUser.uid, {
      id: auditId,
      eventType: 'REVIEWER_GRANTED',
      actorRole: 'admin',
      summary: `Approved reviewer access for user ${targetUid}`,
      createdAt: decidedAt,
    });
    return { ok: true, request: updated ?? undefined };
  }

  const db = getAdminFirestoreDb();
  if (db) {
    const ref = db.collection('reviewerRequests').doc(targetUid);
    const snap = await ref.get();
    if (!snap.exists) {
      return { ok: false, error: 'Reviewer request not found.' };
    }
    await ref.update({
      status: 'APPROVED',
      decidedAt,
      decidedByUid: adminUser.uid,
      decidedByName: adminUser.displayName || adminUser.email || 'Admin',
    });
    await db.collection('auditLogs').doc(auditId).set({
      id: auditId,
      userId: adminUser.uid,
      eventType: 'REVIEWER_GRANTED',
      actorRole: 'admin',
      summary: `Approved reviewer access for user ${targetUid}`,
      createdAt: decidedAt,
    });
    const updatedSnap = await ref.get();
    return { ok: true, request: updatedSnap.data() as ReviewerRequestRecord };
  }

  return { ok: true };
}

export async function rejectReviewerRequest(params: {
  targetUid: string;
  adminUser: VerifiedAuthUser;
  config: ServerConfig;
}): Promise<{ ok: boolean; request?: ReviewerRequestRecord; error?: string }> {
  const { targetUid, adminUser, config } = params;
  const decidedAt = new Date().toISOString();

  if (config.localEmulatorMode) {
    const updated = localEmulatorStore.updateReviewerRequestStatus(
      targetUid,
      'REJECTED',
      adminUser.uid,
      adminUser.displayName || adminUser.email || 'Admin'
    );
    if (!updated) return { ok: false, error: 'Reviewer request not found.' };
    return { ok: true, request: updated };
  }

  const db = getAdminFirestoreDb();
  if (!db) return { ok: false, error: 'Firestore Admin SDK unavailable.' };

  const ref = db.collection('reviewerRequests').doc(targetUid);
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, error: 'Reviewer request not found.' };

  await ref.update({
    status: 'REJECTED',
    decidedAt,
    decidedByUid: adminUser.uid,
    decidedByName: adminUser.displayName || adminUser.email || 'Admin',
  });
  const updatedSnap = await ref.get();
  return { ok: true, request: updatedSnap.data() as ReviewerRequestRecord };
}

export async function getEvidenceSignedUrlForReviewer(params: {
  caseId: string;
  reviewer: VerifiedAuthUser;
  config: ServerConfig;
}): Promise<{ ok: true; url: string; expiresInSeconds: number } | { ok: false; status: number; error: string }> {
  const { caseId, reviewer, config } = params;
  const auditId = `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const now = new Date().toISOString();

  if (config.localEmulatorMode) {
    const reviewCase = localEmulatorStore.getReviewCase(caseId);
    if (!reviewCase) {
      return { ok: false, status: 404, error: 'Review case not found.' };
    }
    if (!reviewCase.consentHumanReview || !reviewCase.evidencePath) {
      return {
        ok: false,
        status: 403,
        error: 'Evidence image is not available or citizen did not consent to share it.',
      };
    }
    const obj = localEmulatorStore.getEvidence(reviewCase.evidencePath);
    if (!obj) {
      return { ok: false, status: 404, error: 'Evidence file not found.' };
    }
    localEmulatorStore.saveAuditLog(reviewer.uid, {
      id: auditId,
      eventType: 'EVIDENCE_REVIEWED',
      actorRole: reviewer.role === 'admin' ? 'admin' : 'reviewer',
      relatedAnalysisId: reviewCase.analysisId,
      summary: `Opened evidence image for review case ${caseId}`,
      createdAt: now,
    });
    return {
      ok: true,
      url: `data:${obj.mimeType};base64,${obj.dataBase64}`,
      expiresInSeconds: 300,
    };
  }

  const db = getAdminFirestoreDb();
  const bucket = getAdminStorageBucket();
  if (!db || !bucket) {
    return {
      ok: false,
      status: 503,
      error: 'Firebase Admin Storage/Firestore is not configured on this server.',
    };
  }

  const snap = await db.collection('reviewCases').doc(caseId).get();
  if (!snap.exists) {
    return { ok: false, status: 404, error: 'Review case not found.' };
  }

  const data = snap.data() as {
    consentHumanReview?: boolean;
    evidencePath?: string;
    analysisId?: string;
  };
  if (data.consentHumanReview !== true || !data.evidencePath) {
    return {
      ok: false,
      status: 403,
      error: 'Citizen did not consent to share evidence for this case.',
    };
  }

  const file = bucket.file(data.evidencePath);
  const [signedUrl] = await file.getSignedUrl({
    action: 'read',
    expires: Date.now() + 5 * 60 * 1000,
  });

  await db.collection('auditLogs').doc(auditId).set({
    id: auditId,
    userId: reviewer.uid,
    eventType: 'EVIDENCE_REVIEWED',
    actorRole: reviewer.role === 'admin' ? 'admin' : 'reviewer',
    relatedAnalysisId: data.analysisId,
    summary: `Opened evidence image for review case ${caseId}`,
    createdAt: now,
  });

  return { ok: true, url: signedUrl, expiresInSeconds: 300 };
}
