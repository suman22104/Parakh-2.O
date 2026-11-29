import { initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  GoogleAuthProvider,
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  doc,
  getDocFromServer,
  getFirestore,
} from 'firebase/firestore';
import {
  connectStorageEmulator,
  getStorage,
} from 'firebase/storage';
import firebaseConfig from '../../../firebase/firebase-applet-config.json';

export const IS_LOCAL_EMULATOR = import.meta.env.VITE_LOCAL_EMULATOR === 'true';
export const USE_FIREBASE_EMULATORS = import.meta.env.VITE_USE_EMULATORS === 'true';

const app = initializeApp(firebaseConfig);

export const db = USE_FIREBASE_EMULATORS
  ? getFirestore(app)
  : getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.addScope('profile');
googleProvider.addScope('email');
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Optional bootstrap fallback only (production roles always come from server-set Firebase custom claim `role`)
export const ADMIN_EMAIL = (import.meta.env.VITE_ADMIN_EMAIL || '').trim();

let emulatorsConnected = false;
if (USE_FIREBASE_EMULATORS && !emulatorsConnected) {
  emulatorsConnected = true;
  try {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
    connectStorageEmulator(storage, '127.0.0.1', 9199);
  } catch {
    // Ignore duplicate connect during hot reload
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) ?? [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

/**
 * Translates Firebase Auth error codes into plain, actionable guidance.
 */
export function mapFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: string }).code ?? '')
      : '';
  const msg = error instanceof Error ? error.message : String(error);

  if (code === 'auth/operation-not-allowed' || msg.includes('auth/operation-not-allowed')) {
    return 'This sign-in method is not enabled yet. In Firebase Console -> Authentication -> Sign-in method, enable Google, Anonymous, and Email/Password providers.';
  }
  if (code === 'auth/unauthorized-domain' || msg.includes('auth/unauthorized-domain')) {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    return `This domain (${host}) is not authorized for sign-in. In Firebase Console -> Authentication -> Settings -> Authorized domains, add "${host}".`;
  }
  if (code === 'auth/credential-already-in-use' || msg.includes('auth/credential-already-in-use')) {
    return 'That Google or email account is already registered to another Parakh profile. Sign out of Guest mode first and sign in directly with that account.';
  }
  if (code === 'auth/popup-blocked' || msg.includes('auth/popup-blocked')) {
    return 'Sign-in popup was blocked by your browser. Continuing with a redirect sign-in instead...';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Sign-in window was closed before finishing. Please try again.';
  }
  if (code === 'auth/cancelled-popup-request') {
    return 'Another sign-in window is already open. Please finish or close it and try again.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error while connecting to Google Sign-In. Check your internet connection and try again.';
  }
  if (code === 'auth/requires-recent-login') {
    return 'For your security, please confirm your sign-in again before deleting your account or submitting this decision.';
  }
  if (code === 'auth/weak-password') {
    return 'Please choose a stronger password (at least 6 characters).';
  }
  if (code === 'auth/invalid-email') {
    return 'Please enter a valid email address.';
  }
  return msg || 'Sign-in could not be completed right now. Please try again.';
}

async function testConnection() {
  if (IS_LOCAL_EMULATOR) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
