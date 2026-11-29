import type {
  InteropCheckSummary,
  LanguageCode,
  SafetyBadge,
  SafetyProgressSummary,
  ScamAnalysisResult,
  TrustScoreBreakdown,
  TrustSignalScore,
  UrlAnalysisSummary,
} from './types';

export interface TrustScoreInput {
  ruleSignalPoints: number;
  urlAnalysis: UrlAnalysisSummary;
  interopAnalysis?: InteropCheckSummary;
  aiRiskScore?: number;
  aiIncluded: boolean;
  language?: LanguageCode;
}

const SIGNAL_DETAILS: Record<
  LanguageCode,
  {
    rulesClear: string;
    rulesHit: (pts: number) => string;
    urlNone: string;
    urlSafe: string;
    urlRisk: (count: number) => string;
    bankNone: string;
    bankRecognized: string;
    bankUnrecognized: string;
    aiSkipped: string;
    aiScored: (score: number) => string;
  }
> = {
  en: {
    rulesClear: 'No high-risk scam phrase patterns matched',
    rulesHit: (pts) => `Matched fraud / social-engineering patterns (${pts} pts)`,
    urlNone: 'No web links or deep links present',
    urlSafe: 'Links belong to recognized official domains',
    urlRisk: (n) => `${n} suspicious link signal(s) found statically`,
    bankNone: 'No UPI handle or IFSC code detected',
    bankRecognized: 'UPI handle / IFSC matches participating Indian bank directory',
    bankUnrecognized: 'Unrecognized or spoofed bank handle detected',
    aiSkipped: 'Skipped (offline or privacy-only mode)',
    aiScored: (s) => `AI contextual risk estimate: ${s}/100`,
  },
  hi: {
    rulesClear: 'कोई उच्च-जोखिम स्कैम पैटर्न नहीं मिला',
    rulesHit: (pts) => `धोखाधड़ी के पैटर्न मिले (${pts} अंक)`,
    urlNone: 'कोई वेब लिंक नहीं मिला',
    urlSafe: 'लिंक मान्यता प्राप्त आधिकारिक डोमेन के हैं',
    urlRisk: (n) => `${n} संदिग्ध लिंक संकेत मिले`,
    bankNone: 'कोई UPI हैंडल या IFSC नहीं मिला',
    bankRecognized: 'बैंक हैंडल ज्ञात भारतीय सूची में है',
    bankUnrecognized: 'अपरिचित या नकली बैंक हैंडल मिला',
    aiSkipped: 'छोड़ा गया (ऑफ़लाइन या प्राइवेसी मोड)',
    aiScored: (s) => `AI संदर्भ जोखिम अनुमान: ${s}/100`,
  },
  bn: {
    rulesClear: 'কোনো উচ্চ-ঝুঁকির স্ক্যাম প্যাটার্ন মেলেনি',
    rulesHit: (pts) => `প্রতারণার লক্ষণ মিলেছে (${pts} পয়েন্ট)`,
    urlNone: 'কোনো ওয়েব লিংক পাওয়া যায়নি',
    urlSafe: 'লিংকগুলো স্বীকৃত অফিসিয়াল ডোমেইনের',
    urlRisk: (n) => `${n}টি সন্দেহজনক লিংক সংকেত পাওয়া গেছে`,
    bankNone: 'কোনো UPI হ্যান্ডেল বা IFSC পাওয়া যায়নি',
    bankRecognized: 'ব্যাংক হ্যান্ডেল পরিচিত ভারতীয় তালিকায় আছে',
    bankUnrecognized: 'অপরিচিত বা নকল ব্যাংক হ্যান্ডেল পাওয়া গেছে',
    aiSkipped: 'বাদ দেওয়া হয়েছে (অফলাইন বা প্রাইভেসি মোড)',
    aiScored: (s) => `AI প্রাসঙ্গিক ঝুঁকি অনুমান: ${s}/100`,
  },
};

/**
 * Explainable Trust Score ensemble:
 *   Rules:       40 pts max
 *   URL:         25 pts max
 *   Bank handle: 20 pts max
 *   AI:          15 pts max
 * Total weights = 100.
 */
export function computeTrustScoreBreakdown(input: TrustScoreInput): TrustScoreBreakdown {
  const lang = input.language ?? 'en';
  const copy = SIGNAL_DETAILS[lang] ?? SIGNAL_DETAILS.en;

  // 1. Rules signal (weight 40)
  const rulesPoints = Math.max(0, Math.min(40, Math.round((Math.min(100, input.ruleSignalPoints) / 100) * 40)));
  const rulesStatus: TrustSignalScore['status'] =
    rulesPoints >= 24 ? 'danger' : rulesPoints >= 10 ? 'warning' : 'clear';

  // 2. URL signal (weight 25)
  const urlPoints = Math.max(
    0,
    Math.min(25, Math.round((Math.min(70, input.urlAnalysis.totalUrlRiskPoints) / 70) * 25))
  );
  const urlStatus: TrustSignalScore['status'] =
    urlPoints >= 14 ? 'danger' : urlPoints >= 5 ? 'warning' : 'clear';
  const urlDetail =
    input.urlAnalysis.urlsFound === 0
      ? copy.urlNone
      : urlPoints === 0
        ? copy.urlSafe
        : copy.urlRisk(input.urlAnalysis.findings.reduce((sum, f) => sum + f.flags.length, 0));

  // 3. Bank handle / IFSC signal (weight 20)
  const interopPoints = input.interopAnalysis
    ? Math.max(
        0,
        Math.min(20, Math.round((Math.min(28, input.interopAnalysis.totalInteropRiskPoints) / 28) * 20))
      )
    : 0;
  const interopStatus: TrustSignalScore['status'] =
    interopPoints >= 12 ? 'danger' : interopPoints > 0 ? 'warning' : 'clear';
  const interopDetail =
    !input.interopAnalysis || input.interopAnalysis.identifiersFound === 0
      ? copy.bankNone
      : input.interopAnalysis.hasUnrecognizedHandle
        ? copy.bankUnrecognized
        : copy.bankRecognized;

  // 4. AI signal (weight 15)
  let aiPoints = 0;
  let aiStatus: TrustSignalScore['status'] = 'skipped';
  let aiDetail = copy.aiSkipped;
  if (input.aiIncluded && typeof input.aiRiskScore === 'number' && Number.isFinite(input.aiRiskScore)) {
    const clampedAi = Math.max(0, Math.min(100, Math.round(input.aiRiskScore)));
    aiPoints = Math.round((clampedAi / 100) * 15);
    aiStatus = aiPoints >= 10 ? 'danger' : aiPoints >= 5 ? 'warning' : 'clear';
    aiDetail = copy.aiScored(clampedAi);
  }

  const signals: TrustSignalScore[] = [
    {
      key: 'rules',
      weight: 40,
      points: rulesPoints,
      status: rulesStatus,
      detail: rulesPoints > 0 ? copy.rulesHit(rulesPoints) : copy.rulesClear,
    },
    {
      key: 'url',
      weight: 25,
      points: urlPoints,
      status: urlStatus,
      detail: urlDetail,
    },
    {
      key: 'bank_handle',
      weight: 20,
      points: interopPoints,
      status: interopStatus,
      detail: interopDetail,
    },
    {
      key: 'ai',
      weight: 15,
      points: aiPoints,
      status: aiStatus,
      detail: aiDetail,
    },
  ];

  const totalRiskScore = Math.max(
    0,
    Math.min(100, rulesPoints + urlPoints + interopPoints + aiPoints)
  );

  return {
    totalRiskScore,
    aiIncluded: input.aiIncluded,
    signals,
  };
}

/**
 * Computes a simple citizen Safety Score, daily streak, and earned badges from saved checks.
 */
export function computeSafetyProgress(history: ScamAnalysisResult[]): SafetyProgressSummary {
  const totalChecks = history.length;
  const scamsCaught = history.filter((h) => h.verdict === 'SCAM' || h.verdict === 'SUSPICIOUS').length;
  const qrChecks = history.filter((h) => h.inputType === 'qr').length;
  const imageChecks = history.filter((h) => h.inputType === 'image').length;
  const privacyFirstChecks = history.filter((h) => !h.consentSnapshot.allowExternalAi).length;

  // Compute unique UTC date streak ending on most recent check day (or today)
  const daySet = new Set(
    history
      .map((h) => {
        const d = new Date(h.createdAt);
        return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
      })
      .filter((d): d is string => Boolean(d))
  );

  const sortedDays = Array.from(daySet).sort().reverse();
  let streakDays = 0;
  if (sortedDays.length > 0) {
    streakDays = 1;
    let prev = new Date(`${sortedDays[0]}T00:00:00Z`).getTime();
    for (let i = 1; i < sortedDays.length; i += 1) {
      const curr = new Date(`${sortedDays[i]}T00:00:00Z`).getTime();
      if (prev - curr === 86_400_000) {
        streakDays += 1;
        prev = curr;
      } else {
        break;
      }
    }
  }

  const safetyScore = Math.min(
    100,
    Math.round(
      Math.min(40, totalChecks * 10) +
        Math.min(30, scamsCaught * 15) +
        Math.min(15, streakDays * 5) +
        (qrChecks > 0 ? 10 : 0) +
        (imageChecks > 0 ? 5 : 0)
    )
  );

  const badges: SafetyBadge[] = [
    { id: 'first_check', earned: totalChecks >= 1 },
    { id: 'scam_spotter', earned: scamsCaught >= 1 },
    { id: 'qr_guardian', earned: qrChecks >= 1 },
    { id: 'screenshot_sleuth', earned: imageChecks >= 1 },
    { id: 'privacy_first', earned: privacyFirstChecks >= 1 },
  ];

  return {
    safetyScore,
    streakDays,
    totalChecks,
    scamsCaught,
    badges,
  };
}
