import crypto from 'node:crypto';
import type { VpaReputationSummary } from '../../../shared/types';
import type { ServerConfig } from '../config/env';
import { getAdminFirestoreDb } from './firebaseAdmin';
import { localEmulatorStore, type StoredVpaReputation } from './localEmulatorStore';

const memoryReputationFallback = new Map<string, StoredVpaReputation>();

/**
 * Computes a salted HMAC-SHA256 hash of a normalized UPI VPA.
 * Raw VPAs are NEVER stored or logged.
 */
export function hashVpa(vpa: string, salt: string): string {
  const normalized = vpa.trim().toLowerCase();
  return crypto.createHmac('sha256', salt).update(normalized).digest('hex');
}

export function isValidVpaFormat(vpa: string): boolean {
  const trimmed = vpa.trim();
  return /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,40}$/.test(trimmed);
}

function toPublicSummary(record: StoredVpaReputation | null): VpaReputationSummary {
  if (!record) {
    return {
      found: false,
      reportCount: 0,
      status: 'unverified',
    };
  }
  return {
    found: true,
    reportCount: record.reportCount,
    status: record.status,
    reviewedByName: record.reviewedByName,
    updatedAt: record.updatedAt,
  };
}

async function readRecord(hash: string, config: ServerConfig): Promise<StoredVpaReputation | null> {
  if (config.localEmulatorMode) {
    return localEmulatorStore.getVpaReputation(hash);
  }
  const db = getAdminFirestoreDb();
  if (db) {
    try {
      const snap = await db.collection('vpaReputation').doc(hash).get();
      if (!snap.exists) return null;
      const data = snap.data() as Partial<StoredVpaReputation>;
      return {
        hash,
        reportCount: typeof data.reportCount === 'number' ? data.reportCount : 0,
        reporterUids: Array.isArray(data.reporterUids) ? data.reporterUids : [],
        status:
          data.status === 'confirmed_scam' ||
          data.status === 'verified_genuine' ||
          data.status === 'reported'
            ? data.status
            : 'unverified',
        reviewedByName: data.reviewedByName,
        reviewedByUid: data.reviewedByUid,
        updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : new Date().toISOString(),
      };
    } catch {
      return memoryReputationFallback.get(hash) ?? null;
    }
  }
  return memoryReputationFallback.get(hash) ?? null;
}

async function writeRecord(record: StoredVpaReputation, config: ServerConfig): Promise<void> {
  if (config.localEmulatorMode) {
    localEmulatorStore.saveVpaReputation(record);
    return;
  }
  const db = getAdminFirestoreDb();
  if (db) {
    try {
      await db.collection('vpaReputation').doc(record.hash).set(record, { merge: true });
      return;
    } catch {
      // Fall through to memory store if Firestore unavailable in local dev
    }
  }
  memoryReputationFallback.set(record.hash, record);
}

export async function lookupVpaReputation(
  vpa: string,
  config: ServerConfig
): Promise<VpaReputationSummary> {
  const hash = hashVpa(vpa, config.vpaHashSalt);
  const record = await readRecord(hash, config);
  return toPublicSummary(record);
}

export async function reportVpaReputation(params: {
  vpa: string;
  reporterUid: string;
  config: ServerConfig;
}): Promise<{ summary: VpaReputationSummary; hash: string }> {
  const hash = hashVpa(params.vpa, params.config.vpaHashSalt);
  const existing = await readRecord(hash, params.config);
  const reporterSet = new Set(existing?.reporterUids ?? []);
  reporterSet.add(params.reporterUid);

  const nextStatus: VpaReputationSummary['status'] =
    existing?.status === 'confirmed_scam' || existing?.status === 'verified_genuine'
      ? existing.status
      : 'reported';

  const updated: StoredVpaReputation = {
    hash,
    reportCount: reporterSet.size,
    reporterUids: Array.from(reporterSet),
    status: nextStatus,
    reviewedByName: existing?.reviewedByName,
    reviewedByUid: existing?.reviewedByUid,
    updatedAt: new Date().toISOString(),
  };

  await writeRecord(updated, params.config);
  return { summary: toPublicSummary(updated), hash };
}

export async function confirmVpaReputationStatus(params: {
  vpa: string;
  status: 'confirmed_scam' | 'verified_genuine';
  reviewerUid: string;
  reviewerName: string;
  config: ServerConfig;
}): Promise<{ summary: VpaReputationSummary; hash: string }> {
  const hash = hashVpa(params.vpa, params.config.vpaHashSalt);
  const existing = await readRecord(hash, params.config);

  const updated: StoredVpaReputation = {
    hash,
    reportCount: existing?.reportCount ?? 0,
    reporterUids: existing?.reporterUids ?? [],
    status: params.status,
    reviewedByName: params.reviewerName,
    reviewedByUid: params.reviewerUid,
    updatedAt: new Date().toISOString(),
  };

  await writeRecord(updated, params.config);
  return { summary: toPublicSummary(updated), hash };
}

export function clearMemoryVpaReputationForTests() {
  memoryReputationFallback.clear();
}

export function getRawStoredVpaRecordsForTests(): StoredVpaReputation[] {
  return Array.from(memoryReputationFallback.values());
}
