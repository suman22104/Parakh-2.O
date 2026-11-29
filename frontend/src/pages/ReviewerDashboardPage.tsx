import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  ClipboardList,
  Eye,
  Flag,
  Loader2,
  Lock,
  LogIn,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import type {
  ReviewCaseStatus,
  ReviewerRequestRecord,
  Verdict,
} from '../../../shared/types';
import { MaskedTextView } from '../components/MaskedTextView';
import { VerdictLabel } from '../components/VerdictBadge';
import { VerifiedReviewerBadge } from '../components/VerifiedReviewerBadge';
import { useApp } from '../contexts/AppContext';
import {
  approveReviewerRequestApi,
  confirmVpaReputationRequest,
  fetchAdminReviewerRequests,
  fetchEvidenceSignedUrl,
  rejectReviewerRequestApi,
} from '../services/api';

const STATUS_OPTIONS: ReviewCaseStatus[] = ['PENDING', 'REVIEWED', 'ESCALATED', 'CLOSED'];
const VERDICT_OPTIONS: Verdict[] = ['SCAM', 'SUSPICIOUS', 'UNCERTAIN', 'SAFE'];

export const ReviewerDashboardPage: React.FC = () => {
  const {
    t,
    user,
    authReady,
    role,
    isReviewer,
    isAdmin,
    reviewCases,
    auditLogs,
    signInWithGoogle,
    getAuthToken,
    updateReviewCaseDecision,
    refreshReviewerQueue,
  } = useApp();

  const [statusFilter, setStatusFilter] = useState<'ALL' | ReviewCaseStatus>('ALL');
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [draftStatus, setDraftStatus] = useState<ReviewCaseStatus>('REVIEWED');
  const [draftNotes, setDraftNotes] = useState('');
  const [decisionMode, setDecisionMode] = useState<'confirm' | 'override'>('confirm');
  const [overrideVerdict, setOverrideVerdict] = useState<Verdict>('SCAM');
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Evidence viewer state
  const [evidenceUrl, setEvidenceUrl] = useState<string | null>(null);
  const [loadingEvidence, setLoadingEvidence] = useState(false);

  // Admin reviewer requests state
  const [pendingRequests, setPendingRequests] = useState<ReviewerRequestRecord[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [requestActionId, setRequestActionId] = useState<string | null>(null);
  const [requestsFeedback, setRequestsFeedback] = useState<string | null>(null);

  // Reviewer VPA confirmation tool
  const [vpaInput, setVpaInput] = useState('');
  const [vpaConfirmBusy, setVpaConfirmBusy] = useState(false);
  const [vpaConfirmMsg, setVpaConfirmMsg] = useState<string | null>(null);
  const [vpaConfirmErr, setVpaConfirmErr] = useState<string | null>(null);

  // Strictly only cases with explicit consentHumanReview === true
  const consentedCases = useMemo(
    () => reviewCases.filter((c) => c.consentHumanReview === true),
    [reviewCases]
  );

  const filteredCases = useMemo(() => {
    if (statusFilter === 'ALL') return consentedCases;
    return consentedCases.filter((c) => c.status === statusFilter);
  }, [consentedCases, statusFilter]);

  const activeCase = useMemo(
    () => filteredCases.find((c) => c.id === selectedCaseId) ?? filteredCases[0] ?? null,
    [filteredCases, selectedCaseId]
  );

  useEffect(() => {
    if (!activeCase) return;
    setDraftStatus(activeCase.status === 'PENDING' ? 'REVIEWED' : activeCase.status);
    setDraftNotes(activeCase.reviewerNotes || '');
    setDecisionMode(activeCase.agreesWithAi === false ? 'override' : 'confirm');
    setOverrideVerdict(activeCase.humanVerdict || activeCase.verdict);
    setEvidenceUrl(null);
  }, [activeCase?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadAdminRequests = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingRequests(true);
    try {
      const token = await getAuthToken();
      if (!token) return;
      const list = await fetchAdminReviewerRequests(token);
      setPendingRequests(list);
    } catch {
      // non-fatal
    } finally {
      setLoadingRequests(false);
    }
  }, [getAuthToken, isAdmin]);

  useEffect(() => {
    if (isAdmin) {
      void loadAdminRequests();
    }
  }, [isAdmin, loadAdminRequests]);

  const handleSelectCase = (caseId: string) => {
    setSelectedCaseId(caseId);
    setToast(null);
    setErrorMsg(null);
    setEvidenceUrl(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCase) return;
    setSaving(true);
    setToast(null);
    setErrorMsg(null);
    try {
      const agreesWithAi = decisionMode === 'confirm';
      const humanVerdict: Verdict = agreesWithAi ? activeCase.verdict : overrideVerdict;
      await updateReviewCaseDecision(activeCase.id, {
        status: draftStatus,
        notes: draftNotes.trim(),
        humanVerdict,
        agreesWithAi,
      });
      setToast(t.reviewer.savedToast);
      await refreshReviewerQueue();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save review update.');
    } finally {
      setSaving(false);
    }
  };

  const handleViewEvidence = async () => {
    if (!activeCase?.evidencePath) return;
    setLoadingEvidence(true);
    setErrorMsg(null);
    try {
      const token = await getAuthToken();
      if (!token) throw new Error('Authentication required to view evidence.');
      const res = await fetchEvidenceSignedUrl(activeCase.id, token);
      setEvidenceUrl(res.url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t.humanReview.evidenceUnavailable);
    } finally {
      setLoadingEvidence(false);
    }
  };

  const handleApproveRequest = async (uid: string) => {
    setRequestActionId(uid);
    setRequestsFeedback(null);
    try {
      const token = await getAuthToken();
      if (!token) return;
      await approveReviewerRequestApi(uid, token);
      setRequestsFeedback('Reviewer access approved and custom role claim granted.');
      await loadAdminRequests();
    } catch (err) {
      setRequestsFeedback(err instanceof Error ? err.message : 'Could not approve request.');
    } finally {
      setRequestActionId(null);
    }
  };

  const handleRejectRequest = async (uid: string) => {
    setRequestActionId(uid);
    setRequestsFeedback(null);
    try {
      const token = await getAuthToken();
      if (!token) return;
      await rejectReviewerRequestApi(uid, token);
      setRequestsFeedback('Reviewer request marked as rejected.');
      await loadAdminRequests();
    } catch (err) {
      setRequestsFeedback(err instanceof Error ? err.message : 'Could not reject request.');
    } finally {
      setRequestActionId(null);
    }
  };

  const handleConfirmVpa = async (status: 'confirmed_scam' | 'verified_genuine') => {
    setVpaConfirmMsg(null);
    setVpaConfirmErr(null);
    const trimmed = vpaInput.trim();
    if (!trimmed.includes('@')) {
      setVpaConfirmErr('Enter a valid UPI ID (example: shop@okaxis).');
      return;
    }
    setVpaConfirmBusy(true);
    try {
      const token = await getAuthToken();
      if (!token) throw new Error('Sign in as a reviewer first.');
      const updated = await confirmVpaReputationRequest(trimmed, status, token);
      setVpaConfirmMsg(
        `Updated hashed VPA reputation to ${updated.status.replace('_', ' ').toUpperCase()} (reports: ${updated.reportCount}).`
      );
      setVpaInput('');
    } catch (err) {
      setVpaConfirmErr(err instanceof Error ? err.message : 'Unable to update VPA reputation.');
    } finally {
      setVpaConfirmBusy(false);
    }
  };

  if (!authReady) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <section
          aria-busy="true"
          className="ledger-elevated p-8 flex items-center justify-center gap-3 text-sm font-medium text-[#526058]"
        >
          <Loader2 className="w-5 h-5 animate-spin text-[#132A23]" aria-hidden="true" />
          <span>Verifying reviewer permissions…</span>
        </section>
      </div>
    );
  }

  if (!user || !isReviewer) {
    const isNormalLoggedInUser = Boolean(user && !isReviewer);
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-6">
        <div className="space-y-1.5 border-b border-[#DDD5C5] pb-5">
          <div className="inline-flex items-center gap-2">
            <span className="h-[2px] w-5 bg-[#C84620]" aria-hidden="true" />
            <p className="text-xs font-bold text-[#C84620]">Human Oversight Desk</p>
          </div>
          <h1 className="font-display text-2xl sm:text-4xl font-bold text-[#132A23] leading-tight">
            {t.reviewer.title}
          </h1>
          <p className="text-sm sm:text-base text-[#526058] max-w-2xl">{t.reviewer.subtitle}</p>
        </div>

        <section
          data-testid={isNormalLoggedInUser ? 'reviewer-access-denied' : 'reviewer-signin-gate'}
          className="ledger-elevated p-6 sm:p-8 space-y-5"
        >
          <div className="flex items-start gap-3.5 text-[#132A23]">
            <span className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-[#FDF1EE] border border-[#E6B8AA] text-[#C84620] shrink-0">
              <Lock className="w-5 h-5" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <h2 className="font-display text-xl sm:text-2xl font-bold">
                {t.reviewer.accessRestrictedTitle}
              </h2>
              <p className="text-sm sm:text-base text-[#35443D] leading-relaxed max-w-2xl">
                {t.reviewer.accessRestrictedBody}
              </p>
            </div>
          </div>

          <p className="text-xs text-[#526058] pt-3 border-t border-[#DDD5C5]">
            {t.reviewer.noUnauthorizedNotice}
          </p>

          {isNormalLoggedInUser && user ? (
            <div className="space-y-4">
              <div className="rounded-xl bg-[#FDF1EE] border border-[#E6B8AA] px-4 py-3 text-xs sm:text-sm text-[#8F240D]">
                Access denied for{' '}
                <span className="font-mono font-semibold">{user.email || user.uid}</span> (account
                role: <span className="font-mono font-bold uppercase">{role}</span>). Standard
                citizen and guest accounts cannot open the Verified Reviewer console or view review
                queues.
              </div>
              <div className="flex flex-wrap gap-3">
                <Link
                  to="/dashboard"
                  className="inline-flex items-center justify-center gap-2 min-h-[46px] px-5 py-2.5 rounded-xl bg-[#132A23] text-[#FFFDF8] text-sm font-bold hover:bg-[#1E3B31]"
                >
                  {t.nav.dashboard}
                </Link>
                <Link
                  to="/account"
                  data-testid="request-reviewer-access-link"
                  className="inline-flex items-center justify-center gap-2 min-h-[46px] px-5 py-2.5 rounded-xl border border-[#CFC6B4] bg-[#FFFDF8] text-[#132A23] text-sm font-semibold hover:bg-[#EFE9DC]"
                >
                  <UserCheck className="w-4 h-4" aria-hidden="true" />
                  {t.humanReview.requestAccessLink}
                </Link>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-3 rounded-xl bg-[#132A23] text-[#FFFDF8] text-sm font-bold hover:bg-[#1E3B31] transition-colors duration-150"
              >
                <LogIn className="w-4 h-4" aria-hidden="true" />
                {t.reviewer.signInPrompt}
              </button>
              <Link
                to="/account"
                className="inline-flex items-center justify-center min-h-[48px] px-5 py-3 rounded-xl border border-[#CFC6B4] bg-[#FFFDF8] text-[#132A23] text-sm font-semibold hover:bg-[#EFE9DC]"
              >
                {t.nav.account}
              </Link>
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <div className="space-y-1.5 border-b border-[#DDD5C5] pb-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-[#0F6B4A] inline-flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            {t.reviewer.consentedOnlyBadge} · {user.email} ({role.toUpperCase()})
          </p>
          <VerifiedReviewerBadge
            reviewerName={user.displayName || user.email || undefined}
            reviewerPhoto={user.photoURL || undefined}
            compact
          />
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#132A23]">
          {t.reviewer.title}
        </h1>
        <p className="text-sm sm:text-base text-[#526058]">{t.reviewer.subtitle}</p>
      </div>

      <div className="rounded-xl bg-[#EFE9DC] border border-[#DDD5C5] px-4 py-3 text-xs text-[#35443D]">
        {t.reviewer.noUnauthorizedNotice}
      </div>

      {/* Admin-only Reviewer Access Requests Panel */}
      {isAdmin && (
        <section
          data-testid="admin-reviewer-requests-panel"
          className="ledger-elevated p-6 space-y-4 border-2 border-[#132A23]/15"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-[#132A23] flex items-center gap-2">
              <UserCheck className="w-5 h-5 text-[#C84620]" aria-hidden="true" />
              {t.humanReview.requestsPanelTitle}
            </h2>
            {loadingRequests && <Loader2 className="w-4 h-4 animate-spin text-[#57534E]" />}
          </div>

          {requestsFeedback && (
            <div
              role="status"
              className="rounded-lg bg-[#EEF7F2] border border-[#B4D9C6] px-3.5 py-2 text-xs font-semibold text-[#0E5A3E]"
            >
              {requestsFeedback}
            </div>
          )}

          {pendingRequests.length === 0 ? (
            <p className="text-sm text-[#57534E]">{t.humanReview.noRequestsText}</p>
          ) : (
            <div className="divide-y divide-[#DDD5C5]">
              {pendingRequests.map((req) => (
                <div
                  key={req.uid}
                  data-testid={`reviewer-request-row-${req.uid}`}
                  className="py-3.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-[#132A23]">{req.name}</span>
                      <span className="text-xs font-mono text-[#57534E]">{req.email}</span>
                      <span
                        className={`font-mono text-[11px] font-bold px-2 py-0.5 rounded-md ${
                          req.status === 'APPROVED'
                            ? 'bg-[#EEF7F2] text-[#0F6B4A]'
                            : req.status === 'REJECTED'
                              ? 'bg-[#FDF1EE] text-[#9F2B11]'
                              : 'bg-[#FEF3C7] text-[#92400E]'
                        }`}
                      >
                        {req.status}
                      </span>
                    </div>
                    <p className="text-xs text-[#3F3A32] font-semibold">{req.organisation}</p>
                    <p className="text-xs text-[#57534E]">{req.reason}</p>
                  </div>

                  {req.status === 'PENDING' && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={requestActionId === req.uid}
                        onClick={() => void handleApproveRequest(req.uid)}
                        data-testid={`approve-request-btn-${req.uid}`}
                        className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg bg-[#0F6B4A] text-white text-xs font-bold hover:bg-[#0B5339] disabled:opacity-60"
                      >
                        <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                        {t.humanReview.approveBtn}
                      </button>
                      <button
                        type="button"
                        disabled={requestActionId === req.uid}
                        onClick={() => void handleRejectRequest(req.uid)}
                        data-testid={`reject-request-btn-${req.uid}`}
                        className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg border border-[#E6B8AA] bg-[#FDF1EE] text-[#9F2B11] text-xs font-bold hover:bg-[#FBE2DB] disabled:opacity-60"
                      >
                        <XCircle className="w-4 h-4" aria-hidden="true" />
                        {t.humanReview.rejectBtn}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Case Queue & Verified Decision Console */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Review Queue List */}
        <section className="lg:col-span-5 ledger-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-semibold text-[#132A23]">
              {t.reviewer.queueTitle}
            </h2>
            <span className="font-mono text-xs text-[#526058] tabular-nums">
              {filteredCases.length} cases
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#EFE9DC] border border-[#DDD5C5] rounded-xl max-w-full">
            {(['ALL', ...STATUS_OPTIONS] as const).map((st) => (
              <button
                key={st}
                type="button"
                aria-pressed={statusFilter === st}
                onClick={() => setStatusFilter(st)}
                className={`min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors duration-150 ${
                  statusFilter === st
                    ? 'bg-[#132A23] text-[#FFFDF8]'
                    : 'text-[#526058] hover:text-[#132A23]'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          {filteredCases.length === 0 ? (
            <p className="text-sm text-[#526058] py-8 text-center">{t.reviewer.emptyQueue}</p>
          ) : (
            <div className="divide-y divide-[#DDD5C5]">
              {filteredCases.map((c) => {
                const selected = activeCase?.id === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    data-testid={`review-case-item-${c.id}`}
                    onClick={() => handleSelectCase(c.id)}
                    className={`w-full text-left py-3.5 px-3 rounded-lg transition-colors space-y-1 ${
                      selected ? 'bg-[#EFE9DC]' : 'hover:bg-[#F7F3EA]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <VerdictLabel verdict={c.verdict} />
                      <span className="font-mono text-xs font-semibold text-[#526058]">
                        {c.status}
                      </span>
                    </div>
                    <p className="text-xs font-mono text-[#35443D] line-clamp-2">
                      {c.maskedExcerpt}
                    </p>
                    <p className="text-[11px] text-[#526058] font-mono tabular-nums">
                      Score {c.riskScore}/100 · {c.inputType} ·{' '}
                      {new Date(c.createdAt).toLocaleDateString()}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Case Detail & Decision Panel */}
        <section className="lg:col-span-7 ledger-elevated p-6 space-y-5">
          {!activeCase ? (
            <div className="py-12 text-center text-sm text-[#526058]">
              Select a consented case from the queue to review.
            </div>
          ) : (
            <form onSubmit={(e) => void handleSave(e)} className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DDD5C5] pb-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#57534E]">
                      {t.humanReview.aiSaidLabel}
                    </span>
                    <VerdictLabel verdict={activeCase.verdict} />
                  </div>
                  <p className="text-xs font-mono text-[#526058]">
                    Case {activeCase.id} · Score {activeCase.riskScore}/100 · Consent Verified
                  </p>
                </div>
                <span className="text-xs font-semibold text-[#0F6B4A]">
                  Explicit Human Review Consent: YES
                </span>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-[#132A23]">Masked Excerpt (No Raw PII)</p>
                <MaskedTextView text={activeCase.maskedExcerpt} />
              </div>

              {/* Consented Evidence Screenshot Viewer */}
              {activeCase.evidencePath && (
                <div className="rounded-xl border border-[#DDD5C5] bg-[#F7F3EA] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#132A23]">
                      User explicitly opted in to share stripped screenshot
                    </span>
                    <button
                      type="button"
                      disabled={loadingEvidence}
                      onClick={() => void handleViewEvidence()}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#132A23] text-white text-xs font-semibold hover:bg-[#1E3F35]"
                    >
                      {loadingEvidence ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {t.humanReview.viewEvidenceBtn}
                    </button>
                  </div>
                  {evidenceUrl && (
                    <img
                      src={evidenceUrl}
                      alt="Consented evidence screenshot"
                      className="max-h-72 rounded-lg border border-[#DDD5C5] object-contain"
                    />
                  )}
                </div>
              )}

              {/* Confirm AI vs Override Verdict */}
              <div className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    data-testid="reviewer-confirm-ai-btn"
                    onClick={() => setDecisionMode('confirm')}
                    className={`min-h-[44px] px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-bold transition-colors ${
                      decisionMode === 'confirm'
                        ? 'bg-[#0F6B4A] text-white border-[#0F6B4A]'
                        : 'bg-[#FFFDF8] text-[#132A23] border-[#CFC6B4] hover:bg-[#EFE9DC]'
                    }`}
                  >
                    {t.humanReview.confirmAiBtn} ({activeCase.verdict})
                  </button>
                  <button
                    type="button"
                    data-testid="reviewer-override-btn"
                    onClick={() => setDecisionMode('override')}
                    className={`min-h-[44px] px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-bold transition-colors ${
                      decisionMode === 'override'
                        ? 'bg-[#C84620] text-white border-[#C84620]'
                        : 'bg-[#FFFDF8] text-[#132A23] border-[#CFC6B4] hover:bg-[#EFE9DC]'
                    }`}
                  >
                    {t.humanReview.overrideVerdictBtn}
                  </button>
                </div>

                {decisionMode === 'override' && (
                  <div className="space-y-1">
                    <label
                      htmlFor="override-verdict-select"
                      className="block text-xs font-semibold text-[#132A23]"
                    >
                      {t.humanReview.overrideSelectLabel}
                    </label>
                    <select
                      id="override-verdict-select"
                      value={overrideVerdict}
                      onChange={(e) => setOverrideVerdict(e.target.value as Verdict)}
                      className="w-full min-h-[44px] rounded-xl border border-[#DDD5C5] bg-[#FFFDF8] px-3 text-sm text-[#132A23]"
                    >
                      {VERDICT_OPTIONS.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="reviewer-status-select"
                    className="block text-sm font-semibold text-[#132A23]"
                  >
                    {t.reviewer.caseStatusLabel}
                  </label>
                  <select
                    id="reviewer-status-select"
                    data-testid="reviewer-status-select"
                    value={draftStatus}
                    onChange={(e) => setDraftStatus(e.target.value as ReviewCaseStatus)}
                    className="w-full min-h-[44px] rounded-xl border border-[#DDD5C5] bg-[#FFFDF8] px-3 text-sm text-[#132A23] focus:outline-none focus:ring-2 focus:ring-[#C84620]"
                  >
                    {STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="reviewer-notes-textarea"
                  className="block text-sm font-semibold text-[#132A23]"
                >
                  {t.reviewer.notesLabel}
                </label>
                <textarea
                  id="reviewer-notes-textarea"
                  data-testid="reviewer-notes-textarea"
                  rows={4}
                  maxLength={2000}
                  value={draftNotes}
                  onChange={(e) => setDraftNotes(e.target.value)}
                  placeholder={t.reviewer.notesPlaceholder}
                  className="w-full rounded-xl border border-[#DDD5C5] bg-[#FFFDF8] p-3.5 text-sm text-[#132A23] focus:outline-none focus:ring-2 focus:ring-[#C84620]"
                />
              </div>

              {activeCase.reviewedByName && (
                <div className="pt-1">
                  <VerifiedReviewerBadge
                    reviewerName={activeCase.reviewedByName}
                    reviewerPhoto={activeCase.reviewedByPhoto}
                  />
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-xl bg-[#FDF2F0] border border-[#E5B4AA] px-4 py-2.5 text-xs text-[#9A251B]"
                >
                  {errorMsg}
                </div>
              )}

              {toast && (
                <div
                  role="status"
                  data-testid="reviewer-saved-toast"
                  className="rounded-xl bg-[#EEF6F1] border border-[#BBDAC9] px-4 py-2.5 text-xs font-medium text-[#0F6B4A] flex items-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{toast}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={saving}
                data-testid="save-review-decision-btn"
                className="w-full sm:w-auto inline-flex items-center justify-center min-h-[48px] px-6 py-3 rounded-xl bg-[#C84620] text-[#FFFDF8] text-sm font-bold hover:bg-[#AE3A18] disabled:opacity-60 transition-colors duration-150"
              >
                {saving ? 'Saving...' : t.reviewer.saveDecisionBtn}
              </button>
            </form>
          )}
        </section>
      </div>

      {/* Reviewer UPI VPA Reputation Confirmation Panel */}
      <section className="ledger-card p-6 space-y-4">
        <div className="flex items-center gap-2 text-[#132A23]">
          <Flag className="w-5 h-5 text-[#C84620]" aria-hidden="true" />
          <h2 className="font-display text-lg font-semibold">{t.humanReview.vpaConfirmTitle}</h2>
        </div>
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={vpaInput}
            onChange={(e) => setVpaInput(e.target.value)}
            placeholder={t.humanReview.vpaConfirmPlaceholder}
            className="flex-1 min-h-[44px] rounded-xl border border-[#DDD5C5] bg-[#FFFDF8] px-3.5 text-sm text-[#132A23]"
          />
          <button
            type="button"
            disabled={vpaConfirmBusy}
            onClick={() => void handleConfirmVpa('confirmed_scam')}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl bg-[#B91C1C] text-white text-xs sm:text-sm font-bold hover:bg-[#991B1B] disabled:opacity-60"
          >
            <ShieldAlert className="w-4 h-4" aria-hidden="true" />
            {t.humanReview.markScamBtn}
          </button>
          <button
            type="button"
            disabled={vpaConfirmBusy}
            onClick={() => void handleConfirmVpa('verified_genuine')}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl bg-[#0F6B4A] text-white text-xs sm:text-sm font-bold hover:bg-[#0B5339] disabled:opacity-60"
          >
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            {t.humanReview.markGenuineBtn}
          </button>
        </div>
        {vpaConfirmMsg && <p className="text-xs font-semibold text-[#0F6B4A]">{vpaConfirmMsg}</p>}
        {vpaConfirmErr && <p className="text-xs font-semibold text-[#9F2B11]">{vpaConfirmErr}</p>}
      </section>

      {/* Operational Audit Log */}
      <section className="ledger-card p-6 space-y-4">
        <div className="flex items-center gap-2 text-[#132A23]">
          <ClipboardList className="w-5 h-5 text-[#C84620]" aria-hidden="true" />
          <h2 className="font-display text-lg font-semibold">{t.reviewer.auditTitle}</h2>
        </div>

        {auditLogs.length === 0 ? (
          <p className="text-sm text-[#526058]">{t.reviewer.noAuditLogs}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-[#DDD5C5] text-[#526058]">
                  <th className="py-2.5 pr-4 font-semibold">Timestamp</th>
                  <th className="py-2.5 pr-4 font-semibold">Event</th>
                  <th className="py-2.5 pr-4 font-semibold">Actor</th>
                  <th className="py-2.5 pr-4 font-semibold">Source</th>
                  <th className="py-2.5 font-semibold">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDD5C5]">
                {auditLogs.slice(0, 25).map((log) => (
                  <tr key={log.id} className="hover:bg-[#F7F3EA]">
                    <td className="py-2.5 pr-4 font-mono text-xs text-[#526058] whitespace-nowrap tabular-nums">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs font-semibold text-[#132A23] whitespace-nowrap">
                      {log.eventType}
                    </td>
                    <td className="py-2.5 pr-4 text-[#35443D] whitespace-nowrap">
                      {log.actorRole}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-[#526058] whitespace-nowrap">
                      {log.assessmentSource}
                    </td>
                    <td className="py-2.5 text-[#35443D]">{log.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
