import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Flag,
  Landmark,
  Link2,
  Loader2,
  PhoneCall,
  QrCode,
  Radio,
  ShieldCheck,
  UserCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { LanguageCode, ReviewCaseStatus } from '../../../shared/types';
import { MaskedTextView } from '../components/MaskedTextView';
import { TrustScoreBreakdownCard } from '../components/TrustScoreBreakdownCard';
import { RiskMeterBar, VERDICT_STYLES } from '../components/VerdictBadge';
import { VerifiedReviewerBadge } from '../components/VerifiedReviewerBadge';
import { useApp } from '../contexts/AppContext';
import { useLocalizedResult } from '../hooks/useLocalizedResult';
import { useTextToSpeech } from '../hooks/useTextToSpeech';
import type { StoredReviewCase } from '../services/persistence';

const INTEROP_UI_COPY: Record<
  LanguageCode,
  {
    title: string;
    recognized: string;
    notRecognized: string;
    note: string;
  }
> = {
  en: {
    title: 'UPI Bank Handle & IFSC Interoperability Check',
    recognized: 'Recognized',
    notRecognized: 'Not recognized',
    note: 'Checked offline against participating Indian UPI PSP handles and IFSC bank prefixes (no external lookup). A recognized handle alone does not prove a sender is safe — scammers often use real bank handles.',
  },
  hi: {
    title: 'UPI बैंक हैंडल और IFSC अंतर-संचालनीयता जांच',
    recognized: 'मान्यता प्राप्त',
    notRecognized: 'अपरिचित',
    note: 'सहभागी भारतीय UPI बैंक हैंडल और IFSC कोड की ऑफ़लाइन सूची से जांचा गया (कोई बाहरी कॉल नहीं)। मान्यता प्राप्त हैंडल अकेले सुरक्षा की गारंटी नहीं है — ठग असली बैंक हैंडल का भी उपयोग करते हैं।',
  },
  bn: {
    title: 'UPI ব্যাংক হ্যান্ডেল ও IFSC আন্তঃসংযোগ যাচাই',
    recognized: 'পরিচিত',
    notRecognized: 'অপরিচিত',
    note: 'অংশগ্রহণকারী ভারতীয় UPI ব্যাংক হ্যান্ডেল ও IFSC কোডের অফলাইন তালিকা থেকে যাচাই করা হয়েছে। পরিচিত হ্যান্ডেল একা প্রেরকের সততা প্রমাণ করে না — প্রতারকরাও আসল ব্যাংক হ্যান্ডেল ব্যবহার করে।',
  },
};

export const AnalysisResultPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const {
    getResultById,
    t,
    language,
    isOnline,
    user,
    isGuest,
    isVerifiedCitizen,
    reviewCases,
    submitHumanReviewCase,
    subscribeToReviewCase,
  } = useApp();
  const tts = useTextToSpeech({ preferNeuralOnline: true, isOnline });

  const result = id ? getResultById(id) : undefined;
  const { localized, isTranslating, ensureTranslated } = useLocalizedResult(
    result,
    language,
    isOnline
  );

  const existingCase = useMemo(
    () => (result ? reviewCases.find((rc) => rc.analysisId === result.id) ?? null : null),
    [result, reviewCases]
  );

  const [trackedCaseId, setTrackedCaseId] = useState<string | null>(existingCase?.id ?? null);
  const [liveCase, setLiveCase] = useState<StoredReviewCase | null>(existingCase);
  const [reviewConsent, setReviewConsent] = useState(false);
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  useEffect(() => {
    if (existingCase && !trackedCaseId) {
      setTrackedCaseId(existingCase.id);
      setLiveCase(existingCase);
    } else if (existingCase && existingCase.id === trackedCaseId) {
      setLiveCase(existingCase);
    }
  }, [existingCase, trackedCaseId]);

  useEffect(() => {
    if (!trackedCaseId) return;
    const unsubscribe = subscribeToReviewCase(trackedCaseId, (updated) => {
      if (updated) {
        setLiveCase(updated);
      }
    });
    return () => unsubscribe();
  }, [subscribeToReviewCase, trackedCaseId]);

  if (!result || !localized) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12">
        <div className="ledger-card p-8 space-y-4">
          <h1 className="text-xl font-bold text-[#132A23]">{t.result.notFoundTitle}</h1>
          <p className="text-sm text-[#57534E]">{t.result.notFoundBody}</p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              to="/check"
              className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl bg-[#132A23] text-[#FAF7F0] text-sm font-semibold hover:bg-[#1C3D33]"
            >
              {t.result.checkAnother}
            </Link>
            <Link
              to="/dashboard"
              className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl border border-[#CFC6B4] bg-[#FFFDF8] text-[#132A23] text-sm font-semibold hover:bg-[#EFE9DC]"
            >
              {t.result.backToDashboard}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const style = VERDICT_STYLES[result.verdict];
  const VerdictIcon = style.Icon;
  const verdictMeta = t.result.verdicts[result.verdict];

  const sourceLabel =
    result.assessmentSource === 'hybrid_ai'
      ? `${t.result.sourceHybrid}${result.aiProviderUsed ? ` (${result.aiProviderUsed})` : ''}`
      : result.assessmentSource === 'offline_rules'
        ? t.result.sourceOffline
        : t.result.sourceRuleFallback;

  const statusLabelFor = (status: ReviewCaseStatus) => {
    if (status === 'PENDING') return t.humanReview.statusPending;
    if (status === 'REVIEWED') return t.humanReview.statusReviewed;
    if (status === 'ESCALATED') return t.humanReview.statusEscalated;
    return t.humanReview.statusClosed;
  };

  const handleReadAloud = async () => {
    if (tts.isSpeaking || tts.isLoadingAudio) {
      tts.stop();
      return;
    }
    const ready = (await ensureTranslated()) ?? localized;
    await tts.speakResult({
      verdictLabel: verdictMeta.label,
      explanation: ready.explanation,
      warningSigns: ready.warningSigns,
      recommendedActions: ready.recommendedActions,
    });
  };

  const handleRequestReview = async () => {
    if (!isVerifiedCitizen) {
      setReviewError(
        !user || isGuest ? t.humanReview.signInRequiredNote : t.humanReview.verifyEmailRequiredNote
      );
      return;
    }
    if (!reviewConsent) {
      setReviewError('Please check the consent box before sharing this masked case for review.');
      return;
    }
    setReviewError(null);
    setSubmittingReview(true);
    try {
      const created = await submitHumanReviewCase(result);
      setTrackedCaseId(created.id);
      setLiveCase(created);
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Unable to submit review case.');
    } finally {
      setSubmittingReview(false);
    }
  };

  const isHumanDecisionCompleted =
    liveCase &&
    (liveCase.status === 'REVIEWED' || liveCase.status === 'ESCALATED' || liveCase.status === 'CLOSED');

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/check"
          className="inline-flex items-center gap-1.5 min-h-[44px] text-sm font-semibold text-[#57534E] hover:text-[#132A23]"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          {t.result.checkAnother}
        </Link>

        {tts.isSupported && (
          <button
            type="button"
            onClick={() => void handleReadAloud()}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl border-2 border-[#132A23] bg-[#FFFDF8] text-sm font-bold text-[#132A23] hover:bg-[#EFE9DC] transition-colors duration-150 whitespace-nowrap"
          >
            {tts.isLoadingAudio ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-[#C84620]" aria-hidden="true" />
                <span>{t.result.preparingAudio}</span>
              </>
            ) : tts.isSpeaking ? (
              <>
                <VolumeX className="w-4 h-4 text-[#C84620]" aria-hidden="true" />
                <span>{t.result.stopReading}</span>
              </>
            ) : (
              <>
                <Volume2 className="w-4 h-4 text-[#C84620]" aria-hidden="true" />
                <span>{t.result.readAloud}</span>
              </>
            )}
          </button>
        )}
      </div>

      {tts.error && (
        <div
          role="status"
          className="rounded-xl bg-[#FDF6E3] border border-[#E5C98B] px-4 py-2.5 text-xs sm:text-sm text-[#78350F]"
        >
          {tts.error}
        </div>
      )}

      {/* Unmistakable Primary Safety Verdict Focal Anchor */}
      <motion.section
        key={result.id}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className={`ledger-elevated overflow-hidden ${style.bg}`}
        aria-live="polite"
      >
        {/* High-Contrast Solid Semantic Verdict Header */}
        <div className={`px-5 py-6 sm:px-8 sm:py-7 ${style.bannerBg}`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
            <div className="flex items-start sm:items-center gap-4 sm:gap-5 min-w-0">
              <span
                className={`inline-flex items-center justify-center w-16 h-16 sm:w-20 sm:h-20 rounded-2xl shrink-0 ${style.bannerSubtleBg}`}
              >
                <VerdictIcon className="w-9 h-9 sm:w-11 sm:h-11" aria-hidden="true" />
              </span>
              <div className="space-y-1.5 min-w-0">
                <p className={`text-xs font-medium ${style.bannerAccent}`}>
                  {sourceLabel} · {result.inputType.replace('_', ' ').toUpperCase()} ·{' '}
                  {language.toUpperCase()}
                  {isTranslating ? ` · ${t.result.translating}` : ''}
                </p>
                <h1 className="font-display text-3xl sm:text-[2.75rem] font-extrabold tracking-tight leading-[1.06] text-white">
                  {verdictMeta.label}
                </h1>
              </div>
            </div>

            <div className="flex sm:flex-col items-baseline sm:items-end justify-between sm:justify-center gap-2 shrink-0 pt-3 sm:pt-0 border-t sm:border-t-0 border-white/20">
              <p className={`text-xs font-semibold ${style.bannerAccent}`}>
                {t.result.riskScoreLabel}
              </p>
              <p className="text-4xl sm:text-5xl font-extrabold font-mono tabular-nums text-white leading-none">
                {result.riskScore}
                <span className={`text-lg font-semibold ${style.bannerAccent}`}>/100</span>
              </p>
              <p className={`text-xs font-semibold ${style.bannerAccent}`}>
                {t.result.confidenceLabel}:{' '}
                <span className="font-mono text-white">{result.confidence}</span>
              </p>
            </div>
          </div>
        </div>

        {/* Plain-Language Summary + Large Tactile 10-Segment Risk Meter */}
        <div className="p-5 sm:px-8 sm:py-6 space-y-4">
          <p className="text-base sm:text-xl font-bold text-[#132A23] leading-snug">
            {verdictMeta.summary}
          </p>

          <div className="space-y-2">
            <RiskMeterBar score={result.riskScore} verdict={result.verdict} size="large" />
            <p className="text-xs text-[#57534E]">{t.result.scoreNote}</p>
          </div>

          {result.fallbackReason && (
            <p className="text-xs text-[#3F3A32] bg-[#FFFDF8]/90 border border-[#DDD5C5] rounded-lg px-3.5 py-2.5">
              {result.fallbackReason.includes('privacy-only local rule analysis')
                ? t.result.privacyModeNote
                : result.fallbackReason}
            </p>
          )}
        </div>
      </motion.section>

      {/* Explainable Trust Score Breakdown + "How we verified this (AI + Rules + Human)" */}
      <TrustScoreBreakdownCard result={result} reviewCase={liveCase} />

      {/* Explanation + Warning Signs + Actions Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-6">
          <section className="ledger-card p-6 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-[#132A23]">{t.result.explanationTitle}</h2>
              {isTranslating && (
                <span className="inline-flex items-center gap-1.5 text-xs text-[#57534E]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  {t.result.translating}
                </span>
              )}
            </div>
            <p className="text-sm sm:text-base text-[#3F3A32] leading-relaxed">
              {localized.explanation}
            </p>
          </section>

          {result.qrAnalysis && (
            <section className="ledger-card p-6 space-y-4">
              <div className="flex items-center gap-2 text-[#132A23]">
                <QrCode className="w-5 h-5 text-[#C84620]" aria-hidden="true" />
                <h2 className="text-base font-bold">{t.qr.decodedTitle}</h2>
              </div>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs sm:text-sm bg-[#F7F3EA] border border-[#E6DFD0] rounded-xl p-4">
                <div>
                  <dt className="text-[#57534E] font-medium">{t.qr.maskedVpaLabel}</dt>
                  <dd className="font-mono font-semibold text-[#132A23] mt-0.5">
                    {result.qrAnalysis.parsed.maskedPa || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#57534E] font-medium">{t.qr.merchantLabel}</dt>
                  <dd className="font-semibold text-[#132A23] mt-0.5">
                    {result.qrAnalysis.parsed.pn || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#57534E] font-medium">{t.qr.amountLabel}</dt>
                  <dd className="font-mono font-semibold text-[#132A23] mt-0.5">
                    {result.qrAnalysis.parsed.am
                      ? `₹${result.qrAnalysis.parsed.am} (${result.qrAnalysis.parsed.cu || 'INR'})`
                      : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#57534E] font-medium">{t.qr.noteLabel}</dt>
                  <dd className="text-[#132A23] mt-0.5">
                    {result.qrAnalysis.parsed.tn || '—'}
                  </dd>
                </div>
              </dl>

              {result.vpaReputation && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {result.vpaReputation.reportCount > 0 && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FEF3C7] text-[#92400E] font-semibold">
                      <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                      {t.qr.reportedByPrefix} {result.vpaReputation.reportCount}{' '}
                      {t.qr.reportedBySuffix}
                    </span>
                  )}
                  {(result.vpaReputation.reviewedByName || result.vpaReputation.verifiedByName) && (
                    <VerifiedReviewerBadge
                      reviewerName={
                        result.vpaReputation.reviewedByName || result.vpaReputation.verifiedByName
                      }
                      compact
                    />
                  )}
                </div>
              )}
            </section>
          )}

          <section className="ledger-card p-6 space-y-3">
            <h2 className="text-lg font-bold text-[#132A23]">{t.result.warningSignsTitle}</h2>
            {localized.warningSigns.length === 0 ? (
              <p className="text-sm text-[#57534E]">{t.result.noWarningsText}</p>
            ) : (
              <ul className="divide-y divide-[#EFE9DC] text-sm text-[#132A23]">
                {localized.warningSigns.map((sign) => (
                  <li key={sign} className="flex items-start gap-2.5 py-2.5 first:pt-0 last:pb-0">
                    <AlertTriangle
                      className="w-4 h-4 text-[#C84620] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{sign}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {result.urlAnalysis.urlsFound > 0 && (
            <section className="ledger-card p-6 space-y-3">
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-[#C84620]" aria-hidden="true" />
                <h2 className="text-base font-bold text-[#132A23]">{t.result.urlCheckTitle}</h2>
              </div>
              <div className="divide-y divide-[#EFE9DC]">
                {result.urlAnalysis.findings.map((finding) => (
                  <div
                    key={finding.displayUrl}
                    className="py-3 first:pt-0 last:pb-0 space-y-1 text-xs sm:text-sm"
                  >
                    <p className="font-mono text-[#132A23] break-all">{finding.displayUrl}</p>
                    <p className="text-[#57534E]">
                      Host: <span className="font-mono">{finding.hostname}</span> ·{' '}
                      {finding.isOfficialAllowlisted
                        ? t.result.urlSafeNote
                        : finding.flags.map((f) => f.replace(/_/g, ' ')).join(' · ')}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {result.interopAnalysis &&
            result.interopAnalysis.identifiersFound > 0 &&
            (() => {
              const interopUi = INTEROP_UI_COPY[language];
              const hasUnrec = result.interopAnalysis.hasUnrecognizedHandle;
              return (
                <section className="ledger-card p-6 space-y-3" aria-label={interopUi.title}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Landmark className="w-4 h-4 text-[#C84620]" aria-hidden="true" />
                      <h2 className="text-base font-bold text-[#132A23]">{interopUi.title}</h2>
                    </div>
                    <span
                      className={`text-xs font-mono font-semibold ${
                        hasUnrec ? 'text-[#B42318]' : 'text-[#0F6B4A]'
                      }`}
                    >
                      {result.interopAnalysis.overallLabel}
                    </span>
                  </div>

                  <div className="divide-y divide-[#EFE9DC]">
                    {result.interopAnalysis.findings.map((finding) => (
                      <div
                        key={`${finding.kind}-${finding.identifier}`}
                        className="py-2.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm"
                      >
                        <div className="space-y-0.5">
                          <p className="font-semibold text-[#132A23]">{finding.summaryLabel}</p>
                          <p className="font-mono text-xs text-[#57534E]">
                            {finding.kind === 'upi_handle' ? 'UPI PSP Handle' : 'IFSC Prefix'}:{' '}
                            {finding.identifier}
                            {finding.bankName ? ` · ${finding.bankName}` : ''}
                          </p>
                        </div>
                        <span
                          className={`font-mono text-xs font-bold ${
                            finding.status === 'recognized' ? 'text-[#0F6B4A]' : 'text-[#B42318]'
                          }`}
                        >
                          {finding.status === 'recognized'
                            ? interopUi.recognized
                            : interopUi.notRecognized}
                        </span>
                      </div>
                    ))}
                  </div>

                  <p className="text-xs text-[#57534E] leading-relaxed">{interopUi.note}</p>
                </section>
              );
            })()}

          <section className="ledger-card p-6 space-y-2.5">
            <h2 className="text-sm font-bold text-[#132A23]">{t.result.maskedTextTitle}</h2>
            <MaskedTextView text={result.maskedText} />
          </section>
        </div>

        {/* Right Column: Actions, Ask a Real Human + Live Tracker, Official Reporting */}
        <div className="lg:col-span-5 space-y-6">
          <section className="ledger-card p-6 space-y-3">
            <h2 className="text-lg font-bold text-[#132A23]">{t.result.actionsTitle}</h2>
            <ul className="space-y-3 text-sm text-[#132A23]">
              {localized.recommendedActions.map((action) => (
                <li key={action} className="flex items-start gap-2.5">
                  <CheckCircle2
                    className="w-4 h-4 text-[#0F6B4A] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{action}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* Ask a Real Human + Live Human Review Tracker */}
          <section
            data-testid="human-review-section"
            className="ledger-card p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-2 text-[#132A23]">
              <div className="flex items-center gap-2">
                <UserCheck className="w-5 h-5 text-[#C84620]" aria-hidden="true" />
                <h2 className="text-base font-bold">{t.result.humanHelpTitle}</h2>
              </div>
              {liveCase && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0F6B4A] bg-[#EEF7F2] px-2 py-0.5 rounded-md">
                  <Radio className="w-3 h-3 animate-pulse" aria-hidden="true" />
                  {t.humanReview.liveUpdatesBadge}
                </span>
              )}
            </div>
            <p className="text-sm text-[#57534E]">{t.result.humanHelpBody}</p>

            <AnimatePresence mode="wait">
              {liveCase ? (
                <motion.div
                  key="live-review-tracker"
                  data-testid="live-review-tracker"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.18 }}
                  className="rounded-xl bg-[#F7F3EA] border border-[#DDD5C5] p-4 space-y-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold text-[#57534E] uppercase tracking-wider">
                      {t.humanReview.trackerTitle}
                    </p>
                    <span
                      data-testid="live-review-status-badge"
                      className={`font-mono text-xs font-bold px-2.5 py-1 rounded-md ${
                        liveCase.status === 'PENDING'
                          ? 'bg-[#FEF3C7] text-[#92400E]'
                          : liveCase.status === 'ESCALATED'
                            ? 'bg-[#FDF1EE] text-[#9F2B11]'
                            : 'bg-[#EEF7F2] text-[#0F6B4A]'
                      }`}
                    >
                      {statusLabelFor(liveCase.status)}
                    </span>
                  </div>

                  {/* Step Flow Indicator */}
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <span className="px-2 py-1 rounded-md bg-[#132A23] text-white">
                      {t.humanReview.statusPending}
                    </span>
                    <span aria-hidden="true" className="text-[#78716C]">
                      →
                    </span>
                    <span
                      className={`px-2 py-1 rounded-md ${
                        isHumanDecisionCompleted
                          ? 'bg-[#0F6B4A] text-white'
                          : 'bg-[#E6DFD0] text-[#57534E]'
                      }`}
                    >
                      {isHumanDecisionCompleted
                        ? statusLabelFor(liveCase.status)
                        : `${t.humanReview.statusReviewed} / ${t.humanReview.statusEscalated} / ${t.humanReview.statusClosed}`}
                    </span>
                  </div>

                  {isHumanDecisionCompleted ? (
                    <div className="space-y-3 pt-2 border-t border-[#DDD5C5]">
                      <p
                        data-testid="human-decision-summary"
                        className="text-sm font-bold text-[#132A23] leading-snug"
                      >
                        {t.humanReview.aiSaidLabel} {t.result.verdicts[result.verdict].label}.{' '}
                        {liveCase.agreesWithAi === false && liveCase.humanVerdict
                          ? `${t.humanReview.correctedByHuman} ${t.result.verdicts[liveCase.humanVerdict].label}.`
                          : t.humanReview.confirmedByHuman}
                      </p>

                      <VerifiedReviewerBadge
                        reviewerName={liveCase.reviewedByName || liveCase.reviewedBy}
                        reviewerPhoto={liveCase.reviewedByPhoto}
                      />

                      {liveCase.reviewerNotes && (
                        <div className="rounded-lg bg-white border border-[#DDD5C5] p-3 space-y-1">
                          <p className="text-xs font-bold text-[#57534E]">
                            {t.humanReview.reviewerNotesTitle}
                          </p>
                          <p className="text-sm text-[#132A23] leading-relaxed">
                            {liveCase.reviewerNotes}
                          </p>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-lg bg-[#EEF7F2] border border-[#B4D9C6] px-3.5 py-2.5 text-xs sm:text-sm font-medium text-[#0E5A3E] flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 shrink-0 text-[#0F6B4A]" aria-hidden="true" />
                      <span>{t.result.reviewRequestedSuccess}</span>
                    </div>
                  )}
                </motion.div>
              ) : !isVerifiedCitizen ? (
                <div
                  key="review-signin-gate"
                  data-testid="ask-human-signin-gate"
                  className="space-y-3 rounded-xl bg-[#FDF6E3] border border-[#E5C98B] p-4 text-xs sm:text-sm text-[#78350F]"
                >
                  <p className="font-medium leading-relaxed">
                    {!user || isGuest
                      ? t.humanReview.signInRequiredNote
                      : t.humanReview.verifyEmailRequiredNote}
                  </p>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Link
                      to="/account"
                      className="inline-flex items-center justify-center min-h-[40px] px-4 py-2 rounded-lg bg-[#132A23] text-white text-xs sm:text-sm font-bold hover:bg-[#1E3F35]"
                    >
                      {t.nav.signIn}
                    </Link>
                    <button
                      type="button"
                      disabled
                      data-testid="ask-human-btn"
                      className="inline-flex items-center justify-center min-h-[40px] px-4 py-2 rounded-lg border border-[#CFC6B4] bg-[#F7F3EA] text-[#78716C] text-xs sm:text-sm font-bold cursor-not-allowed"
                    >
                      {t.humanReview.askHumanBtn}
                    </button>
                  </div>
                </div>
              ) : (
                <div key="review-form" className="space-y-3 pt-1">
                  <label
                    className={`flex items-start gap-3 p-3 rounded-lg border text-xs text-[#3F3A32] cursor-pointer transition-colors duration-150 ${
                      reviewConsent
                        ? 'bg-[#EEF7F2] border-[#7EC4A4]'
                        : 'bg-[#FAF7F0] border-[#DDD5C5] hover:bg-[#EFE9DC]/60'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={reviewConsent}
                      data-testid="ask-human-consent-checkbox"
                      onChange={(e) => {
                        setReviewConsent(e.target.checked);
                        setReviewError(null);
                      }}
                      className="mt-0.5 h-5 w-5 rounded border-[#B8AE9B] accent-[#0F6B4A] shrink-0"
                    />
                    <span className="leading-relaxed">{t.result.reviewConsentCheckbox}</span>
                  </label>

                  {reviewError && (
                    <p role="alert" className="text-xs font-semibold text-[#9F2B11]">
                      {reviewError}
                    </p>
                  )}

                  <button
                    type="button"
                    disabled={submittingReview || !reviewConsent}
                    onClick={() => void handleRequestReview()}
                    data-testid="ask-human-btn"
                    className="w-full min-h-[48px] px-4 py-2.5 rounded-xl border-2 border-[#132A23] bg-[#FFFDF8] text-[#132A23] text-sm font-bold hover:bg-[#EFE9DC] disabled:opacity-50 transition-colors duration-150"
                  >
                    {submittingReview ? 'Submitting...' : t.humanReview.askHumanBtn}
                  </button>
                </div>
              )}
            </AnimatePresence>
          </section>

          {/* Official India Cybercrime Reporting Guidance */}
          <section className="bg-[#132A23] text-[#FAF7F0] rounded-xl p-6 space-y-3 border border-[#0D1E19]">
            <div className="flex items-center gap-2">
              <PhoneCall className="w-5 h-5 text-[#F2A07B] shrink-0" aria-hidden="true" />
              <h2 className="text-base font-bold tracking-wide">{t.result.reportTitle}</h2>
            </div>
            <div className="space-y-1 text-sm">
              <p className="font-mono font-semibold text-[#F5B495] tabular-nums">
                {t.result.reportHelpline}
              </p>
              <a
                href="https://cybercrime.gov.in"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[#F5B495] hover:text-white underline font-medium"
              >
                <span>{t.result.reportPortal}</span>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            </div>
            <p className="text-xs text-[#D6CFC0] leading-relaxed">{t.result.reportNote}</p>
          </section>

          {/* Mandatory Advisory Disclaimer */}
          <div className="rounded-xl bg-[#FDF6E3] border border-[#E5C98B] p-4 text-xs text-[#78350F] leading-relaxed">
            {localized.advisoryDisclaimer}
          </div>
        </div>
      </div>
    </div>
  );
};
