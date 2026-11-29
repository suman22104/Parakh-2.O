import fs from 'node:fs';
import path from 'node:path';
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestoreSdk, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import type { UserRole } from '../../../shared/types';
import { loadServerConfig } from '../config/env';
import { localEmulatorStore } from './localEmulatorStore';

export interface VerifiedAuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
  isAnonymous: boolean;
  role: UserRole;
}

interface FirebaseAppletConfig {
  projectId?: string;
  storageBucket?: string;
  firestoreDatabaseId?: string;
}

let initializedApp: App | null = null;
let cachedConfig: FirebaseAppletConfig | null = null;

function readFirebaseAppletConfig(): FirebaseAppletConfig {
  if (cachedConfig) return cachedConfig;
  try {
    const configPath = path.resolve(process.cwd(), 'firebase/firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      cachedConfig = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
      return cachedConfig;
    }
  } catch {
    // Fallback to empty config
  }
  cachedConfig = {};
  return cachedConfig;
}

export function getFirebaseAdminApp(): App | null {
  if (initializedApp) return initializedApp;
  const existing = getApps();
  if (existing.length > 0) {
    initializedApp = existing[0]!;
    return initializedApp;
  }

  const appletConfig = readFirebaseAppletConfig();
  const projectId = process.env.GOOGLE_CLOUD_PROJECT || appletConfig.projectId;
  const storageBucket = process.env.FIREBASE_STORAGE_BUCKET || appletConfig.storageBucket;
  const credsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  const hasEmulator = Boolean(
    process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.FIRESTORE_EMULATOR_HOST
  );

  try {
    if (credsPath && fs.existsSync(credsPath)) {
      const serviceAccount = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
      initializedApp = initializeApp({
        credential: cert(serviceAccount),
        projectId: projectId || serviceAccount.project_id,
        storageBucket,
      });
      return initializedApp;
    }

    if (hasEmulator) {
      initializedApp = initializeApp({
        projectId: projectId || 'demo-parakh',
        storageBucket,
      });
      return initializedApp;
    }
  } catch {
    return null;
  }
  return null;
}

export function getAdminFirestoreDb(): Firestore | null {
  const app = getFirebaseAdminApp();
  if (!app) return null;
  const appletConfig = readFirebaseAppletConfig();
  try {
    const dbId = appletConfig.firestoreDatabaseId;
    if (dbId && dbId !== '(default)' && !process.env.FIRESTORE_EMULATOR_HOST) {
      return getAdminFirestoreSdk(app, dbId);
    }
    return getAdminFirestoreSdk(app);
  } catch {
    return null;
  }
}

export function getAdminStorageBucket() {
  const app = getFirebaseAdminApp();
  if (!app) return null;
  const appletConfig = readFirebaseAppletConfig();
  try {
    return getStorage(app).bucket(appletConfig.storageBucket);
  } catch {
    return null;
  }
}

function normalizeRole(raw: unknown): UserRole {
  if (raw === 'admin' || raw === 'reviewer') return raw;
  return 'citizen';
}

export async function verifyFirebaseIdToken(token: string): Promise<VerifiedAuthUser | null> {
  const trimmed = token.trim();
  if (!trimmed) return null;

  const config = loadServerConfig();
  if (config.localEmulatorMode && trimmed.startsWith('emu_')) {
    const emuUser = localEmulatorStore.verifyToken(trimmed);
    if (!emuUser) return null;
    return {
      uid: emuUser.uid,
      email: emuUser.email,
      displayName: emuUser.displayName,
      photoURL: emuUser.photoURL,
      emailVerified: emuUser.emailVerified,
      isAnonymous: emuUser.isAnonymous,
      role: emuUser.role,
    };
  }

  const app = getFirebaseAdminApp();
  if (!app) return null;

  try {
    const decoded = await getAuth(app).verifyIdToken(trimmed);
    const provider = decoded.firebase?.sign_in_provider;
    const isAnonymous = provider === 'anonymous';
    return {
      uid: decoded.uid,
      email: typeof decoded.email === 'string' ? decoded.email : null,
      displayName: typeof decoded.name === 'string' ? decoded.name : null,
      photoURL: typeof decoded.picture === 'string' ? decoded.picture : null,
      emailVerified: Boolean(decoded.email_verified),
      isAnonymous,
      role: normalizeRole(decoded.role),
    };
  } catch {
    return null;
  }
}

export async function setUserRoleClaimByUid(uid: string, role: UserRole): Promise<boolean> {
  const config = loadServerConfig();
  if (config.localEmulatorMode) {
    const updated = localEmulatorStore.setRoleByUid(uid, role);
    return Boolean(updated);
  }

  const app = getFirebaseAdminApp();
  if (!app) return false;
  const auth = getAuth(app);
  const userRecord = await auth.getUser(uid);
  const existingClaims = userRecord.customClaims || {};
  await auth.setCustomUserClaims(uid, { ...existingClaims, role });
  return true;
}

export async function setUserRoleClaimByEmail(
  email: string,
  role: UserRole
): Promise<{ uid: string; email: string; role: UserRole }> {
  const config = loadServerConfig();
  if (config.localEmulatorMode) {
    const updated = localEmulatorStore.setRoleByEmail(email, role);
    return { uid: updated.uid, email: updated.email || email, role: updated.role };
  }

  const app = getFirebaseAdminApp();
  if (!app) {
    throw new Error(
      'Firebase Admin SDK is not initialized. Set GOOGLE_APPLICATION_CREDENTIALS or FIREBASE_AUTH_EMULATOR_HOST.'
    );
  }

  const auth = getAuth(app);
  const userRecord = await auth.getUserByEmail(email);
  const existingClaims = userRecord.customClaims || {};
  await auth.setCustomUserClaims(userRecord.uid, { ...existingClaims, role });
  return {
    uid: userRecord.uid,
    email: userRecord.email || email,
    role,
  };
}
