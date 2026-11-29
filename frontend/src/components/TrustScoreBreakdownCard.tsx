import React from 'react';
import { CheckCircle2, Layers, ShieldAlert, ShieldCheck, UserCheck } from 'lucide-react';
import { computeTrustScoreBreakdown } from '../../../shared/trustScore';
import type { ScamAnalysisResult, TrustSignalScore } from '../../../shared/types';
import { useLanguage } from '../contexts/LanguageContext';
import type { StoredReviewCase } from '../services/persistence';

interface TrustScoreBreakdownCardProps {
  result: ScamAnalysisResult;
  reviewCase?: StoredReviewCase | null;
}

export const TrustScoreBreakdownCard: React.FC<TrustScoreBreakdownCardProps> = ({
  result,
  reviewCase,
}) => {
  const { t, language } = useLanguage();

  const breakdown =
    result.trustScoreBreakdown ??
    computeTrustScoreBreakdown({
      ruleSignalPoints: result.riskScore,
      urlAnalysis: result.urlAnalysis,
      interopAnalysis: result.interopAnalysis,
      aiRiskScore: result.assessmentSource === 'hybrid_ai' ? result.riskScore : undefined,
      aiIncluded: result.assessmentSource === 'hybrid_ai',
      language,
    });

  const labelForKey = (key: TrustSignalScore['key']) => {
    if (key === 'rules') return t.trust.layerRules;
    if (key === 'url') return t.trust.layerUrl;
    if (key === 'bank_handle') return t.trust.layerBank;
    return t.trust.layerAi;
  };

  const barColor = (status: TrustSignalScore['status']) => {
    if (status === 'danger') return 'bg-[#B91C1C]';
    if (status === 'warning') return 'bg-[#D97706]';
    if (status === 'skipped') return 'bg-[#D4CBB8]';
    return 'bg-[#1E4D3B]';
  };

  const humanVerified =
    reviewCase && (reviewCase.status === 'REVIEWED' || reviewCase.status === 'ESCALATED' || reviewCase.status === 'CLOSED');

  return (
    <section
      data-testid="trust-score-breakdown"
      className="rounded-2xl border border-[#DDD5C5] bg-[#FFFDF8] p-5 sm:p-6 space-y-5"
    >
      {/* Trust Score Breakdown */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-bold text-[#132A23] flex items-center gap-2">
            <Layers className="w-5 h-5 text-[#C84620]" aria-hidden={true} />
            {t.trust.breakdownTitle}
          </h2>
          <span className="font-mono text-xs font-semibold text-[#57534E] tabular-nums">
            {breakdown.totalRiskScore}/100
          </span>
        </div>

        <div className="grid gap-3">
          {breakdown.signals.map((sig) => {
            const pct = sig.weight > 0 ? Math.min(100, Math.round((sig.points / sig.weight) * 100)) : 0;
            return (
              <div key={sig.key} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                  <span className="font-semibold text-[#132A23]">{labelForKey(sig.key)}</span>
                  <span className="font-mono text-xs text-[#57534E] tabular-nums">
                    {sig.status === 'skipped' ? t.trust.skippedLabel : `${sig.points} / ${sig.weight}`}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-[#EFE9DC] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${barColor(sig.status)}`}
                    style={{ width: `${sig.status === 'skipped' ? 0 : Math.max(pct, sig.points > 0 ? 8 : 0)}%` }}
                  />
                </div>
                <p className="text-xs text-[#57534E]">{sig.detail}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* How we verified this (AI + Rules + Human) */}
      <div
        data-testid="how-we-verified-panel"
        className="pt-4 border-t border-[#E6DFD0] space-y-3"
      >
        <h3 className="text-sm sm:text-base font-bold text-[#132A23]">
          {t.trust.howVerifiedTitle}
        </h3>
        <p className="text-xs sm:text-sm text-[#57534E] leading-relaxed">
          {t.trust.howVerifiedSummary}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="rounded-xl border border-[#E6DFD0] bg-[#F7F3EA] p-3 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-[#1E4D3B] shrink-0 mt-0.5" aria-hidden={true} />
            <div>
              <p className="font-semibold text-[#132A23]">
                {t.trust.layerRules} + {t.trust.layerBank}
              </p>
              <p className="text-[#57534E] mt-0.5">
                {result.ocrEngine === 'tesseract_fallback'
                  ? 'Local Tesseract OCR + deterministic rules'
                  : 'Deterministic Indian UPI & URL rules'}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-[#E6DFD0] bg-[#F7F3EA] p-3 flex items-start gap-2">
            {breakdown.aiIncluded ? (
              <CheckCircle2 className="w-4 h-4 text-[#1E4D3B] shrink-0 mt-0.5" aria-hidden={true} />
            ) : (
              <ShieldAlert className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" aria-hidden={true} />
            )}
            <div>
              <p className="font-semibold text-[#132A23]">{t.trust.layerAi}</p>
              <p className="text-[#57534E] mt-0.5">
                {breakdown.aiIncluded
                  ? `${result.aiProviderUsed || 'AI'} (masked text only)`
                  : t.trust.skippedLabel}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-[#E6DFD0] bg-[#F7F3EA] p-3 flex items-start gap-2">
            <UserCheck
              className={`w-4 h-4 shrink-0 mt-0.5 ${
                humanVerified ? 'text-[#1E4D3B]' : 'text-[#57534E]'
              }`}
              aria-hidden={true}
            />
            <div>
              <p className="font-semibold text-[#132A23]">{t.trust.layerHuman}</p>
              <p className="text-[#57534E] mt-0.5">
                {humanVerified
                  ? `${reviewCase.status} — ${reviewCase.reviewedByName || t.roles.verifiedReviewer}`
                  : reviewCase
                    ? t.humanReview.statusPending
                    : t.humanReview.askHumanBtn}
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
