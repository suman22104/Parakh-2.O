import crypto from 'node:crypto';
import type {
  AuditLogRecord,
  ConsentLedgerRecord,
  ReviewCaseRecord,
  ReviewerRequestRecord,
  ScamAnalysisResult,
  UserRole,
  VpaReputationSummary,
} from '../../../shared/types';

function makeInitialsAvatar(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const initials =
    words.length >= 2
      ? `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase()
      : (words[0] || 'U').slice(0, 2).toUpperCase();
  const safeInitials = initials.replace(/[^A-Z0-9]/g, '') || 'U';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" rx="48" fill="#1E4D3B"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#FAF7F0" font-family="system-ui,sans-serif" font-size="36" font-weight="700">${safeInitials}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export interface EmulatorUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
  isAnonymous: boolean;
  role: UserRole;
  createdAt: string;
}

export interface EmulatorEvidenceObject {
  path: string;
  ownerUid: string;
  caseId: string;
  mimeType: string;
  dataBase64: string;
  sizeBytes: number;
  createdAt: string;
}

export interface EmulatorUserProfile {
  uid: string;
  displayName?: string | null;
  email?: string | null;
  photoURL?: string | null;
  preferredLanguage?: 'en' | 'hi' | 'bn';
  updatedAt: string;
}

export interface StoredVpaReputation {
  hash: string;
  reportCount: number;
  reporterUids: string[];
  status: VpaReputationSummary['status'];
  reviewedByName?: string;
  reviewedByUid?: string;
  updatedAt: string;
}

type SseListener = (eventName: string, payload: unknown) => void;

/**
 * Non-production stateful local emulator store for Parakh when Java / Firebase Emulator Suite
 * is unavailable in the local shell. Supports Auth (Google, Guest/Anonymous, Email link,
 * Guest-to-Google link keeping uid, custom claims), Firestore collections, Storage evidence,
 * and live Server-Sent Events for onSnapshot-equivalent real-time updates.
 */
class LocalEmulatorStore {
  private usersByUid = new Map<string, EmulatorUser>();
  private tokens = new Map<string, string>(); // token -> uid
  private analyses = new Map<string, ScamAnalysisResult & { userId: string }>();
  private consents = new Map<string, ConsentLedgerRecord & { userId: string }>();
  private reviewCases = new Map<string, ReviewCaseRecord>();
  private auditLogs = new Map<string, AuditLogRecord & { userId: string }>();
  private reviewerRequests = new Map<string, ReviewerRequestRecord>();
  private userProfiles = new Map<string, EmulatorUserProfile>();
  private vpaReputations = new Map<string, StoredVpaReputation>();
  private evidenceFiles = new Map<string, EmulatorEvidenceObject>();
  private listeners = new Set<SseListener>();

  subscribe(listener: SseListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(eventName: string, payload: unknown) {
    for (const listener of this.listeners) {
      try {
        listener(eventName, payload);
      } catch {
        // Ignore broken listener
      }
    }
  }

  private issueToken(uid: string): string {
    const token = `emu_${crypto.randomBytes(24).toString('hex')}`;
    this.tokens.set(token, uid);
    return token;
  }

  signInGoogle(params: { email: string; displayName?: string; photoURL?: string }): {
    user: EmulatorUser;
    token: string;
  } {
    const email = params.email.trim().toLowerCase();
    let existing = Array.from(this.usersByUid.values()).find(
      (u) => u.email?.toLowerCase() === email
    );

    if (!existing) {
      const uid = `emu_u_${crypto.createHash('sha1').update(email).digest('hex').slice(0, 12)}`;
      const label = params.displayName?.trim() || email.split('@')[0];
      existing = {
        uid,
        email,
        displayName: label,
        photoURL: params.photoURL || makeInitialsAvatar(label),
        emailVerified: true,
        isAnonymous: false,
        role: 'citizen',
        createdAt: new Date().toISOString(),
      };
      this.usersByUid.set(uid, existing);
    } else {
      if (params.displayName) existing.displayName = params.displayName.trim();
      if (params.photoURL) existing.photoURL = params.photoURL;
      existing.emailVerified = true;
      existing.isAnonymous = false;
    }

    return { user: { ...existing }, token: this.issueToken(existing.uid) };
  }

  signInGuest(): { user: EmulatorUser; token: string } {
    const uid = `emu_guest_${crypto.randomBytes(6).toString('hex')}`;
    const user: EmulatorUser = {
      uid,
      email: null,
      displayName: 'Guest Citizen',
      photoURL: null,
      emailVerified: false,
      isAnonymous: true,
      role: 'citizen',
      createdAt: new Date().toISOString(),
    };
    this.usersByUid.set(uid, user);
    return { user: { ...user }, token: this.issueToken(uid) };
  }

  linkGuestToGoogle(
    uid: string,
    params: { email: string; displayName?: string; photoURL?: string }
  ): { user: EmulatorUser; token: string } | { errorCode: string; error: string } {
    const current = this.usersByUid.get(uid);
    if (!current) {
      return { errorCode: 'auth/user-not-found', error: 'Current session user not found.' };
    }
    const email = params.email.trim().toLowerCase();
    const conflict = Array.from(this.usersByUid.values()).find(
      (u) => u.uid !== uid && u.email?.toLowerCase() === email
    );
    if (conflict) {
      return {
        errorCode: 'auth/credential-already-in-use',
        error:
          'This Google account is already linked to another Parakh profile. Sign out of guest mode and sign in with Google directly.',
      };
    }

    current.email = email;
    current.displayName = params.displayName?.trim() || email.split('@')[0];
    current.photoURL = params.photoURL || makeInitialsAvatar(current.displayName);
    current.emailVerified = true;
    current.isAnonymous = false;
    this.usersByUid.set(uid, current);

    return { user: { ...current }, token: this.issueToken(uid) };
  }

  linkGuestToEmail(
    uid: string,
    params: { email: string; displayName?: string }
  ): { user: EmulatorUser; token: string } | { errorCode: string; error: string } {
    const current = this.usersByUid.get(uid);
    if (!current) {
      return { errorCode: 'auth/user-not-found', error: 'Current session user not found.' };
    }
    const email = params.email.trim().toLowerCase();
    const conflict = Array.from(this.usersByUid.values()).find(
      (u) => u.uid !== uid && u.email?.toLowerCase() === email
    );
    if (conflict) {
      return {
        errorCode: 'auth/credential-already-in-use',
        error: 'This email address is already registered with another account.',
      };
    }

    current.email = email;
    current.displayName = params.displayName?.trim() || email.split('@')[0];
    current.emailVerified = false; // Pending verification link
    current.isAnonymous = false;
    this.usersByUid.set(uid, current);
    return { user: { ...current }, token: this.issueToken(uid) };
  }

  verifyToken(token: string): EmulatorUser | null {
    const uid = this.tokens.get(token);
    if (!uid) return null;
    const user = this.usersByUid.get(uid);
    return user ? { ...user } : null;
  }

  getUserByUid(uid: string): EmulatorUser | null {
    const user = this.usersByUid.get(uid);
    return user ? { ...user } : null;
  }

  getUserByEmail(email: string): EmulatorUser | null {
    const normalized = email.trim().toLowerCase();
    const found = Array.from(this.usersByUid.values()).find(
      (u) => u.email?.toLowerCase() === normalized
    );
    return found ? { ...found } : null;
  }

  setRoleByEmail(email: string, role: UserRole): EmulatorUser {
    const normalized = email.trim().toLowerCase();
    let user = Array.from(this.usersByUid.values()).find(
      (u) => u.email?.toLowerCase() === normalized
    );
    if (!user) {
      const created = this.signInGoogle({ email: normalized });
      user = this.usersByUid.get(created.user.uid)!;
    }
    user.role = role;
    this.usersByUid.set(user.uid, user);
    this.emit('role_updated', { uid: user.uid, role });
    return { ...user };
  }

  setRoleByUid(uid: string, role: UserRole): EmulatorUser | null {
    const user = this.usersByUid.get(uid);
    if (!user) return null;
    user.role = role;
    this.usersByUid.set(uid, user);
    this.emit('role_updated', { uid, role });
    return { ...user };
  }

  // --- Analyses ---
  saveAnalysis(uid: string, analysis: ScamAnalysisResult) {
    this.analyses.set(analysis.id, { ...analysis, userId: uid });
  }

  listAnalyses(uid: string): ScamAnalysisResult[] {
    return Array.from(this.analyses.values())
      .filter((a) => a.userId === uid)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  // --- Consents ---
  saveConsent(uid: string, consent: ConsentLedgerRecord) {
    this.consents.set(consent.id, { ...consent, userId: uid });
  }

  listConsents(uid: string): ConsentLedgerRecord[] {
    return Array.from(this.consents.values())
      .filter((c) => c.userId === uid)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  // --- Audit Logs ---
  saveAuditLog(uid: string, log: AuditLogRecord) {
    this.auditLogs.set(log.id, { ...log, userId: uid });
  }

  listAuditLogs(uid: string): AuditLogRecord[] {
    return Array.from(this.auditLogs.values())
      .filter((l) => l.userId === uid)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  // --- Review Cases ---
  saveReviewCase(record: ReviewCaseRecord) {
    this.reviewCases.set(record.id, { ...record });
    this.emit('review_case_updated', { ...record });
  }

  getReviewCase(caseId: string): ReviewCaseRecord | null {
    const found = this.reviewCases.get(caseId);
    return found ? { ...found } : null;
  }

  listReviewCasesForUser(uid: string): ReviewCaseRecord[] {
    return Array.from(this.reviewCases.values())
      .filter((c) => c.userId === uid)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  listConsentedReviewCases(): ReviewCaseRecord[] {
    return Array.from(this.reviewCases.values())
      .filter((c) => c.consentHumanReview === true)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  updateReviewCase(
    caseId: string,
    patch: Partial<ReviewCaseRecord>
  ): ReviewCaseRecord | null {
    const existing = this.reviewCases.get(caseId);
    if (!existing) return null;
    const updated: ReviewCaseRecord = { ...existing, ...patch };
    this.reviewCases.set(caseId, updated);
    this.emit('review_case_updated', { ...updated });
    return { ...updated };
  }

  // --- Reviewer Requests ---
  createReviewerRequest(record: ReviewerRequestRecord): ReviewerRequestRecord {
    const forced: ReviewerRequestRecord = {
      ...record,
      status: 'PENDING',
    };
    this.reviewerRequests.set(record.uid, forced);
    this.emit('reviewer_request_updated', { ...forced });
    return { ...forced };
  }

  getReviewerRequest(uid: string): ReviewerRequestRecord | null {
    const found = this.reviewerRequests.get(uid);
    return found ? { ...found } : null;
  }

  listReviewerRequests(): ReviewerRequestRecord[] {
    return Array.from(this.reviewerRequests.values()).sort((a, b) =>
      a.createdAt < b.createdAt ? 1 : -1
    );
  }

  updateReviewerRequestStatus(
    uid: string,
    status: 'APPROVED' | 'REJECTED',
    decidedByUid: string,
    decidedByName?: string
  ): ReviewerRequestRecord | null {
    const existing = this.reviewerRequests.get(uid);
    if (!existing) return null;
    const updated: ReviewerRequestRecord = {
      ...existing,
      status,
      decidedAt: new Date().toISOString(),
      decidedByUid,
      decidedByName,
    };
    this.reviewerRequests.set(uid, updated);
    this.emit('reviewer_request_updated', { ...updated });
    return { ...updated };
  }

  // --- User Profiles ---
  saveUserProfile(uid: string, patch: Partial<EmulatorUserProfile>): EmulatorUserProfile {
    const existing = this.userProfiles.get(uid) ?? {
      uid,
      updatedAt: new Date().toISOString(),
    };
    const updated: EmulatorUserProfile = {
      ...existing,
      ...patch,
      uid,
      updatedAt: new Date().toISOString(),
    };
    this.userProfiles.set(uid, updated);
    return { ...updated };
  }

  getUserProfile(uid: string): EmulatorUserProfile | null {
    const found = this.userProfiles.get(uid);
    return found ? { ...found } : null;
  }

  // --- VPA Reputation ---
  getVpaReputation(hash: string): StoredVpaReputation | null {
    const found = this.vpaReputations.get(hash);
    return found ? { ...found, reporterUids: [...found.reporterUids] } : null;
  }

  saveVpaReputation(record: StoredVpaReputation) {
    this.vpaReputations.set(record.hash, {
      ...record,
      reporterUids: [...record.reporterUids],
    });
  }

  // --- Evidence Storage ---
  putEvidence(obj: EmulatorEvidenceObject) {
    this.evidenceFiles.set(obj.path, { ...obj });
  }

  getEvidence(evidencePath: string): EmulatorEvidenceObject | null {
    const found = this.evidenceFiles.get(evidencePath);
    return found ? { ...found } : null;
  }

  listEvidenceForUser(uid: string): EmulatorEvidenceObject[] {
    const prefix = `evidence/${uid}/`;
    return Array.from(this.evidenceFiles.values()).filter((e) => e.path.startsWith(prefix));
  }

  // --- Delete entire user account & data ---
  deleteUserAccount(uid: string): {
    analysesDeleted: number;
    consentsDeleted: number;
    reviewCasesDeleted: number;
    auditLogsDeleted: number;
    evidenceDeleted: number;
  } {
    let analysesDeleted = 0;
    for (const [id, item] of this.analyses.entries()) {
      if (item.userId === uid) {
        this.analyses.delete(id);
        analysesDeleted += 1;
      }
    }

    let consentsDeleted = 0;
    for (const [id, item] of this.consents.entries()) {
      if (item.userId === uid) {
        this.consents.delete(id);
        consentsDeleted += 1;
      }
    }

    let reviewCasesDeleted = 0;
    for (const [id, item] of this.reviewCases.entries()) {
      if (item.userId === uid) {
        this.reviewCases.delete(id);
        reviewCasesDeleted += 1;
      }
    }

    let auditLogsDeleted = 0;
    for (const [id, item] of this.auditLogs.entries()) {
      if (item.userId === uid) {
        this.auditLogs.delete(id);
        auditLogsDeleted += 1;
      }
    }

    let evidenceDeleted = 0;
    const prefix = `evidence/${uid}/`;
    for (const key of Array.from(this.evidenceFiles.keys())) {
      if (key.startsWith(prefix)) {
        this.evidenceFiles.delete(key);
        evidenceDeleted += 1;
      }
    }

    this.reviewerRequests.delete(uid);
    this.userProfiles.delete(uid);
    this.usersByUid.delete(uid);
    for (const [tok, owner] of this.tokens.entries()) {
      if (owner === uid) this.tokens.delete(tok);
    }

    return {
      analysesDeleted,
      consentsDeleted,
      reviewCasesDeleted,
      auditLogsDeleted,
      evidenceDeleted,
    };
  }
}

export const localEmulatorStore = new LocalEmulatorStore();
