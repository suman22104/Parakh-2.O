import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Award,
  BadgeCheck,
  CheckCircle2,
  Download,
  Flame,
  Link2,
  Loader2,
  LogIn,
  LogOut,
  Mail,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { computeSafetyProgress } from '../../../shared/trustScore';
import { LanguageSelector } from '../components/LanguageSelector';
import { useApp } from '../contexts/AppContext';
import { recordAccountAuditLog } from '../services/api';

export const AccountPage: React.FC = () => {
  const {
    t,
    user,
    authReady,
    role,
    isReviewer,
    isAdmin,
    isGuest,
    isVerifiedCitizen,
    isLocalEmulator,
    authError,
    clearAuthError,
    history,
    consents,
    reviewerRequest,
    signInWithGoogle,
    signInAsGuest,
    linkGuestToGoogle,
    linkGuestToEmail,
    signOutUser,
    refreshUserRole,
    getAuthToken,
    exportUserDataJson,
    deleteUserAccount,
    submitReviewerAccessRequest,
  } = useApp();

  // Emulator identity switcher fields (non-production local emulator only)
  const [emuEmail, setEmuEmail] = useState('citizen@parakh.local');
  const [emuName, setEmuName] = useState('Asha Citizen');

  // Guest -> link email form
  const [linkEmail, setLinkEmail] = useState('');
  const [linkPassword, setLinkPassword] = useState('');
  const [linkEmailSent, setLinkEmailSent] = useState(false);

  // Reviewer request form
  const [reqName, setReqName] = useState(user?.displayName || '');
  const [reqOrg, setReqOrg] = useState('');
  const [reqReason, setReqReason] = useState('');
  const [reqSubmitting, setReqSubmitting] = useState(false);
  const [reqMessage, setReqMessage] = useState<string | null>(null);
  const [reqError, setReqError] = useState<string | null>(null);

  // Action states
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [avatarError, setAvatarError] = useState(false);

  useEffect(() => {
    setAvatarError(false);
  }, [user?.photoURL]);

  useEffect(() => {
    setConfirmDeleteOpen(false);
    setReqError(null);
    setReqMessage(null);
  }, [user?.uid]);

  useEffect(() => {
    if (user?.displayName && !reqName) {
      setReqName(user.displayName);
    }
  }, [reqName, user?.displayName]);

  const progress = computeSafetyProgress(history);

  const roleLabel = isGuest
    ? t.roles.guest
    : role === 'admin'
      ? t.roles.admin
      : role === 'reviewer'
        ? t.roles.reviewer
        : t.roles.citizen;

  const badgeLabel = (id: string) => {
    if (id === 'first_check') return t.account.badgeFirstCheck;
    if (id === 'scam_spotter') return t.account.badgeScamSpotter;
    if (id === 'qr_guardian') return t.account.badgeQrGuardian;
    if (id === 'screenshot_sleuth') return t.account.badgeScreenshotSleuth;
    return t.account.badgePrivacyFirst;
  };

  const handleGoogleSignIn = async () => {
    clearAuthError();
    setStatusMessage(null);
    setBusyAction('google');
    try {
      await signInWithGoogle(
        isLocalEmulator
          ? { email: emuEmail.trim() || 'citizen@parakh.local', displayName: emuName.trim() || 'Citizen User' }
          : undefined
      );
    } catch {
      // authError already set in context
    } finally {
      setBusyAction(null);
    }
  };

  const handleGuestSignIn = async () => {
    clearAuthError();
    setStatusMessage(null);
    setBusyAction('guest');
    try {
      await signInAsGuest();
    } catch {
      // authError already set
    } finally {
      setBusyAction(null);
    }
  };

  const handleLinkGoogle = async () => {
    clearAuthError();
    setStatusMessage(null);
    setBusyAction('link-google');
    try {
      await linkGuestToGoogle(
        isLocalEmulator
          ? {
              email: emuEmail.trim() || `upgraded_${Date.now().toString(36)}@parakh.local`,
              displayName: emuName.trim() || 'Upgraded Citizen',
            }
          : undefined
      );
      setStatusMessage('Guest account linked to Google. All your saved checks remain intact.');
    } catch {
      // authError already set
    } finally {
      setBusyAction(null);
    }
  };

  const handleLinkEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    setStatusMessage(null);
    setLinkEmailSent(false);
    if (!linkEmail.trim() || linkPassword.length < 6) {
      return;
    }
    setBusyAction('link-email');
    try {
      await linkGuestToEmail(linkEmail.trim(), linkPassword);
      setLinkEmailSent(true);
      setLinkEmail('');
      setLinkPassword('');
    } catch {
      // authError already set
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefreshRole = async () => {
    setBusyAction('refresh-role');
    setStatusMessage(null);
    try {
      const next = await refreshUserRole();
      setStatusMessage(`Account role refreshed: ${next.toUpperCase()}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSignOut = async () => {
    clearAuthError();
    setStatusMessage(null);
    setBusyAction('signout');
    try {
      await signOutUser();
      setConfirmDeleteOpen(false);
    } finally {
      setBusyAction(null);
    }
  };

  const handleExport = async () => {
    setBusyAction('export');
    setStatusMessage(null);
    try {
      const token = await getAuthToken();
      await exportUserDataJson();
      if (token) {
        await recordAccountAuditLog(
          'DATA_EXPORTED',
          `Exported ${history.length} analysis records and ${consents.length} consent records as JSON`,
          token
        );
      }
      setStatusMessage(t.account.exportSuccess);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteAccount = async () => {
    setBusyAction('delete');
    setStatusMessage(null);
    try {
      const token = await getAuthToken();
      if (token) {
        await recordAccountAuditLog(
          'ACCOUNT_DELETED',
          'User initiated permanent account and Parakh data deletion',
          token
        );
      }
      await deleteUserAccount();
      setConfirmDeleteOpen(false);
      setStatusMessage('Your account and saved Parakh records have been permanently deleted.');
    } catch {
      // authError already set
    } finally {
      setBusyAction(null);
    }
  };

  const handleSubmitReviewerRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setReqError(null);
    setReqMessage(null);
    if (!reqName.trim() || !reqOrg.trim() || !reqReason.trim()) {
      setReqError('Please fill in your full name, organisation, and reason.');
      return;
    }
    setReqSubmitting(true);
    try {
      await submitReviewerAccessRequest({
        name: reqName.trim(),
        organisation: reqOrg.trim(),
        reason: reqReason.trim(),
      });
      setReqMessage(t.account.requestPending);
    } catch (err) {
      setReqError(err instanceof Error ? err.message : 'Unable to submit reviewer request.');
    } finally {
      setReqSubmitting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <header className="pb-5 border-b border-[#DDD5C5] space-y-1.5">
        <h1 className="font-display text-2xl sm:text-4xl font-bold text-[#132A23] leading-tight">
          {t.account.title}
        </h1>
        <p className="text-sm sm:text-base text-[#57534E] max-w-2xl">{t.account.subtitle}</p>
      </header>

      {authError && (
        <div
          role="alert"
          data-testid="account-auth-error"
          className="rounded-xl bg-[#FDF1EE] border border-[#E6B8AA] px-4 py-3 text-sm font-medium text-[#9F2B11] flex items-start gap-2.5"
        >
          <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{authError}</span>
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          data-testid="account-status-banner"
          className="rounded-xl bg-[#EEF7F2] border border-[#B4D9C6] px-4 py-3 text-sm font-medium text-[#0E5A3E] flex items-center gap-2.5"
        >
          <CheckCircle2 className="w-5 h-5 shrink-0 text-[#0F6B4A]" aria-hidden="true" />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* Auth Hydration Transition State */}
      {!authReady ? (
        <section
          data-testid="account-auth-loading"
          aria-busy="true"
          className="ledger-elevated p-8 flex items-center justify-center gap-3 text-sm font-medium text-[#57534E]"
        >
          <Loader2 className="w-5 h-5 animate-spin text-[#132A23]" aria-hidden="true" />
          <span>Checking account sign-in status…</span>
        </section>
      ) : !user ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-7 ledger-elevated p-6 sm:p-8 space-y-5">
            <div className="space-y-1">
              <h2 className="font-display text-xl sm:text-2xl font-bold text-[#132A23]">
                {t.nav.signIn}
              </h2>
              <p className="text-sm text-[#57534E] leading-relaxed">{t.account.signedOutHint}</p>
            </div>

            {isLocalEmulator && (
              <div
                data-testid="emulator-identity-panel"
                className="rounded-xl border border-[#D4CBB8] bg-[#F7F3EA] p-4 space-y-3"
              >
                <p className="text-xs font-bold text-[#132A23]">
                  Local Emulator Sign-In Identity
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="emu-email-input" className="block text-xs font-semibold text-[#3F3A32]">
                      {t.account.emailLabel}
                    </label>
                    <input
                      id="emu-email-input"
                      data-testid="emulator-email-input"
                      type="email"
                      value={emuEmail}
                      onChange={(e) => setEmuEmail(e.target.value)}
                      className="w-full min-h-[40px] rounded-lg border border-[#CFC6B4] bg-white px-3 text-sm text-[#132A23]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="emu-name-input" className="block text-xs font-semibold text-[#3F3A32]">
                      {t.account.nameLabel}
                    </label>
                    <input
                      id="emu-name-input"
                      data-testid="emulator-name-input"
                      type="text"
                      value={emuName}
                      onChange={(e) => setEmuName(e.target.value)}
                      className="w-full min-h-[40px] rounded-lg border border-[#CFC6B4] bg-white px-3 text-sm text-[#132A23]"
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleGoogleSignIn()}
                data-testid="google-signin-btn"
                className="flex-1 inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-3 rounded-xl bg-[#132A23] text-[#FAF7F0] text-sm sm:text-base font-bold hover:bg-[#1C3D33] disabled:opacity-60 transition-colors"
              >
                {busyAction === 'google' ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <LogIn className="w-4 h-4" aria-hidden="true" />
                )}
                <span>{t.account.continueGoogle}</span>
              </button>

              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleGuestSignIn()}
                data-testid="guest-signin-btn"
                className="inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-3 rounded-xl border border-[#CFC6B4] bg-[#FFFDF8] text-[#132A23] text-sm font-semibold hover:bg-[#EFE9DC] disabled:opacity-60 transition-colors"
              >
                {busyAction === 'guest' ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <UserPlus className="w-4 h-4 text-[#C84620]" aria-hidden="true" />
                )}
                <span>{t.account.continueGuest}</span>
              </button>
            </div>
          </section>

          <aside className="lg:col-span-5 ledger-card p-6 space-y-4">
            <h2 className="text-base font-bold text-[#132A23] flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[#0F6B4A]" aria-hidden="true" />
              {t.account.languagePrefTitle}
            </h2>
            <LanguageSelector />
            <p className="text-xs text-[#57534E] leading-relaxed">
              You can use Parakh anonymously without an account. Sign in only if you want synced
              safety history, badges, or human scam review.
            </p>
          </aside>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Profile, Guest Linking, Reviewer Request */}
          <div className="lg:col-span-7 space-y-6">
            {/* Profile Card */}
            <section
              data-testid="account-profile-card"
              className="ledger-elevated p-6 space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-center gap-4 min-w-0">
                  {user.photoURL && !avatarError ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName || 'Account avatar'}
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarError(true)}
                      className="w-14 h-14 rounded-full object-cover bg-[#132A23] border border-[#DDD5C5] shrink-0"
                    />
                  ) : (
                    <span className="w-14 h-14 rounded-full bg-[#132A23] text-[#FAF7F0] text-xl font-bold flex items-center justify-center shrink-0">
                      {(user.displayName || user.email || 'G').slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-xl font-bold text-[#132A23] truncate">
                        {user.displayName || (isGuest ? t.roles.guest : 'Parakh User')}
                      </h2>
                      <span
                        data-testid="account-role-badge"
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-bold ${
                          isAdmin
                            ? 'bg-[#C84620] text-white'
                            : isReviewer
                              ? 'bg-[#1E4D3B] text-white'
                              : isGuest
                                ? 'bg-[#EFE9DC] text-[#57534E]'
                                : 'bg-[#EEF7F2] text-[#0F6B4A]'
                        }`}
                      >
                        {isReviewer && <BadgeCheck className="w-3.5 h-3.5" aria-hidden="true" />}
                        {roleLabel}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-[#57534E] font-mono truncate">
                      {user.email || `Guest UID: ${user.uid}`}
                    </p>
                    {!isGuest && (
                      <p className="text-xs text-[#0F6B4A] font-medium">
                        {user.emailVerified
                          ? 'Verified email account'
                          : 'Email verification pending — check your inbox'}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleRefreshRole()}
                    data-testid="refresh-role-btn"
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-lg border border-[#CFC6B4] bg-[#FFFDF8] text-xs font-semibold text-[#132A23] hover:bg-[#EFE9DC]"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${busyAction === 'refresh-role' ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    {t.account.refreshRoleBtn}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleSignOut()}
                    data-testid="account-signout-btn"
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg border border-[#CFC6B4] bg-[#FFFDF8] text-xs font-semibold text-[#132A23] hover:bg-[#EFE9DC] disabled:opacity-60"
                  >
                    {busyAction === 'signout' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C84620]" aria-hidden="true" />
                    ) : (
                      <LogOut className="w-3.5 h-3.5 text-[#C84620]" aria-hidden="true" />
                    )}
                    {t.nav.signOut}
                  </button>
                </div>
              </div>

              <div className="pt-4 border-t border-[#E6DFD0] flex flex-wrap items-center justify-between gap-3 text-xs text-[#57534E]">
                <span>
                  Saved checks: <strong className="font-mono text-[#132A23]">{history.length}</strong>{' '}
                  · Consents: <strong className="font-mono text-[#132A23]">{consents.length}</strong>
                </span>
                <div className="flex items-center gap-3">
                  <Link to="/dashboard" className="font-bold text-[#132A23] hover:text-[#C84620] underline">
                    {t.nav.dashboard} →
                  </Link>
                  {isReviewer && (
                    <Link to="/reviewer" className="font-bold text-[#0F6B4A] hover:underline">
                      {t.nav.reviewer} →
                    </Link>
                  )}
                </div>
              </div>
            </section>

            {/* Guest Upgrade / Account Linking Panel */}
            {isGuest && (
              <section
                data-testid="guest-upgrade-card"
                className="ledger-card p-6 space-y-5 border-2 border-[#E5C98B] bg-[#FFFDF8]"
              >
                <div className="space-y-1">
                  <h2 className="font-display text-lg font-bold text-[#132A23] flex items-center gap-2">
                    <Link2 className="w-5 h-5 text-[#C84620]" aria-hidden="true" />
                    {t.account.linkGoogle}
                  </h2>
                  <p className="text-xs sm:text-sm text-[#57534E] leading-relaxed">
                    {t.account.guestUpgradeHint}
                  </p>
                </div>

                {isLocalEmulator && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label htmlFor="emu-link-email" className="block text-xs font-semibold text-[#3F3A32]">
                        {t.account.emailLabel}
                      </label>
                      <input
                        id="emu-link-email"
                        data-testid="emulator-link-email-input"
                        type="email"
                        value={emuEmail}
                        onChange={(e) => setEmuEmail(e.target.value)}
                        className="w-full min-h-[40px] rounded-lg border border-[#CFC6B4] bg-white px-3 text-sm text-[#132A23]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="emu-link-name" className="block text-xs font-semibold text-[#3F3A32]">
                        {t.account.nameLabel}
                      </label>
                      <input
                        id="emu-link-name"
                        type="text"
                        value={emuName}
                        onChange={(e) => setEmuName(e.target.value)}
                        className="w-full min-h-[40px] rounded-lg border border-[#CFC6B4] bg-white px-3 text-sm text-[#132A23]"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleLinkGoogle()}
                  data-testid="link-google-btn"
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[46px] px-5 py-2.5 rounded-xl bg-[#132A23] text-white text-sm font-bold hover:bg-[#1E3F35] disabled:opacity-60"
                >
                  {busyAction === 'link-google' ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Link2 className="w-4 h-4" aria-hidden="true" />
                  )}
                  {t.account.linkGoogle}
                </button>

                <form
                  onSubmit={(e) => void handleLinkEmail(e)}
                  className="pt-4 border-t border-[#E6DFD0] space-y-3"
                >
                  <h3 className="text-sm font-bold text-[#132A23] flex items-center gap-2">
                    <Mail className="w-4 h-4 text-[#C84620]" aria-hidden="true" />
                    {t.account.linkEmailTitle}
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="email"
                      required
                      value={linkEmail}
                      onChange={(e) => setLinkEmail(e.target.value)}
                      placeholder={t.account.emailLabel}
                      className="min-h-[42px] rounded-lg border border-[#CFC6B4] bg-white px-3 text-sm text-[#132A23]"
                    />
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={linkPassword}
                      onChange={(e) => setLinkPassword(e.target.value)}
                      placeholder={t.account.passwordLabel}
                      className="min-h-[42px] rounded-lg border border-[#CFC6B4] bg-white px-3 text-sm text-[#132A23]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busyAction !== null}
                    data-testid="link-email-btn"
                    className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 py-2 rounded-lg border border-[#132A23] bg-[#FFFDF8] text-[#132A23] text-xs sm:text-sm font-bold hover:bg-[#EFE9DC]"
                  >
                    {t.account.linkEmailBtn}
                  </button>
                  {linkEmailSent && (
                    <p className="text-xs font-semibold text-[#0F6B4A]">
                      {t.account.verifyEmailSent}
                    </p>
                  )}
                </form>
              </section>
            )}

            {/* Request Reviewer Access (Signed-in non-guest citizens) */}
            {isVerifiedCitizen && !isReviewer && (
              <section
                data-testid="reviewer-request-section"
                className="ledger-card p-6 space-y-4"
              >
                <div className="space-y-1">
                  <h2 className="font-display text-lg font-bold text-[#132A23] flex items-center gap-2">
                    <UserCheck className="w-5 h-5 text-[#C84620]" aria-hidden="true" />
                    {t.account.requestReviewerTitle}
                  </h2>
                  <p className="text-xs sm:text-sm text-[#57534E]">
                    {t.account.requestReviewerSubtitle}
                  </p>
                </div>

                {reviewerRequest ? (
                  <div
                    data-testid="reviewer-request-status"
                    className="rounded-xl bg-[#F7F3EA] border border-[#DDD5C5] p-4 space-y-2 text-sm"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#132A23]">{reviewerRequest.organisation}</span>
                      <span
                        className={`font-mono text-xs font-bold px-2.5 py-0.5 rounded-md ${
                          reviewerRequest.status === 'APPROVED'
                            ? 'bg-[#EEF7F2] text-[#0F6B4A]'
                            : reviewerRequest.status === 'REJECTED'
                              ? 'bg-[#FDF1EE] text-[#9F2B11]'
                              : 'bg-[#FEF3C7] text-[#92400E]'
                        }`}
                      >
                        {reviewerRequest.status}
                      </span>
                    </div>
                    <p className="text-xs text-[#57534E]">{reviewerRequest.reason}</p>
                    <p className="text-xs font-semibold text-[#132A23]">
                      {reviewerRequest.status === 'APPROVED'
                        ? t.account.requestApproved
                        : reviewerRequest.status === 'REJECTED'
                          ? t.account.requestRejected
                          : t.account.requestPending}
                    </p>
                  </div>
                ) : (
                  <form
                    data-testid="reviewer-request-form"
                    onSubmit={(e) => void handleSubmitReviewerRequest(e)}
                    className="space-y-3"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label htmlFor="req-name" className="block text-xs font-semibold text-[#132A23]">
                          {t.account.nameLabel}
                        </label>
                        <input
                          id="req-name"
                          data-testid="reviewer-req-name"
                          type="text"
                          required
                          value={reqName}
                          onChange={(e) => setReqName(e.target.value)}
                          className="w-full min-h-[42px] rounded-lg border border-[#CFC6B4] bg-white px-3 text-sm text-[#132A23]"
                        />
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="req-org" className="block text-xs font-semibold text-[#132A23]">
                          {t.account.orgLabel}
                        </label>
                        <input
                          id="req-org"
                          data-testid="reviewer-req-org"
                          type="text"
                          required
                          value={reqOrg}
                          onChange={(e) => setReqOrg(e.target.value)}
                          className="w-full min-h-[42px] rounded-lg border border-[#CFC6B4] bg-white px-3 text-sm text-[#132A23]"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="req-reason" className="block text-xs font-semibold text-[#132A23]">
                        {t.account.reasonLabel}
                      </label>
                      <textarea
                        id="req-reason"
                        data-testid="reviewer-req-reason"
                        rows={3}
                        required
                        maxLength={600}
                        value={reqReason}
                        onChange={(e) => setReqReason(e.target.value)}
                        className="w-full rounded-lg border border-[#CFC6B4] bg-white p-3 text-sm text-[#132A23]"
                      />
                    </div>

                    {reqError && (
                      <p role="alert" className="text-xs font-semibold text-[#9F2B11]">
                        {reqError}
                      </p>
                    )}
                    {reqMessage && (
                      <p role="status" className="text-xs font-semibold text-[#0F6B4A]">
                        {reqMessage}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={reqSubmitting}
                      data-testid="submit-reviewer-request-btn"
                      className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#C84620] text-white text-sm font-bold hover:bg-[#AD3A18] disabled:opacity-60"
                    >
                      {reqSubmitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                      {t.account.submitRequestBtn}
                    </button>
                  </form>
                )}
              </section>
            )}

            {/* Data Export & Account Deletion */}
            <section className="ledger-card p-6 space-y-4">
              <h2 className="font-display text-lg font-bold text-[#132A23]">
                {t.dashboard.privacyTitle}
              </h2>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleExport()}
                  data-testid="export-data-btn"
                  className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl border border-[#132A23] bg-[#FFFDF8] text-[#132A23] text-sm font-bold hover:bg-[#EFE9DC]"
                >
                  <Download className="w-4 h-4 text-[#0F6B4A]" aria-hidden="true" />
                  {t.account.exportDataBtn}
                </button>

                {!confirmDeleteOpen && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => setConfirmDeleteOpen(true)}
                    data-testid="delete-account-btn"
                    className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl border border-[#E6B8AA] bg-[#FDF1EE] text-[#9F2B11] text-sm font-bold hover:bg-[#FBE2DB]"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                    {t.account.deleteAccountBtn}
                  </button>
                )}
              </div>

              {confirmDeleteOpen && (
                <div
                  data-testid="delete-account-confirm-box"
                  className="rounded-xl border border-[#DC2626]/40 bg-[#FEF2F2] p-4 space-y-3 text-xs sm:text-sm text-[#991B1B]"
                >
                  <p className="font-semibold">{t.account.deleteAccountWarning}</p>
                  <div className="flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleDeleteAccount()}
                      data-testid="confirm-delete-account-btn"
                      className="inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-lg bg-[#B91C1C] text-white text-xs sm:text-sm font-bold hover:bg-[#991B1B]"
                    >
                      {busyAction === 'delete' && (
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      )}
                      {t.account.deleteAccountConfirm}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteOpen(false)}
                      className="min-h-[40px] px-4 py-2 rounded-lg border border-[#CFC6B4] bg-white text-[#132A23] text-xs sm:text-sm font-semibold"
                    >
                      {t.common.cancel}
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* Right Column: Safety Score, Streak, Badges & Language Pref */}
          <aside className="lg:col-span-5 space-y-6">
            <section
              data-testid="safety-progress-card"
              className="ledger-elevated p-6 space-y-5"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-lg font-bold text-[#132A23] flex items-center gap-2">
                  <Award className="w-5 h-5 text-[#C84620]" aria-hidden="true" />
                  {t.account.safetyScoreTitle}
                </h2>
                <span className="inline-flex items-center gap-1 font-mono text-xs font-bold text-[#C84620] bg-[#FFF5F0] px-2.5 py-1 rounded-lg border border-[#F5C5B2]">
                  <Flame className="w-3.5 h-3.5" aria-hidden="true" />
                  {progress.streakDays} {t.account.streakLabel}
                </span>
              </div>

              <div className="flex items-baseline gap-2">
                <span className="font-mono text-4xl font-extrabold text-[#132A23] tabular-nums">
                  {progress.safetyScore}
                </span>
                <span className="text-sm font-semibold text-[#57534E]">/ 100</span>
              </div>

              <div className="h-2.5 rounded-full bg-[#EFE9DC] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#0F6B4A] transition-all duration-300"
                  style={{ width: `${progress.safetyScore}%` }}
                />
              </div>

              <div className="space-y-2.5 pt-2 border-t border-[#E6DFD0]">
                <h3 className="text-xs font-bold text-[#57534E] uppercase tracking-wider">
                  {t.account.badgesTitle}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {progress.badges.map((badge) => (
                    <div
                      key={badge.id}
                      className={`rounded-xl border px-3 py-2.5 text-xs flex items-center gap-2 ${
                        badge.earned
                          ? 'bg-[#EEF7F2] border-[#B4D9C6] text-[#0E5A3E] font-bold'
                          : 'bg-[#F7F3EA] border-[#E6DFD0] text-[#78716C]'
                      }`}
                    >
                      <ShieldCheck
                        className={`w-4 h-4 shrink-0 ${
                          badge.earned ? 'text-[#0F6B4A]' : 'text-[#A8A29E]'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{badgeLabel(badge.id)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <section className="ledger-card p-6 space-y-3">
              <h2 className="text-base font-bold text-[#132A23]">
                {t.account.languagePrefTitle}
              </h2>
              <LanguageSelector />
            </section>
          </aside>
        </div>
      )}
    </div>
  );
};
