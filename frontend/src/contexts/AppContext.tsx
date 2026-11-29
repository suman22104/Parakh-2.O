import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  deleteUser,
  EmailAuthProvider,
  getRedirectResult,
  linkWithCredential,
  linkWithPopup,
  onAuthStateChanged,
  reauthenticateWithPopup,
  sendEmailVerification,
  signInAnonymously,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { maskSensitiveData } from '../../../shared/masking';
import { runRuleBasedAnalysis } from '../../../shared/ruleEngine';
import type {
  ConsentOptions,
  InputType,
  LanguageCode,
  OfflineQueueItem,
  ProviderHealthStatus,
  ReviewCaseRecord,
  ReviewCaseStatus,
  ReviewerRequestRecord,
  ScamAnalysisResult,
  UserRole,
  Verdict,
} from '../../../shared/types';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import type { TranslationBundle } from '../i18n/translations';
import { useLanguage } from './LanguageContext';
import { analyzeMessageRequest, fetchHealthStatus } from '../services/api';
import {
  auth,
  googleProvider,
  IS_LOCAL_EMULATOR,
  mapFirebaseAuthError,
} from '../services/firebase';
import {
  clearAllLocalRecords,
  createReviewerRequestInFirestore,
  createReviewCaseInFirestore,
  deleteAllUserFirestoreData,
  fetchAuditLogsFromFirestore,
  fetchConsentedReviewCasesFromFirestore,
  fetchUserAnalysesFromFirestore,
  fetchUserConsentsFromFirestore,
  fetchUserProfileFromFirestore,
  fetchUserReviewerRequestFromFirestore,
  loadLocalAuditLogs,
  loadLocalConsentedHistory,
  loadLocalConsents,
  loadLocalReviewCases,
  loadOfflineQueue,
  persistAnalysisToFirestore,
  persistAuditLogToFirestore,
  persistConsentToFirestore,
  saveLocalAuditLog,
  saveLocalConsent,
  saveLocalConsentedAnalysis,
  saveLocalReviewCase,
  saveOfflineQueue,
  saveUserProfileInFirestore,
  subscribeToReviewCaseInFirestore,
  updateReviewCaseInFirestore,
  uploadEvidenceToStorage,
  type StoredAuditLog,
  type StoredConsentRecord,
  type StoredReviewCase,
} from '../services/persistence';

export interface AppUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
  isAnonymous: boolean;
}

export interface EmulatorIdentityInput {
  email: string;
  displayName?: string;
}

const EMU_SESSION_KEY = 'parakh_local_emulator_session_v1';

interface LocalEmulatorSession {
  user: AppUser & { role: UserRole };
  token: string;
}

function readStoredEmulatorSession(): LocalEmulatorSession | null {
  try {
    const raw = localStorage.getItem(EMU_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalEmulatorSession;
    if (parsed?.token && parsed?.user?.uid) return parsed;
    return null;
  } catch {
    return null;
  }
}

function writeStoredEmulatorSession(session: LocalEmulatorSession | null): void {
  try {
    if (!session) localStorage.removeItem(EMU_SESSION_KEY);
    else localStorage.setItem(EMU_SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore
  }
}

function mapFirebaseUser(u: User | null): AppUser | null {
  if (!u) return null;
  return {
    uid: u.uid,
    email: u.email,
    displayName: u.displayName,
    photoURL: u.photoURL,
    emailVerified: u.emailVerified,
    isAnonymous: u.isAnonymous,
  };
}

function normalizeRoleClaim(raw: unknown): UserRole {
  if (raw === 'admin' || raw === 'reviewer') return raw;
  return 'citizen';
}

function mapEmulatorReviewCaseToStored(rc: ReviewCaseRecord): StoredReviewCase {
  return {
    id: rc.id,
    ownerId: rc.userId,
    analysisId: rc.analysisId,
    maskedExcerpt: rc.maskedText,
    inputType: rc.inputType,
    language: rc.language,
    verdict: rc.aiVerdict,
    humanVerdict: rc.humanVerdict,
    agreesWithAi: rc.agreesWithAi,
    riskScore: rc.riskScore,
    confidence: rc.riskScore >= 75 ? 'HIGH' : rc.riskScore >= 40 ? 'MEDIUM' : 'LOW',
    consentHumanReview: rc.consentHumanReview,
    status: rc.status,
    reviewerNotes: rc.reviewerNotes || '',
    reviewedBy: rc.reviewedByName || '',
    reviewedByName: rc.reviewedByName,
    reviewedByPhoto: rc.reviewedByPhoto,
    evidencePath: rc.evidencePath,
    createdAt: rc.createdAt,
    updatedAt: rc.reviewedAt || rc.createdAt,
  };
}

interface AppContextValue {
  language: LanguageCode;
  setLanguage: (lang: LanguageCode) => void;
  t: TranslationBundle;
  isOnline: boolean;
  isLocalEmulator: boolean;
  user: AppUser | null;
  authReady: boolean;
  role: UserRole;
  isReviewer: boolean;
  isAdmin: boolean;
  isGuest: boolean;
  isVerifiedCitizen: boolean;
  authError: string | null;
  clearAuthError: () => void;
  getAuthToken: () => Promise<string | null>;
  refreshUserRole: () => Promise<UserRole>;
  signInWithGoogle: (emulatorIdentity?: EmulatorIdentityInput) => Promise<void>;
  signInAsGuest: () => Promise<void>;
  linkGuestToGoogle: (emulatorIdentity?: EmulatorIdentityInput) => Promise<void>;
  linkGuestToEmail: (email: string, password: string) => Promise<void>;
  signOutUser: () => Promise<void>;
  exportUserDataJson: () => Promise<void>;
  deleteUserAccount: () => Promise<void>;
  reviewerRequest: ReviewerRequestRecord | null;
  submitReviewerAccessRequest: (input: {
    name: string;
    organisation: string;
    reason: string;
  }) => Promise<ReviewerRequestRecord>;
  history: ScamAnalysisResult[];
  consents: StoredConsentRecord[];
  offlineQueue: OfflineQueueItem[];
  reviewCases: StoredReviewCase[];
  auditLogs: StoredAuditLog[];
  health: ProviderHealthStatus | null;
  dataLoading: boolean;
  persistenceNotice: string | null;
  getResultById: (id: string) => ScamAnalysisResult | undefined;
  recordAnalysisResult: (
    result: ScamAnalysisResult,
    options?: { actorRole?: 'citizen' | 'helper'; pendingEvidenceBlob?: Blob }
  ) => Promise<ScamAnalysisResult>;
  getPendingEvidenceBlob: (analysisId: string) => Blob | undefined;
  runScamCheck: (params: {
    message: string;
    inputType: InputType;
    language: LanguageCode;
    consent: ConsentOptions;
    actorRole?: 'citizen' | 'helper';
  }) => Promise<ScamAnalysisResult>;
  enqueueOfflineCheck: (params: {
    message: string;
    inputType: InputType;
    language: LanguageCode;
  }) => OfflineQueueItem;
  removeOfflineQueueItem: (id: string) => void;
  submitOfflineQueueItemWithConsent: (
    item: OfflineQueueItem,
    allowExternalAi: boolean
  ) => Promise<ScamAnalysisResult>;
  submitHumanReviewCase: (
    result: ScamAnalysisResult,
    options?: { shareEvidenceBlob?: Blob }
  ) => Promise<StoredReviewCase>;
  updateReviewCaseDecision: (
    caseId: string,
    decision: {
      status: ReviewCaseStatus;
      notes: string;
      humanVerdict: Verdict;
      agreesWithAi: boolean;
    }
  ) => Promise<void>;
  subscribeToReviewCase: (
    caseId: string,
    onUpdate: (reviewCase: StoredReviewCase | null) => void
  ) => () => void;
  refreshReviewerQueue: () => Promise<void>;
  deleteAllHistory: () => Promise<void>;
  refreshHealth: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { language, setLanguage: setLangRaw, t } = useLanguage();

  const isOnline = useOnlineStatus();
  const [user, setUser] = useState<AppUser | null>(null);
  const [role, setRole] = useState<UserRole>('citizen');
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [emulatorToken, setEmulatorToken] = useState<string | null>(null);
  const [reviewerRequest, setReviewerRequest] = useState<ReviewerRequestRecord | null>(null);

  const [history, setHistory] = useState<ScamAnalysisResult[]>(() => loadLocalConsentedHistory());
  const [consents, setConsents] = useState<StoredConsentRecord[]>(() => loadLocalConsents());
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueueItem[]>(() => loadOfflineQueue());
  const [reviewCases, setReviewCases] = useState<StoredReviewCase[]>(() => loadLocalReviewCases());
  const [auditLogs, setAuditLogs] = useState<StoredAuditLog[]>(() => loadLocalAuditLogs());
  const [health, setHealth] = useState<ProviderHealthStatus | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [persistenceNotice, setPersistenceNotice] = useState<string | null>(null);

  const transientResultsRef = useRef<Map<string, ScamAnalysisResult>>(new Map());
  const pendingEvidenceRef = useRef<Map<string, Blob>>(new Map());
  const emulatorSseListenersRef = useRef<
    Map<string, Set<(rc: StoredReviewCase | null) => void>>
  >(new Map());

  const isGuest = Boolean(user?.isAnonymous);
  const isVerifiedCitizen = Boolean(user && !user.isAnonymous && user.emailVerified);
  // Roles come strictly from server-set Firebase custom claim `role` (verified non-guest accounts only)
  const effectiveRole: UserRole = (() => {
    if (!isVerifiedCitizen) return 'citizen';
    if (role === 'admin' || role === 'reviewer') return role;
    return 'citizen';
  })();
  const isAdmin = effectiveRole === 'admin';
  const isReviewer = effectiveRole === 'reviewer' || effectiveRole === 'admin';

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const getAuthToken = useCallback(async (): Promise<string | null> => {
    if (IS_LOCAL_EMULATOR) {
      return emulatorToken;
    }
    if (!auth.currentUser) return null;
    return auth.currentUser.getIdToken();
  }, [emulatorToken]);

  const setLanguage = useCallback(
    (nextLang: LanguageCode) => {
      setLangRaw(nextLang);
      if (!user) return;
      if (IS_LOCAL_EMULATOR && emulatorToken) {
        void fetch('/api/emulator/profile', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${emulatorToken}`,
          },
          body: JSON.stringify({ preferredLanguage: nextLang }),
        }).catch(() => {});
      } else if (!IS_LOCAL_EMULATOR && auth.currentUser) {
        void saveUserProfileInFirestore(user.uid, { preferredLanguage: nextLang });
      }
    },
    [emulatorToken, setLangRaw, user]
  );

  const refreshHealth = useCallback(async () => {
    const h = await fetchHealthStatus();
    setHealth(h);
  }, []);

  useEffect(() => {
    void refreshHealth();
  }, [refreshHealth]);

  const refreshUserRole = useCallback(async (): Promise<UserRole> => {
    if (IS_LOCAL_EMULATOR) {
      if (!emulatorToken) {
        setRole('citizen');
        return 'citizen';
      }
      try {
        const res = await fetch('/api/emulator/auth/me', {
          headers: { Authorization: `Bearer ${emulatorToken}` },
        });
        if (!res.ok) return 'citizen';
        const data = (await res.json()) as { user: AppUser & { role: UserRole } };
        setUser({
          uid: data.user.uid,
          email: data.user.email,
          displayName: data.user.displayName,
          photoURL: data.user.photoURL,
          emailVerified: data.user.emailVerified,
          isAnonymous: data.user.isAnonymous,
        });
        const nextRole = normalizeRoleClaim(data.user.role);
        setRole(nextRole);
        writeStoredEmulatorSession({ user: data.user, token: emulatorToken });
        return nextRole;
      } catch {
        return 'citizen';
      }
    }

    if (!auth.currentUser) {
      setRole('citizen');
      return 'citizen';
    }
    try {
      await auth.currentUser.getIdToken(true);
      const tokenResult = await auth.currentUser.getIdTokenResult();
      const claimRole = normalizeRoleClaim(tokenResult.claims.role);
      setRole(claimRole);
      setUser(mapFirebaseUser(auth.currentUser));
      return claimRole;
    } catch {
      return 'citizen';
    }
  }, [emulatorToken]);

  // Auth listener (real Firebase or Local Emulator)
  useEffect(() => {
    if (IS_LOCAL_EMULATOR) {
      const stored = readStoredEmulatorSession();
      if (stored) {
        setEmulatorToken(stored.token);
        setUser(stored.user);
        setRole(normalizeRoleClaim(stored.user.role));
        // Revalidate against backend emulator in case server restarted or role changed
        void fetch('/api/emulator/auth/me', {
          headers: { Authorization: `Bearer ${stored.token}` },
        })
          .then(async (res) => {
            if (!res.ok) {
              writeStoredEmulatorSession(null);
              setEmulatorToken(null);
              setUser(null);
              setRole('citizen');
              return;
            }
            const data = (await res.json()) as { user: AppUser & { role: UserRole } };
            setUser(data.user);
            setRole(normalizeRoleClaim(data.user.role));
            writeStoredEmulatorSession({ user: data.user, token: stored.token });
          })
          .catch(() => {})
          .finally(() => setAuthReady(true));
      } else {
        setAuthReady(true);
      }
      return;
    }

    // Complete redirect fallback if popup was blocked
    void getRedirectResult(auth).catch((err) => {
      setAuthError(mapFirebaseAuthError(err));
    });

    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(mapFirebaseUser(nextUser));
      if (nextUser) {
        try {
          const tokenRes = await nextUser.getIdTokenResult();
          setRole(normalizeRoleClaim(tokenRes.claims.role));
        } catch {
          setRole('citizen');
        }
      } else {
        setRole('citizen');
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Live SSE connection in Local Emulator mode (mirrors Firestore onSnapshot)
  useEffect(() => {
    if (!IS_LOCAL_EMULATOR || !emulatorToken) return;
    const es = new EventSource(`/api/emulator/stream?token=${encodeURIComponent(emulatorToken)}`);

    es.addEventListener('review_case_updated', (ev) => {
      try {
        const rc = JSON.parse((ev as MessageEvent).data) as ReviewCaseRecord;
        const stored = mapEmulatorReviewCaseToStored(rc);
        setReviewCases((prev) => [stored, ...prev.filter((c) => c.id !== stored.id)]);
        const listeners = emulatorSseListenersRef.current.get(stored.id);
        if (listeners) {
          listeners.forEach((cb) => cb(stored));
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener('role_updated', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as { uid: string; role: UserRole };
        if (user && payload.uid === user.uid) {
          setRole(normalizeRoleClaim(payload.role));
        }
      } catch {
        // ignore
      }
    });

    return () => {
      es.close();
    };
  }, [emulatorToken, user]);

  // Sync persisted records when authenticated
  const syncUserRecords = useCallback(async () => {
    if (!authReady) return;
    if (!user) {
      setHistory(loadLocalConsentedHistory());
      setConsents(loadLocalConsents());
      setReviewCases(loadLocalReviewCases());
      setAuditLogs(loadLocalAuditLogs());
      setReviewerRequest(null);
      return;
    }

    setDataLoading(true);
    setPersistenceNotice(null);

    if (IS_LOCAL_EMULATOR && emulatorToken) {
      try {
        const res = await fetch('/api/emulator/state', {
          headers: { Authorization: `Bearer ${emulatorToken}` },
        });
        if (res.ok) {
          const data = (await res.json()) as {
            analyses: ScamAnalysisResult[];
            consents: Array<{
              id: string;
              inputType: InputType;
              language: LanguageCode;
              allowExternalAi: boolean;
              allowStorage: boolean;
              allowHumanReview: boolean;
              policyVersion: string;
              createdAt: string;
            }>;
            reviewCases: ReviewCaseRecord[];
            auditLogs: Array<{
              id: string;
              eventType: StoredAuditLog['eventType'];
              actorRole: StoredAuditLog['actorRole'];
              summary: string;
              createdAt: string;
            }>;
            profile: { preferredLanguage?: LanguageCode } | null;
            reviewerRequest: ReviewerRequestRecord | null;
          };

          setHistory(data.analyses ?? []);
          setConsents(
            (data.consents ?? []).map((c) => ({
              id: c.id,
              ownerId: user.uid,
              consentExternalAi: c.allowExternalAi,
              consentStorage: c.allowStorage,
              consentHumanReview: c.allowHumanReview,
              policyVersion: c.policyVersion,
              inputType: c.inputType,
              language: c.language,
              createdAt: c.createdAt,
            }))
          );
          setAuditLogs(
            (data.auditLogs ?? []).map((a) => ({
              id: a.id,
              ownerId: user.uid,
              eventType: a.eventType,
              actorRole: a.actorRole,
              assessmentSource: 'system',
              consentGranted: true,
              summary: a.summary,
              createdAt: a.createdAt,
            }))
          );
          setReviewerRequest(data.reviewerRequest ?? null);

          let cases = (data.reviewCases ?? []).map(mapEmulatorReviewCaseToStored);
          if (isReviewer) {
            const qRes = await fetch('/api/emulator/review-cases/queue', {
              headers: { Authorization: `Bearer ${emulatorToken}` },
            });
            if (qRes.ok) {
              const qData = (await qRes.json()) as { cases: ReviewCaseRecord[] };
              const merged = new Map<string, StoredReviewCase>();
              for (const c of cases) merged.set(c.id, c);
              for (const rc of qData.cases ?? []) {
                const mapped = mapEmulatorReviewCaseToStored(rc);
                merged.set(mapped.id, mapped);
              }
              cases = Array.from(merged.values()).sort((a, b) =>
                a.createdAt < b.createdAt ? 1 : -1
              );
            }
          }
          setReviewCases(cases);
        }
      } catch {
        setPersistenceNotice('Could not sync local emulator records.');
      } finally {
        setDataLoading(false);
      }
      return;
    }

    try {
      const [analysesRes, consentsRes, reviewsRes, logsRes, reqRes, profileRes] =
        await Promise.allSettled([
          fetchUserAnalysesFromFirestore(user.uid),
          fetchUserConsentsFromFirestore(user.uid),
          fetchConsentedReviewCasesFromFirestore(user.uid, isReviewer),
          fetchAuditLogsFromFirestore(user.uid, isAdmin),
          fetchUserReviewerRequestFromFirestore(user.uid),
          fetchUserProfileFromFirestore(user.uid),
        ]);

      let anyFailed = false;
      if (analysesRes.status === 'fulfilled') setHistory(analysesRes.value);
      else anyFailed = true;

      if (consentsRes.status === 'fulfilled') setConsents(consentsRes.value);
      else anyFailed = true;

      if (reviewsRes.status === 'fulfilled') setReviewCases(reviewsRes.value);
      else anyFailed = true;

      if (logsRes.status === 'fulfilled') setAuditLogs(logsRes.value);
      else anyFailed = true;

      if (reqRes.status === 'fulfilled') setReviewerRequest(reqRes.value);
      if (profileRes.status === 'fulfilled' && profileRes.value?.preferredLanguage) {
        if (profileRes.value.preferredLanguage !== language) {
          setLangRaw(profileRes.value.preferredLanguage);
        }
      }

      if (anyFailed) {
        setPersistenceNotice(
          'Some remote database records could not be synced yet; showing available records.'
        );
      }
    } catch (err) {
      console.error('Could not load synced records:', err);
      setPersistenceNotice(
        'Could not sync remote database records right now; showing device-local records.'
      );
    } finally {
      setDataLoading(false);
    }
  }, [authReady, emulatorToken, isAdmin, isReviewer, language, setLangRaw, user]);

  useEffect(() => {
    void syncUserRecords();
  }, [syncUserRecords]);

  const refreshReviewerQueue = useCallback(async () => {
    await syncUserRecords();
  }, [syncUserRecords]);

  // --- Auth Actions ---

  const signInWithGoogle = useCallback(async (emulatorIdentity?: EmulatorIdentityInput) => {
    setAuthError(null);
    if (IS_LOCAL_EMULATOR) {
      const res = await fetch('/api/emulator/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          emulatorIdentity ?? { email: 'citizen@parakh.local', displayName: 'Asha Citizen' }
        ),
      });
      const data = (await res.json()) as LocalEmulatorSession & { error?: string };
      if (!res.ok) {
        const msg = data.error || 'Emulator Google sign-in failed.';
        setAuthError(msg);
        throw new Error(msg);
      }
      writeStoredEmulatorSession(data);
      setEmulatorToken(data.token);
      setUser(data.user);
      setRole(normalizeRoleClaim(data.user.role));
      return;
    }

    try {
      const cred = await signInWithPopup(auth, googleProvider);
      setUser(mapFirebaseUser(cred.user));
      try {
        const tokenRes = await cred.user.getIdTokenResult();
        setRole(normalizeRoleClaim(tokenRes.claims.role));
      } catch {
        setRole('citizen');
      }
      // Best-effort profile sync for any Google user (never blocks login)
      void saveUserProfileInFirestore(cred.user.uid, {
        displayName: cred.user.displayName,
        email: cred.user.email,
        photoURL: cred.user.photoURL,
        preferredLanguage: language,
      });
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code ?? '')
          : '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment'
      ) {
        setAuthError(mapFirebaseAuthError({ code: 'auth/popup-blocked' }));
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      const friendly = mapFirebaseAuthError(err);
      setAuthError(friendly);
      throw new Error(friendly);
    }
  }, [language]);

  const signInAsGuest = useCallback(async () => {
    setAuthError(null);
    if (IS_LOCAL_EMULATOR) {
      const res = await fetch('/api/emulator/auth/guest', { method: 'POST' });
      const data = (await res.json()) as LocalEmulatorSession;
      writeStoredEmulatorSession(data);
      setEmulatorToken(data.token);
      setUser(data.user);
      setRole('citizen');
      return;
    }

    try {
      await signInAnonymously(auth);
      setRole('citizen');
    } catch (err) {
      const friendly = mapFirebaseAuthError(err);
      setAuthError(friendly);
      throw new Error(friendly);
    }
  }, []);

  const writeAuditEvent = useCallback(
    async (
      uid: string,
      token: string | null,
      params: {
        eventType: StoredAuditLog['eventType'];
        actorRole: StoredAuditLog['actorRole'];
        assessmentSource: StoredAuditLog['assessmentSource'];
        consentGranted: boolean;
        summary: string;
      }
    ) => {
      if (IS_LOCAL_EMULATOR && token) {
        const id = `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const createdAt = new Date().toISOString();
        await fetch('/api/emulator/audit-logs', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            id,
            eventType: params.eventType,
            actorRole: params.actorRole,
            summary: params.summary,
            createdAt,
          }),
        });
        const rec: StoredAuditLog = { id, ownerId: uid, ...params, createdAt };
        setAuditLogs((prev) => [rec, ...prev]);
        return rec;
      }

      if (!IS_LOCAL_EMULATOR && auth.currentUser) {
        const rec = await persistAuditLogToFirestore(uid, params);
        setAuditLogs((prev) => [rec, ...prev]);
        return rec;
      }
      return null;
    },
    []
  );

  const linkGuestToGoogle = useCallback(
    async (emulatorIdentity?: EmulatorIdentityInput) => {
      setAuthError(null);
      if (IS_LOCAL_EMULATOR && emulatorToken && user) {
        const res = await fetch('/api/emulator/auth/link-google', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${emulatorToken}`,
          },
          body: JSON.stringify(
            emulatorIdentity ?? { email: 'upgraded@parakh.local', displayName: 'Upgraded Citizen' }
          ),
        });
        const data = (await res.json()) as Partial<LocalEmulatorSession> & {
          code?: string;
          error?: string;
        };
        if (!res.ok || !data.user || !data.token) {
          const friendly =
            data.code === 'auth/credential-already-in-use'
              ? mapFirebaseAuthError({ code: data.code })
              : data.error || 'Could not link Google account.';
          setAuthError(friendly);
          throw new Error(friendly);
        }
        const nextSession: LocalEmulatorSession = { user: data.user, token: data.token };
        writeStoredEmulatorSession(nextSession);
        setEmulatorToken(data.token);
        setUser(data.user);
        setRole(normalizeRoleClaim(data.user.role));
        await writeAuditEvent(data.user.uid, data.token, {
          eventType: 'ACCOUNT_LINKED',
          actorRole: 'citizen',
          assessmentSource: 'system',
          consentGranted: true,
          summary: 'Linked guest session to Google account while preserving history',
        });
        return;
      }

      if (!auth.currentUser) {
        throw new Error('Sign in as guest first before linking an account.');
      }
      try {
        const result = await linkWithPopup(auth.currentUser, googleProvider);
        setUser(mapFirebaseUser(result.user));
        await writeAuditEvent(result.user.uid, null, {
          eventType: 'ACCOUNT_LINKED',
          actorRole: 'citizen',
          assessmentSource: 'system',
          consentGranted: true,
          summary: 'Linked guest session to Google account while preserving history',
        });
      } catch (err) {
        const friendly = mapFirebaseAuthError(err);
        setAuthError(friendly);
        throw new Error(friendly);
      }
    },
    [emulatorToken, user, writeAuditEvent]
  );

  const linkGuestToEmail = useCallback(
    async (email: string, password: string) => {
      setAuthError(null);
      if (IS_LOCAL_EMULATOR && emulatorToken && user) {
        const res = await fetch('/api/emulator/auth/link-email', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${emulatorToken}`,
          },
          body: JSON.stringify({ email }),
        });
        const data = (await res.json()) as Partial<LocalEmulatorSession> & {
          code?: string;
          error?: string;
        };
        if (!res.ok || !data.user || !data.token) {
          const friendly = mapFirebaseAuthError({ code: data.code, message: data.error });
          setAuthError(friendly);
          throw new Error(friendly);
        }
        const nextSession: LocalEmulatorSession = { user: data.user, token: data.token };
        writeStoredEmulatorSession(nextSession);
        setEmulatorToken(data.token);
        setUser(data.user);
        await writeAuditEvent(data.user.uid, data.token, {
          eventType: 'ACCOUNT_LINKED',
          actorRole: 'citizen',
          assessmentSource: 'system',
          consentGranted: true,
          summary: 'Linked guest session to email credential and sent verification',
        });
        return;
      }

      if (!auth.currentUser) {
        throw new Error('Sign in as guest first before linking an email.');
      }
      try {
        const cred = EmailAuthProvider.credential(email.trim(), password);
        const result = await linkWithCredential(auth.currentUser, cred);
        await sendEmailVerification(result.user);
        setUser(mapFirebaseUser(result.user));
        await writeAuditEvent(result.user.uid, null, {
          eventType: 'ACCOUNT_LINKED',
          actorRole: 'citizen',
          assessmentSource: 'system',
          consentGranted: true,
          summary: 'Linked guest session to email credential and sent verification email',
        });
      } catch (err) {
        const friendly = mapFirebaseAuthError(err);
        setAuthError(friendly);
        throw new Error(friendly);
      }
    },
    [emulatorToken, user, writeAuditEvent]
  );

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    if (IS_LOCAL_EMULATOR) {
      writeStoredEmulatorSession(null);
      setEmulatorToken(null);
      setUser(null);
      setRole('citizen');
      setReviewerRequest(null);
      return;
    }
    await signOut(auth);
    setRole('citizen');
    setReviewerRequest(null);
  }, []);

  const exportUserDataJson = useCallback(async () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      account: user
        ? {
            uid: user.uid,
            displayName: user.displayName,
            email: user.email,
            isAnonymous: user.isAnonymous,
            role: effectiveRole,
          }
        : null,
      language,
      analyses: history,
      consents,
      reviewCases,
      auditLogs,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `parakh-data-export-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);

    if (user) {
      await writeAuditEvent(user.uid, emulatorToken, {
        eventType: 'DATA_EXPORTED',
        actorRole: effectiveRole === 'admin' ? 'admin' : effectiveRole === 'reviewer' ? 'reviewer' : 'citizen',
        assessmentSource: 'system',
        consentGranted: true,
        summary: `Exported ${history.length} analysis records and ${consents.length} consent records as JSON`,
      });
    }
  }, [auditLogs, consents, effectiveRole, emulatorToken, history, language, reviewCases, user, writeAuditEvent]);

  const deleteUserAccount = useCallback(async () => {
    setAuthError(null);
    if (IS_LOCAL_EMULATOR && emulatorToken) {
      const res = await fetch('/api/emulator/auth/account', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${emulatorToken}` },
      });
      if (!res.ok) {
        throw new Error('Could not delete emulator account right now.');
      }
      clearAllLocalRecords();
      writeStoredEmulatorSession(null);
      transientResultsRef.current.clear();
      pendingEvidenceRef.current.clear();
      setEmulatorToken(null);
      setUser(null);
      setRole('citizen');
      setReviewerRequest(null);
      setHistory([]);
      setConsents([]);
      setOfflineQueue([]);
      setReviewCases([]);
      setAuditLogs([]);
      return;
    }

    const current = auth.currentUser;
    if (!current) return;

    await deleteAllUserFirestoreData(current.uid);
    try {
      await deleteUser(current);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code ?? '')
          : '';
      if (code === 'auth/requires-recent-login' && !current.isAnonymous) {
        await reauthenticateWithPopup(current, googleProvider);
        await deleteUser(current);
      } else {
        const friendly = mapFirebaseAuthError(err);
        setAuthError(friendly);
        throw new Error(friendly);
      }
    }

    clearAllLocalRecords();
    transientResultsRef.current.clear();
    pendingEvidenceRef.current.clear();
    setUser(null);
    setRole('citizen');
    setReviewerRequest(null);
    setHistory([]);
    setConsents([]);
    setOfflineQueue([]);
    setReviewCases([]);
    setAuditLogs([]);
  }, [emulatorToken]);

  const submitReviewerAccessRequest = useCallback(
    async (input: {
      name: string;
      organisation: string;
      reason: string;
    }): Promise<ReviewerRequestRecord> => {
      if (!user || !isVerifiedCitizen) {
        throw new Error('Please sign in with a verified Google or email account first.');
      }

      if (IS_LOCAL_EMULATOR && emulatorToken) {
        const res = await fetch('/api/emulator/reviewer-requests', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${emulatorToken}`,
          },
          body: JSON.stringify(input),
        });
        const data = (await res.json()) as { request?: ReviewerRequestRecord; error?: string };
        if (!res.ok || !data.request) {
          throw new Error(data.error || 'Could not submit reviewer access request.');
        }
        setReviewerRequest(data.request);
        return data.request;
      }

      const created = await createReviewerRequestInFirestore({
        uid: user.uid,
        name: input.name,
        email: user.email || '',
        organisation: input.organisation,
        reason: input.reason,
      });
      setReviewerRequest(created);
      return created;
    },
    [emulatorToken, isVerifiedCitizen, user]
  );

  // --- Analysis & Evidence Persistence ---

  const getResultById = useCallback(
    (id: string): ScamAnalysisResult | undefined => {
      return transientResultsRef.current.get(id) ?? history.find((item) => item.id === id);
    },
    [history]
  );

  const getPendingEvidenceBlob = useCallback((analysisId: string): Blob | undefined => {
    return pendingEvidenceRef.current.get(analysisId);
  }, []);

  const recordAnalysisResult = useCallback(
    async (
      result: ScamAnalysisResult,
      options?: { actorRole?: 'citizen' | 'helper'; pendingEvidenceBlob?: Blob }
    ): Promise<ScamAnalysisResult> => {
      transientResultsRef.current.set(result.id, result);
      if (options?.pendingEvidenceBlob) {
        pendingEvidenceRef.current.set(result.id, options.pendingEvidenceBlob);
      }

      const actorRole = options?.actorRole ?? 'citizen';
      const consent = result.consentSnapshot;

      if (consent.allowStorage) {
        if (IS_LOCAL_EMULATOR && user && emulatorToken) {
          await fetch('/api/emulator/analyses', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${emulatorToken}`,
            },
            body: JSON.stringify(result),
          });
          const consentId = `con_${Date.now().toString(36)}`;
          const now = new Date().toISOString();
          await fetch('/api/emulator/consents', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${emulatorToken}`,
            },
            body: JSON.stringify({
              id: consentId,
              inputType: result.inputType,
              language: result.language,
              allowExternalAi: consent.allowExternalAi,
              allowStorage: true,
              allowHumanReview: consent.allowHumanReview,
              policyVersion: consent.policyVersion,
              createdAt: now,
            }),
          });
          await writeAuditEvent(user.uid, emulatorToken, {
            eventType: 'SCAM_CHECK',
            actorRole,
            assessmentSource: result.assessmentSource,
            consentGranted: true,
            summary: `Checked ${result.inputType} (${result.language.toUpperCase()}) -> ${result.verdict}`,
          });
          setHistory((prev) => [result, ...prev.filter((r) => r.id !== result.id)]);
          setConsents((prev) => [
            {
              id: consentId,
              ownerId: user.uid,
              consentExternalAi: consent.allowExternalAi,
              consentStorage: true,
              consentHumanReview: consent.allowHumanReview,
              policyVersion: consent.policyVersion,
              inputType: result.inputType,
              language: result.language,
              createdAt: now,
            },
            ...prev,
          ]);
        } else if (!IS_LOCAL_EMULATOR && user) {
          try {
            await persistAnalysisToFirestore(user.uid, result);
            const consentRec = await persistConsentToFirestore(
              user.uid,
              consent,
              result.inputType,
              result.language
            );
            await writeAuditEvent(user.uid, null, {
              eventType: 'SCAM_CHECK',
              actorRole,
              assessmentSource: result.assessmentSource,
              consentGranted: true,
              summary: `Checked ${result.inputType} (${result.language.toUpperCase()}) -> ${result.verdict}`,
            });
            setHistory((prev) => [result, ...prev.filter((r) => r.id !== result.id)]);
            setConsents((prev) => [consentRec, ...prev]);
          } catch (err) {
            console.error('Firestore write failed, falling back to device-local consented store:', err);
            saveLocalConsentedAnalysis(result);
            setHistory((prev) => [result, ...prev.filter((r) => r.id !== result.id)]);
          }
        } else {
          saveLocalConsentedAnalysis(result);
          const localConsent: StoredConsentRecord = {
            id: `con_${Date.now().toString(36)}`,
            ownerId: 'local_device',
            consentExternalAi: consent.allowExternalAi,
            consentStorage: true,
            consentHumanReview: consent.allowHumanReview,
            policyVersion: consent.policyVersion,
            inputType: result.inputType,
            language: result.language,
            createdAt: new Date().toISOString(),
          };
          saveLocalConsent(localConsent);
          const localAudit: StoredAuditLog = {
            id: `aud_${Date.now().toString(36)}`,
            ownerId: 'local_device',
            eventType: 'SCAM_CHECK',
            actorRole,
            assessmentSource: result.assessmentSource,
            consentGranted: true,
            summary: `Checked ${result.inputType} (${result.language.toUpperCase()}) -> ${result.verdict}`,
            createdAt: new Date().toISOString(),
          };
          saveLocalAuditLog(localAudit);
          setHistory((prev) => [result, ...prev.filter((r) => r.id !== result.id)]);
          setConsents((prev) => [localConsent, ...prev]);
          setAuditLogs((prev) => [localAudit, ...prev]);
        }
      }

      return result;
    },
    [emulatorToken, user, writeAuditEvent]
  );

  const runScamCheck = useCallback(
    async (params: {
      message: string;
      inputType: InputType;
      language: LanguageCode;
      consent: ConsentOptions;
      actorRole?: 'citizen' | 'helper';
    }): Promise<ScamAnalysisResult> => {
      const result = await analyzeMessageRequest(
        {
          message: params.message,
          inputType: params.inputType,
          language: params.language,
          consent: params.consent,
          actorRole: params.actorRole ?? 'citizen',
        },
        isOnline
      );
      return recordAnalysisResult(result, { actorRole: params.actorRole });
    },
    [isOnline, recordAnalysisResult]
  );

  const enqueueOfflineCheck = useCallback(
    (params: { message: string; inputType: InputType; language: LanguageCode }): OfflineQueueItem => {
      const masking = maskSensitiveData(params.message.trim());
      const localPreview = runRuleBasedAnalysis({
        message: params.message.trim(),
        inputType: params.inputType,
        language: params.language,
        consent: {
          allowExternalAi: false,
          allowStorage: false,
          allowHumanReview: false,
          policyVersion: 'v1.0',
        },
        assessmentSource: 'offline_rules',
      });

      const item: OfflineQueueItem = {
        id: `off_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        maskedText: masking.maskedText.slice(0, 2500),
        inputType: params.inputType,
        language: params.language,
        localPreviewVerdict: localPreview.verdict,
        localPreviewScore: localPreview.riskScore,
        redactions: masking.redactions,
        createdAt: new Date().toISOString(),
      };

      setOfflineQueue((prev) => {
        const next = [item, ...prev];
        saveOfflineQueue(next);
        return next;
      });

      return item;
    },
    []
  );

  const removeOfflineQueueItem = useCallback((id: string) => {
    setOfflineQueue((prev) => {
      const next = prev.filter((item) => item.id !== id);
      saveOfflineQueue(next);
      return next;
    });
  }, []);

  const submitOfflineQueueItemWithConsent = useCallback(
    async (item: OfflineQueueItem, allowExternalAi: boolean): Promise<ScamAnalysisResult> => {
      const result = await runScamCheck({
        message: item.maskedText,
        inputType: item.inputType,
        language: item.language,
        consent: {
          allowExternalAi,
          allowStorage: true,
          allowHumanReview: false,
          policyVersion: 'v1.0',
        },
        actorRole: 'citizen',
      });
      removeOfflineQueueItem(item.id);
      return result;
    },
    [removeOfflineQueueItem, runScamCheck]
  );

  const blobToDataUrl = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read image blob.'));
      reader.readAsDataURL(blob);
    });

  const submitHumanReviewCase = useCallback(
    async (
      result: ScamAnalysisResult,
      options?: { shareEvidenceBlob?: Blob }
    ): Promise<StoredReviewCase> => {
      if (!user || !isVerifiedCitizen) {
        throw new Error(
          'Please sign in with a verified Google or verified email account to ask a real human reviewer.'
        );
      }

      const caseId = `rev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const blobToUpload =
        options?.shareEvidenceBlob ?? pendingEvidenceRef.current.get(result.id);

      let evidencePath: string | undefined;

      if (IS_LOCAL_EMULATOR && emulatorToken) {
        if (blobToUpload) {
          const dataUrl = await blobToDataUrl(blobToUpload);
          const upRes = await fetch('/api/emulator/evidence', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${emulatorToken}`,
            },
            body: JSON.stringify({
              caseId,
              imageBase64: dataUrl,
              mimeType: blobToUpload.type || 'image/webp',
            }),
          });
          if (upRes.ok) {
            const upData = (await upRes.json()) as { evidencePath?: string };
            evidencePath = upData.evidencePath;
          }
        }

        const res = await fetch('/api/emulator/review-cases', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${emulatorToken}`,
          },
          body: JSON.stringify({
            id: caseId,
            analysisId: result.id,
            maskedText: result.maskedText,
            inputType: result.inputType,
            language: result.language,
            aiVerdict: result.verdict,
            riskScore: result.riskScore,
            consentHumanReview: true,
            evidencePath,
          }),
        });
        const data = (await res.json()) as { reviewCase?: ReviewCaseRecord; error?: string };
        if (!res.ok || !data.reviewCase) {
          throw new Error(data.error || 'Could not submit human review case.');
        }

        await writeAuditEvent(user.uid, emulatorToken, {
          eventType: 'REVIEW_SUBMITTED',
          actorRole: 'citizen',
          assessmentSource: result.assessmentSource,
          consentGranted: true,
          summary: `Consented human review requested for ${result.verdict} (${result.inputType})`,
        });

        const stored = mapEmulatorReviewCaseToStored(data.reviewCase);
        setReviewCases((prev) => [stored, ...prev.filter((c) => c.id !== stored.id)]);
        return stored;
      }

      if (blobToUpload) {
        try {
          evidencePath = await uploadEvidenceToStorage(user.uid, caseId, blobToUpload);
        } catch {
          // Proceed without failing the review request if Storage is not yet enabled
        }
      }

      const rev = await createReviewCaseInFirestore(user.uid, result, { caseId, evidencePath });
      await writeAuditEvent(user.uid, null, {
        eventType: 'REVIEW_SUBMITTED',
        actorRole: 'citizen',
        assessmentSource: result.assessmentSource,
        consentGranted: true,
        summary: `Consented human review requested for ${result.verdict} (${result.inputType})`,
      });
      setReviewCases((prev) => [rev, ...prev.filter((c) => c.id !== rev.id)]);
      return rev;
    },
    [emulatorToken, isVerifiedCitizen, user, writeAuditEvent]
  );

  const updateReviewCaseDecision = useCallback(
    async (
      caseId: string,
      decision: {
        status: ReviewCaseStatus;
        notes: string;
        humanVerdict: Verdict;
        agreesWithAi: boolean;
      }
    ) => {
      if (!user || !isReviewer) {
        throw new Error('Verified human reviewer role is required to save a review decision.');
      }

      if (IS_LOCAL_EMULATOR && emulatorToken) {
        const res = await fetch(`/api/emulator/review-cases/${encodeURIComponent(caseId)}/decision`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${emulatorToken}`,
          },
          body: JSON.stringify({
            status: decision.status,
            reviewerNotes: decision.notes,
            humanVerdict: decision.humanVerdict,
            agreesWithAi: decision.agreesWithAi,
          }),
        });
        const data = (await res.json()) as { reviewCase?: ReviewCaseRecord; error?: string };
        if (!res.ok || !data.reviewCase) {
          throw new Error(data.error || 'Could not save review decision.');
        }
        const stored = mapEmulatorReviewCaseToStored(data.reviewCase);
        setReviewCases((prev) => [stored, ...prev.filter((c) => c.id !== stored.id)]);
        return;
      }

      // Fresh re-authentication on sensitive reviewer decision in production Firebase mode
      if (auth.currentUser && auth.currentUser.providerData.some((p) => p.providerId === 'google.com')) {
        try {
          await reauthenticateWithPopup(auth.currentUser, googleProvider);
        } catch (err) {
          const code =
            typeof err === 'object' && err !== null && 'code' in err
              ? String((err as { code?: string }).code ?? '')
              : '';
          if (code === 'auth/popup-closed-by-user') {
            throw new Error('Re-authentication was cancelled. Please confirm your sign-in to save your review decision.');
          }
        }
      }

      const reviewerLabel = user.email || user.uid;
      const reviewerName = user.displayName || user.email || 'Verified Reviewer';
      await updateReviewCaseInFirestore(caseId, {
        status: decision.status,
        reviewerNotes: decision.notes,
        reviewedBy: reviewerLabel,
        humanVerdict: decision.humanVerdict,
        agreesWithAi: decision.agreesWithAi,
        reviewedByName: reviewerName,
        reviewedByPhoto: user.photoURL || undefined,
      });

      await writeAuditEvent(user.uid, null, {
        eventType: 'REVIEW_DECISION',
        actorRole: isAdmin ? 'admin' : 'reviewer',
        assessmentSource: 'system',
        consentGranted: true,
        summary: `Verified reviewer ${decision.agreesWithAi ? 'confirmed AI' : `overrode to ${decision.humanVerdict}`} (${decision.status}) on case ${caseId.slice(0, 12)}`,
      });

      setReviewCases((prev) =>
        prev.map((c) =>
          c.id === caseId
            ? {
                ...c,
                status: decision.status,
                reviewerNotes: decision.notes,
                reviewedBy: reviewerLabel,
                humanVerdict: decision.humanVerdict,
                agreesWithAi: decision.agreesWithAi,
                reviewedByName: reviewerName,
                reviewedByPhoto: user.photoURL || undefined,
                updatedAt: new Date().toISOString(),
              }
            : c
        )
      );
    },
    [emulatorToken, isAdmin, isReviewer, user, writeAuditEvent]
  );

  const subscribeToReviewCase = useCallback(
    (caseId: string, onUpdate: (reviewCase: StoredReviewCase | null) => void): (() => void) => {
      if (IS_LOCAL_EMULATOR) {
        const set = emulatorSseListenersRef.current.get(caseId) ?? new Set();
        set.add(onUpdate);
        emulatorSseListenersRef.current.set(caseId, set);
        // Also fetch latest immediately
        if (emulatorToken) {
          void fetch(`/api/emulator/review-cases/${encodeURIComponent(caseId)}`, {
            headers: { Authorization: `Bearer ${emulatorToken}` },
          })
            .then(async (res) => {
              if (!res.ok) return;
              const data = (await res.json()) as { reviewCase?: ReviewCaseRecord };
              if (data.reviewCase) onUpdate(mapEmulatorReviewCaseToStored(data.reviewCase));
            })
            .catch(() => {});
        }
        return () => {
          const cur = emulatorSseListenersRef.current.get(caseId);
          if (cur) {
            cur.delete(onUpdate);
            if (cur.size === 0) emulatorSseListenersRef.current.delete(caseId);
          }
        };
      }

      return subscribeToReviewCaseInFirestore(caseId, (rc) => {
        if (rc) {
          setReviewCases((prev) => [rc, ...prev.filter((c) => c.id !== rc.id)]);
        }
        onUpdate(rc);
      });
    },
    [emulatorToken]
  );

  const deleteAllHistory = useCallback(async () => {
    if (!IS_LOCAL_EMULATOR && user) {
      await deleteAllUserFirestoreData(user.uid);
    }
    clearAllLocalRecords();
    transientResultsRef.current.clear();
    pendingEvidenceRef.current.clear();
    setHistory([]);
    setConsents([]);
    setOfflineQueue([]);
    setReviewCases([]);
    setAuditLogs([]);
  }, [user]);

  return (
    <AppContext.Provider
      value={{
        language,
        setLanguage,
        t,
        isOnline,
        isLocalEmulator: IS_LOCAL_EMULATOR,
        user,
        authReady,
        role: effectiveRole,
        isReviewer,
        isAdmin,
        isGuest,
        isVerifiedCitizen,
        authError,
        clearAuthError,
        getAuthToken,
        refreshUserRole,
        signInWithGoogle,
        signInAsGuest,
        linkGuestToGoogle,
        linkGuestToEmail,
        signOutUser,
        exportUserDataJson,
        deleteUserAccount,
        reviewerRequest,
        submitReviewerAccessRequest,
        history,
        consents,
        offlineQueue,
        reviewCases,
        auditLogs,
        health,
        dataLoading,
        persistenceNotice,
        getResultById,
        recordAnalysisResult,
        getPendingEvidenceBlob,
        runScamCheck,
        enqueueOfflineCheck,
        removeOfflineQueueItem,
        submitOfflineQueueItemWithConsent,
        submitHumanReviewCase,
        updateReviewCaseDecision,
        subscribeToReviewCase,
        refreshReviewerQueue,
        deleteAllHistory,
        refreshHealth,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
