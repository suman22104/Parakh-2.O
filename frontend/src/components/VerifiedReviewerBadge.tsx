import React from 'react';
import { BadgeCheck } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

interface VerifiedReviewerBadgeProps {
  reviewerName?: string;
  reviewerPhoto?: string;
  compact?: boolean;
}

export const VerifiedReviewerBadge: React.FC<VerifiedReviewerBadgeProps> = ({
  reviewerName,
  reviewerPhoto,
  compact = false,
}) => {
  const { t } = useLanguage();
  const displayName = reviewerName || t.roles.verifiedReviewer;
  const initial = displayName.slice(0, 1).toUpperCase();

  return (
    <span
      data-testid="verified-reviewer-badge"
      className={`inline-flex flex-wrap items-center gap-x-2 gap-y-1 max-w-full rounded-lg border border-[#1E4D3B]/30 bg-[#ECF5F0] text-[#132A23] ${
        compact ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-xs sm:text-sm'
      }`}
    >
      <span className="inline-flex items-center gap-1.5 min-w-0">
        {reviewerPhoto ? (
          <img
            src={reviewerPhoto}
            alt={displayName}
            referrerPolicy="no-referrer"
            className={`${compact ? 'w-5 h-5' : 'w-6 h-6'} rounded-full object-cover bg-[#1E4D3B] shrink-0`}
          />
        ) : (
          <span
            className={`${
              compact ? 'w-5 h-5 text-[10px]' : 'w-6 h-6 text-xs'
            } rounded-full bg-[#1E4D3B] text-white font-bold flex items-center justify-center shrink-0`}
          >
            {initial}
          </span>
        )}
        <span className="font-semibold truncate max-w-[160px]">{displayName}</span>
      </span>
      <span className="inline-flex items-center gap-1 text-[#1E4D3B] font-semibold">
        <BadgeCheck className="w-4 h-4 shrink-0" aria-hidden={true} />
        <span>{t.roles.verifiedReviewer}</span>
      </span>
    </span>
  );
};
