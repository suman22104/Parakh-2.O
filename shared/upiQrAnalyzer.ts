import { analyzeInteropIdentifiers, KNOWN_UPI_BANK_HANDLES } from './interopCheck';
import { maskSensitiveData } from './masking';
import { computeTrustScoreBreakdown } from './trustScore';
import { analyzeUrlsInText } from './urlAnalyzer';
import type {
  ConsentOptions,
  LanguageCode,
  QrAnalysisSummary,
  QrContextSource,
  QrLookalikeFinding,
  ScamAnalysisResult,
  Verdict,
} from './types';

const REFUND_RECEIVE_KEYWORDS = [
  'refund',
  'cashback',
  'receive',
  'credit',
  'prize',
  'lottery',
  'reward',
  'claim',
  'bonus',
  'return',
  'kyc',
  'winner',
  'won',
];

const SUSPICIOUS_NOTE_KEYWORDS = [
  'kyc',
  'refund',
  'lottery',
  'reward',
  'cashback',
  'prize',
  'otp',
  'pin',
  'unblock',
  'verify',
  'processing fee',
  'customs',
  'jackpot',
  'kbc',
  'subsidy',
];

const MERCHANT_CLAIM_WORDS = [
  'support',
  'care',
  'helpdesk',
  'refund',
  'official',
  'merchant',
  'bank',
  'paytm',
  'phonepe',
  'gpay',
  'sbi',
  'hdfc',
  'icici',
  'axis',
  'amazon',
  'flipkart',
  'store',
  'pvt',
  'ltd',
  'enterprise',
  'customer',
  'service',
  'kyc',
];

/**
 * Normalizes visual homoglyphs commonly used in VPA handle spoofing
 * (e.g. rn -> m, vv -> w, 0 -> o, 1 -> l, e -> c in okhdfebank).
 */
function normalizeHomoglyphs(value: string): string {
  return value
    .toLowerCase()
    .replace(/rn/g, 'm')
    .replace(/vv/g, 'w')
    .replace(/cl/g, 'd')
    .replace(/0/g, 'o')
    .replace(/1/g, 'l')
    .replace(/5/g, 's');
}

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

export function detectLookalikeHandle(rawHandle: string): QrLookalikeFinding | undefined {
  const handle = rawHandle.toLowerCase().trim();
  if (!handle || KNOWN_UPI_BANK_HANDLES[handle]) return undefined;

  const normalizedInput = normalizeHomoglyphs(handle);
  let best: QrLookalikeFinding | undefined;

  for (const known of Object.keys(KNOWN_UPI_BANK_HANDLES)) {
    if (known.length < 3) continue;
    const normalizedKnown = normalizeHomoglyphs(known);

    // Exact homoglyph match (e.g., paytrn -> paytm)
    if (normalizedInput === normalizedKnown) {
      return { handle: `@${handle}`, resembles: `@${known}`, distance: 1 };
    }

    const rawDist = levenshteinDistance(handle, known);
    const normDist = levenshteinDistance(normalizedInput, normalizedKnown);
    const dist = Math.min(rawDist, normDist);

    const maxAllowed = known.length >= 6 ? 2 : 1;
    if (dist > 0 && dist <= maxAllowed) {
      if (!best || dist < best.distance) {
        best = { handle: `@${handle}`, resembles: `@${known}`, distance: dist };
      }
    }
  }

  return best;
}

export function maskVpaForDisplay(vpa: string): string {
  const parts = vpa.split('@');
  if (parts.length !== 2) return '[UPI_ID_MASKED]';
  const [local, handle] = parts;
  if (local.length <= 2) return `***@${handle}`;
  return `${local[0]}***${local[local.length - 1]}@${handle}`;
}

function formatInrAmount(am?: string, cu?: string): string | null {
  if (!am) return null;
  const num = Number(am);
  if (!Number.isFinite(num) || num <= 0) return null;
  const formatted = num.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return cu && cu.toUpperCase() !== 'INR' ? `${cu.toUpperCase()} ${formatted}` : `₹${formatted}`;
}

function checkNameHandleMismatch(pn: string | undefined, paLocal: string, paHandle: string): boolean {
  if (!pn || !pn.trim()) return false;
  const pnLower = pn.toLowerCase();
  const localLower = paLocal.toLowerCase();
  const handleLower = paHandle.toLowerCase();

  // Brand claimed in pn doesn't appear anywhere in VPA
  const majorBrands = ['paytm', 'phonepe', 'gpay', 'sbi', 'hdfc', 'icici', 'axis', 'amazon', 'flipkart', 'airtel', 'jio'];
  for (const brand of majorBrands) {
    if (pnLower.includes(brand) && !localLower.includes(brand) && !handleLower.includes(brand)) {
      return true;
    }
  }

  // Personal mobile number VPA paired with non-numeric merchant/support display name
  if (/^\d{10}$/.test(localLower) && MERCHANT_CLAIM_WORDS.some((w) => pnLower.includes(w))) {
    return true;
  }

  // Check meaningful alphabetic tokens (>3 chars) from pn against paLocal
  const pnTokens = pnLower
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 4 && !['enterprise', 'enterprises', 'services', 'service', 'india', 'private', 'limited', 'store', 'shop'].includes(t));

  if (pnTokens.length > 0 && localLower.length >= 4 && !/^\d+$/.test(localLower)) {
    const anyMatch = pnTokens.some((tok) => localLower.includes(tok.slice(0, 4)) || handleLower.includes(tok.slice(0, 4)));
    // Flag mismatch when pn claims an official/merchant identity but has zero lexical overlap with VPA
    if (!anyMatch && MERCHANT_CLAIM_WORDS.some((w) => pnLower.includes(w))) {
      return true;
    }
  }

  return false;
}

/**
 * Static offline analyzer for UPI QR code payloads and non-UPI QR URLs/text.
 * NEVER opens, fetches, resolves, or initiates any payment.
 */
export function analyzeUpiQrPayload(
  rawPayload: string,
  language: LanguageCode = 'en',
  contextSource: QrContextSource = 'unknown'
): QrAnalysisSummary {
  const payload = (rawPayload || '').trim();
  const warnings: string[] = [];
  let riskPoints = 0;

  if (!payload) {
    const emptyMsg: Record<LanguageCode, string> = {
      en: 'QR payload is empty or could not be decoded.',
      hi: 'QR कोड खाली है या पढ़ा नहीं जा सका।',
      bn: 'QR কোডটি খালি বা পড়া যায়নি।',
    };
    return {
      isUpiPayment: false,
      parsed: { rawType: 'malformed' },
      nameHandleMismatch: false,
      personalVpaAsMerchant: false,
      refundWithAmountTrap: false,
      suspiciousNoteKeywords: [],
      contextSource,
      plainLanguageSummary: emptyMsg[language],
      warnings: [emptyMsg[language]],
      riskPoints: 25,
    };
  }

  // 1. Check if this is a UPI URI (upi://pay?...)
  if (/^upi:\/\//i.test(payload)) {
    let parsedUrl: URL | null = null;
    try {
      parsedUrl = new URL(payload);
    } catch {
      parsedUrl = null;
    }

    const hostPath = parsedUrl ? `${parsedUrl.hostname}${parsedUrl.pathname}`.toLowerCase() : '';
    const params = parsedUrl?.searchParams;
    const pa = params?.get('pa')?.trim() || '';
    const pn = params?.get('pn')?.trim() || undefined;
    const am = params?.get('am')?.trim() || undefined;
    const cu = params?.get('cu')?.trim() || 'INR';
    const tn = params?.get('tn')?.trim() || undefined;
    const mc = params?.get('mc')?.trim() || undefined;
    const tr = params?.get('tr')?.trim() || undefined;

    if (!parsedUrl || !hostPath.includes('pay') || !pa || !pa.includes('@')) {
      const malformedMsg: Record<LanguageCode, string> = {
        en: 'Malformed UPI QR code — missing valid payee address (pa) or payment structure. Do not scan in your UPI app.',
        hi: 'अमान्य UPI QR कोड — सही भुगतान पता (pa) नहीं है। इसे अपने UPI ऐप में स्कैन न करें।',
        bn: 'ত্রুটিপূর্ণ UPI QR কোড — বৈধ প্রাপক ঠিকানা (pa) নেই। এটি আপনার UPI অ্যাপে স্ক্যান করবেন না।',
      };
      return {
        isUpiPayment: false,
        parsed: { rawType: 'malformed' },
        nameHandleMismatch: false,
        personalVpaAsMerchant: false,
        refundWithAmountTrap: false,
        suspiciousNoteKeywords: [],
        contextSource,
        plainLanguageSummary: malformedMsg[language],
        warnings: [malformedMsg[language]],
        riskPoints: 45,
      };
    }

    const [paLocal, paHandleRaw] = pa.split('@');
    const paHandle = (paHandleRaw || '').toLowerCase();
    const maskedPa = maskVpaForDisplay(pa);

    // Bank handle interoperability check
    const interop = analyzeInteropIdentifiers(pa, language);
    const lookalikeMatch = detectLookalikeHandle(paHandle);

    if (lookalikeMatch) {
      riskPoints += 38;
      const msg: Record<LanguageCode, string> = {
        en: `Look-alike UPI bank handle detected: ${lookalikeMatch.handle} closely imitates ${lookalikeMatch.resembles}`,
        hi: `नकली मिलता-जुलता UPI बैंक हैंडल मिला: ${lookalikeMatch.handle} असली ${lookalikeMatch.resembles} की नकल करता है`,
        bn: `নকল সদৃশ UPI ব্যাংক হ্যান্ডেল পাওয়া গেছে: ${lookalikeMatch.handle} আসল ${lookalikeMatch.resembles}-এর অনুকরণ করছে`,
      };
      warnings.push(msg[language]);
    } else if (interop.hasUnrecognizedHandle) {
      riskPoints += 22;
      warnings.push(interop.overallLabel);
    }

    // Payee name vs handle mismatch
    const nameHandleMismatch = checkNameHandleMismatch(pn, paLocal, paHandle);
    if (nameHandleMismatch) {
      riskPoints += 22;
      const msg: Record<LanguageCode, string> = {
        en: 'Display name and UPI handle do not match — possible impersonation',
        hi: 'दिखाया गया नाम और UPI हैंडल मेल नहीं खाते — नकली पहचान की आशंका',
        bn: 'প্রদর্শিত নাম ও UPI হ্যান্ডেল মিলছে না — ছদ্মবেশের সম্ভাবনা',
      };
      warnings.push(msg[language]);
    }

    // Personal VPA presented as merchant
    const pnClaimsMerchant = Boolean(
      pn && MERCHANT_CLAIM_WORDS.some((w) => pn.toLowerCase().includes(w))
    );
    const isPersonalPattern =
      /^\d{10}$/.test(paLocal) ||
      (!mc || mc === '0000') && ['okhdfcbank', 'okicici', 'oksbi', 'okaxis', 'ybl', 'ibl', 'axl'].includes(paHandle);
    const personalVpaAsMerchant = pnClaimsMerchant && isPersonalPattern;
    if (personalVpaAsMerchant) {
      riskPoints += 20;
      const msg: Record<LanguageCode, string> = {
        en: 'Personal UPI ID is disguised as a business or official support merchant (no verified merchant code)',
        hi: 'निजी UPI ID को कंपनी या आधिकारिक कस्टमर केयर के रूप में दिखाया जा रहा है',
        bn: 'ব্যক্তিগত UPI ID-কে ব্যবসায়ী বা অফিসিয়াল সাপোর্ট হিসেবে দেখানো হচ্ছে',
      };
      warnings.push(msg[language]);
    }

    // Merchant category code (mc) sanity
    let merchantCategoryWarning: string | undefined;
    if (mc) {
      if (!/^\d{4}$/.test(mc)) {
        riskPoints += 16;
        const msg: Record<LanguageCode, string> = {
          en: `Invalid Merchant Category Code (mc=${mc}) — legitimate merchants use a 4-digit MCC`,
          hi: `अमान्य मर्चेंट श्रेणी कोड (mc=${mc}) — वैध व्यापारियों का 4-अंकीय कोड होता है`,
          bn: `অবৈধ মার্চেন্ট ক্যাটাগরি কোড (mc=${mc}) — বৈধ ব্যবসায়ীদের ৪-অঙ্কের কোড থাকে`,
        };
        merchantCategoryWarning = msg[language];
        warnings.push(msg[language]);
      } else if (mc === '0000' && pnClaimsMerchant) {
        riskPoints += 12;
        const msg: Record<LanguageCode, string> = {
          en: 'Merchant category code is 0000 (person-to-person) despite merchant/support name',
          hi: 'व्यापारी नाम होने के बावजूद मर्चेंट कोड 0000 (निजी खाता) है',
          bn: 'ব্যবসায়ীর নাম থাকা সত্ত্বেও মার্চেন্ট কোড 0000 (ব্যক্তিগত অ্যাকাউন্ট)',
        };
        merchantCategoryWarning = msg[language];
        warnings.push(msg[language]);
      }
    }

    // Transaction note (tn) keywords
    const combinedText = `${tn || ''} ${pn || ''} ${paLocal}`.toLowerCase();
    const suspiciousNoteKeywords = SUSPICIOUS_NOTE_KEYWORDS.filter((kw) =>
      combinedText.includes(kw)
    );
    if (suspiciousNoteKeywords.length > 0) {
      riskPoints += Math.min(28, suspiciousNoteKeywords.length * 14);
      const msg: Record<LanguageCode, string> = {
        en: `Transaction note / label uses scam-bait keywords: ${suspiciousNoteKeywords.join(', ')}`,
        hi: `लेन-देन नोट में धोखाधड़ी वाले शब्द मिले: ${suspiciousNoteKeywords.join(', ')}`,
        bn: `লেনদেনের নোটে প্রতারণামূলক শব্দ পাওয়া গেছে: ${suspiciousNoteKeywords.join(', ')}`,
      };
      warnings.push(msg[language]);
    }

    // Pre-filled amount + refund/receive trap
    const parsedAmount = am ? Number(am) : NaN;
    const hasPositiveAmount = Number.isFinite(parsedAmount) && parsedAmount > 0;
    const mentionsReceiveOrRefund = REFUND_RECEIVE_KEYWORDS.some((kw) => combinedText.includes(kw));
    const refundWithAmountTrap = hasPositiveAmount && mentionsReceiveOrRefund;

    const amountDisplay = formatInrAmount(am, cu);
    if (refundWithAmountTrap) {
      riskPoints += 45;
      const msg: Record<LanguageCode, string> = {
        en: `REFUND SCAM TRAP: Scanning a QR code NEVER receives money. This QR will DEBIT ${amountDisplay} from your bank account!`,
        hi: `रिफंड स्कैम जाल: QR कोड स्कैन करके कभी पैसे नहीं मिलते। यह QR आपके खाते से ${amountDisplay} काट लेगा!`,
        bn: `রিফান্ড স্ক্যাম ফাঁদ: QR কোড স্ক্যান করে কখনো টাকা পাওয়া যায় না। এই QR আপনার অ্যাকাউন্ট থেকে ${amountDisplay} কেটে নেবে!`,
      };
      warnings.unshift(msg[language]);
    } else if (hasPositiveAmount) {
      riskPoints += 10;
      const msg: Record<LanguageCode, string> = {
        en: `QR pre-fills an outgoing payment of ${amountDisplay} — verify the amount before entering your UPI PIN`,
        hi: `इस QR में ${amountDisplay} भुगतान की राशि पहले से भरी है — UPI पिन डालने से पहले राशि जांचें`,
        bn: `এই QR-এ ${amountDisplay} পেমেন্টের পরিমাণ আগে থেকেই বসানো আছে — পিন দেওয়ার আগে যাচাই করুন`,
      };
      warnings.push(msg[language]);
    }

    // Physical sticker tampering advisory
    if (contextSource === 'sticker') {
      const msg: Record<LanguageCode, string> = {
        en: 'Sticker QR check: inspect the physical standee to ensure a fraudster has not pasted a fake sticker on top of the shopkeeper’s original QR.',
        hi: 'स्टिकर QR जांच: जांच लें कि किसी ठग ने दुकानदार के असली QR के ऊपर नकली स्टिकर तो नहीं चिपकाया है।',
        bn: 'স্টিকার QR যাচাই: পরীক্ষা করুন কেউ দোকানদারের আসল QR-এর উপরে নকল স্টিকার লাগিয়ে দিয়েছে কিনা।',
      };
      warnings.push(msg[language]);
    }

    // Plain-language summary
    const recipientText = pn ? `${pn} (${maskedPa})` : maskedPa;
    const mismatchSentence: Record<LanguageCode, string> = {
      en: nameHandleMismatch ? ' Name and handle do not match.' : '',
      hi: nameHandleMismatch ? ' नाम और हैंडल मेल नहीं खाते।' : '',
      bn: nameHandleMismatch ? ' নাম এবং হ্যান্ডেল মিলছে না।' : '',
    };
    const plainLanguageSummary = amountDisplay
      ? {
          en: `This QR will ask you to PAY ${amountDisplay} to ${recipientText}.${mismatchSentence.en}`,
          hi: `यह QR आपसे ${recipientText} को ${amountDisplay} भुगतान करने को कहेगा।${mismatchSentence.hi}`,
          bn: `এই QR আপনাকে ${recipientText}-কে ${amountDisplay} পরিশোধ করতে বলবে।${mismatchSentence.bn}`,
        }[language]
      : {
          en: `This QR opens an outgoing UPI payment to ${recipientText} (amount entered by you).${mismatchSentence.en}`,
          hi: `यह QR ${recipientText} को पैसे भेजने का अनुरोध खोलेगा।${mismatchSentence.hi}`,
          bn: `এই QR ${recipientText}-কে টাকা পাঠানোর পেমেন্ট খুলবে।${mismatchSentence.bn}`,
        }[language];

    return {
      isUpiPayment: true,
      parsed: {
        rawType: 'upi',
        maskedPa,
        handle: `@${paHandle}`,
        pn,
        am,
        cu,
        tn,
        mc,
        tr,
      },
      lookalikeMatch,
      nameHandleMismatch,
      personalVpaAsMerchant,
      refundWithAmountTrap,
      suspiciousNoteKeywords,
      merchantCategoryWarning,
      contextSource,
      plainLanguageSummary,
      warnings,
      riskPoints: Math.min(100, riskPoints),
    };
  }

  // 2. Non-UPI URL payload -> static URL analysis only (never opened or fetched)
  const urlCheck = analyzeUrlsInText(payload);
  if (urlCheck.urlsFound > 0) {
    riskPoints = Math.min(100, urlCheck.totalUrlRiskPoints + (urlCheck.totalUrlRiskPoints > 0 ? 15 : 0));
    const first = urlCheck.findings[0];
    const summaryMap: Record<LanguageCode, string> = {
      en: `This is NOT a UPI payment QR — it contains a web link to ${first.hostname}. Links are inspected statically and never opened.`,
      hi: `यह UPI भुगतान QR नहीं है — इसमें ${first.hostname} का वेब लिंक है। लिंक को खोले बिना सुरक्षित जांचा गया है।`,
      bn: `এটি UPI পেমেন্ট QR নয় — এতে ${first.hostname}-এর ওয়েব লিংক আছে। লিংকটি না খুলেই নিরাপদে যাচাই করা হয়েছে।`,
    };
    if (!first.isOfficialAllowlisted) {
      warnings.push(
        ...first.flags.map((f) => `QR link flag: ${f.replace(/_/g, ' ')}`)
      );
    }
    return {
      isUpiPayment: false,
      parsed: {
        rawType: 'url',
        url: first.displayUrl,
      },
      nameHandleMismatch: false,
      personalVpaAsMerchant: false,
      refundWithAmountTrap: false,
      suspiciousNoteKeywords: [],
      contextSource,
      plainLanguageSummary: summaryMap[language],
      warnings,
      riskPoints,
    };
  }

  // 3. Plain non-UPI text payload
  const textSummary: Record<LanguageCode, string> = {
    en: 'This QR contains plain text rather than a standard UPI payment code. Treat unexpected payment instructions cautiously.',
    hi: 'इस QR में सामान्य टेक्स्ट है, मानक UPI भुगतान कोड नहीं। अनजान भुगतान निर्देशों से सावधान रहें।',
    bn: 'এই QR-এ সাধারণ লেখা আছে, কোনো মানক UPI পেমেন্ট কোড নয়। অজানা পেমেন্ট নির্দেশে সতর্ক থাকুন।',
  };

  return {
    isUpiPayment: false,
    parsed: { rawType: 'text' },
    nameHandleMismatch: false,
    personalVpaAsMerchant: false,
    refundWithAmountTrap: false,
    suspiciousNoteKeywords: [],
    contextSource,
    plainLanguageSummary: textSummary[language],
    warnings: [],
    riskPoints: 15,
  };
}

export function extractRawVpaFromQrPayload(rawPayload: string): string | null {
  const trimmed = (rawPayload || '').trim();
  if (!/^upi:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    const pa = parsed.searchParams.get('pa')?.trim() || '';
    return pa.includes('@') ? pa : null;
  } catch {
    return null;
  }
}

export function buildQrScamAnalysisResult(params: {
  rawPayload: string;
  qrSource: QrContextSource;
  language: LanguageCode;
  consent: ConsentOptions;
}): { result: ScamAnalysisResult; rawVpa: string | null } {
  const qrSummary = analyzeUpiQrPayload(params.rawPayload, params.language, params.qrSource);
  const rawVpa = extractRawVpaFromQrPayload(params.rawPayload);
  const masking = maskSensitiveData(params.rawPayload);
  const urlAnalysis = analyzeUrlsInText(params.rawPayload);
  const interopAnalysis = rawVpa ? analyzeInteropIdentifiers(rawVpa, params.language) : undefined;

  const riskScore = Math.max(0, Math.min(100, qrSummary.riskPoints));
  let verdict: Verdict = 'SAFE';
  if (riskScore >= 65 || qrSummary.refundWithAmountTrap) {
    verdict = 'SCAM';
  } else if (riskScore >= 30 || Boolean(qrSummary.lookalikeMatch)) {
    verdict = 'SUSPICIOUS';
  } else if (qrSummary.parsed.rawType === 'malformed' || qrSummary.parsed.rawType === 'text') {
    verdict = 'UNCERTAIN';
  }

  const actionsMap: Record<LanguageCode, string[]> = {
    en:
      verdict === 'SCAM' || verdict === 'SUSPICIOUS'
        ? [
            'Do NOT scan this QR in your UPI app or enter your UPI PIN.',
            'Remember: scanning a QR code can ONLY send money out — it NEVER receives refunds.',
            'Verify the shopkeeper or bank directly through an official phone number.',
          ]
        : [
            'Confirm the displayed payee name and amount on your UPI app before entering your PIN.',
            'Check physical shop standees to ensure no sticker has been pasted over the original QR.',
          ],
    hi:
      verdict === 'SCAM' || verdict === 'SUSPICIOUS'
        ? [
            'इस QR को अपने UPI ऐप में स्कैन न करें और UPI पिन न डालें।',
            'याद रखें: QR कोड स्कैन करने से पैसे केवल कटते हैं, कभी मिलते नहीं हैं।',
            'दुकानदार या बैंक के आधिकारिक नंबर से सीधे पुष्टि करें।',
          ]
        : [
            'UPI पिन डालने से पहले अपने ऐप पर दिखने वाला नाम और राशि जांच लें।',
            'दुकान के स्टैंड पर जांचें कि असली QR के ऊपर कोई नकली स्टिकर न चिपका हो।',
          ],
    bn:
      verdict === 'SCAM' || verdict === 'SUSPICIOUS'
        ? [
            'এই QR আপনার UPI অ্যাপে স্ক্যান করবেন না এবং UPI পিন দেবেন না।',
            'মনে রাখবেন: QR স্ক্যান করলে শুধু টাকা কাটা যায়, কখনো টাকা পাওয়া যায় না।',
            'দোকানদার বা ব্যাংকের অফিসিয়াল নম্বরে সরাসরি যাচাই করুন।',
          ]
        : [
            'UPI পিন দেওয়ার আগে আপনার অ্যাপে প্রাপকের নাম ও টাকার পরিমাণ মিলিয়ে নিন।',
            'দোকানের স্ট্যান্ডে আসল QR-এর উপরে কোনো নকল স্টিকার বসানো আছে কিনা দেখুন।',
          ],
  };

  const disclaimerMap: Record<LanguageCode, string> = {
    en: 'Advisory only: Parakh inspects QR payloads statically without opening links or initiating payments. Always confirm the payee in your official UPI app.',
    hi: 'केवल सलाह हेतु: परख QR को बिना खोले या भुगतान किए सुरक्षित रूप से जांचता है। भुगतान से पहले हमेशा अपने आधिकारिक UPI ऐप में नाम जांचें।',
    bn: 'শুধুমাত্র পরামর্শের জন্য: পরখ কোনো লিংক না খুলে বা পেমেন্ট না করেই QR নিরাপদে যাচাই করে। পেমেন্টের আগে সবসময় আপনার অফিসিয়াল UPI অ্যাপে প্রাপকের নাম মিলিয়ে নিন।',
  };

  const trustScoreBreakdown = computeTrustScoreBreakdown({
    ruleSignalPoints: riskScore,
    urlAnalysis,
    interopAnalysis,
    aiIncluded: false,
    language: params.language,
  });

  const maskedSummaryText = qrSummary.isUpiPayment
    ? `UPI QR → ${qrSummary.parsed.pn ? `${qrSummary.parsed.pn} · ` : ''}${qrSummary.parsed.maskedPa || '[UPI_ID_MASKED]'}${qrSummary.parsed.am ? ` · ₹${qrSummary.parsed.am}` : ''}${qrSummary.parsed.tn ? ` · ${qrSummary.parsed.tn}` : ''}`
    : masking.maskedText || '[QR_PAYLOAD]';

  const result: ScamAnalysisResult = {
    id: `qr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    verdict,
    riskScore,
    confidence: riskScore >= 65 ? 'HIGH' : riskScore >= 30 ? 'MEDIUM' : 'LOW',
    warningSigns: qrSummary.warnings,
    explanation: qrSummary.plainLanguageSummary,
    recommendedActions: actionsMap[params.language],
    humanReviewRecommended: verdict !== 'SAFE',
    assessmentSource: 'offline_rules',
    maskedText: maskedSummaryText,
    redactions: masking.redactions,
    inputType: 'qr',
    language: params.language,
    urlAnalysis,
    interopAnalysis,
    trustScoreBreakdown,
    qrAnalysis: qrSummary,
    consentSnapshot: params.consent,
    advisoryDisclaimer: disclaimerMap[params.language],
    createdAt: new Date().toISOString(),
  };

  return { result, rawVpa };
}

