export type LanguageCode = 'en' | 'hi' | 'bn';

export type UserRole = 'citizen' | 'reviewer' | 'admin';

export type ActorRole = 'citizen' | 'helper' | 'reviewer' | 'admin';

export type InputType = 'sms' | 'whatsapp' | 'url' | 'upi_request' | 'image' | 'qr';

export type Verdict = 'SAFE' | 'SUSPICIOUS' | 'SCAM' | 'UNCERTAIN';

export type ConfidenceLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export type AssessmentSource = 'hybrid_ai' | 'rule_based_fallback' | 'offline_rules';

export type ReviewCaseStatus = 'PENDING' | 'REVIEWED' | 'ESCALATED' | 'CLOSED';

export type ReviewerRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export type VpaReputationStatus = 'unverified' | 'reported' | 'confirmed_scam' | 'verified_genuine';

export type QrContextSource = 'sticker' | 'screen' | 'unknown';

export type AuditEventType =
  | 'SCAM_CHECK'
  | 'CONSENT_GRANTED'
  | 'CONSENT_REVOKED'
  | 'HISTORY_DELETED'
  | 'REVIEW_SUBMITTED'
  | 'REVIEW_UPDATED'
  | 'REVIEW_DECISION'
  | 'REVIEWER_GRANTED'
  | 'EVIDENCE_REVIEWED'
  | 'ACCOUNT_LINKED'
  | 'ACCOUNT_DELETED'
  | 'DATA_EXPORTED'
  | 'OFFLINE_QUEUE_SUBMITTED';

export interface RedactionSummary {
  type: 'phone' | 'upi_id' | 'account' | 'aadhaar' | 'pan' | 'otp' | 'card' | 'email';
  count: number;
}

export interface MaskingResult {
  maskedText: string;
  redactions: RedactionSummary[];
  totalRedacted: number;
}

export interface UrlFinding {
  rawUrl: string;
  displayUrl: string;
  hostname: string;
  riskPoints: number;
  flags: string[];
  isOfficialAllowlisted: boolean;
}

export interface UrlAnalysisSummary {
  urlsFound: number;
  findings: UrlFinding[];
  totalUrlRiskPoints: number;
}

export type InteropFindingKind = 'upi_handle' | 'ifsc_code';

export type InteropRecognitionStatus = 'recognized' | 'unrecognized';

export interface InteropFinding {
  kind: InteropFindingKind;
  identifier: string;
  status: InteropRecognitionStatus;
  bankName?: string;
  riskPoints: number;
  summaryLabel: string;
}

export interface InteropCheckSummary {
  identifiersFound: number;
  findings: InteropFinding[];
  totalInteropRiskPoints: number;
  overallLabel: string;
  hasUnrecognizedHandle: boolean;
}

export interface TrustSignalScore {
  key: 'rules' | 'url' | 'bank_handle' | 'ai';
  weight: number;
  points: number;
  status: 'clear' | 'warning' | 'danger' | 'skipped';
  detail: string;
}

export interface TrustScoreBreakdown {
  totalRiskScore: number;
  aiIncluded: boolean;
  signals: TrustSignalScore[];
}

export interface QrParsedPayload {
  rawType: 'upi' | 'url' | 'text' | 'malformed';
  maskedPa?: string;
  handle?: string;
  pn?: string;
  am?: string;
  cu?: string;
  tn?: string;
  mc?: string;
  tr?: string;
  url?: string;
}

export interface QrLookalikeFinding {
  handle: string;
  resembles: string;
  distance: number;
}

export interface QrAnalysisSummary {
  isUpiPayment: boolean;
  parsed: QrParsedPayload;
  lookalikeMatch?: QrLookalikeFinding;
  nameHandleMismatch: boolean;
  personalVpaAsMerchant: boolean;
  refundWithAmountTrap: boolean;
  suspiciousNoteKeywords: string[];
  merchantCategoryWarning?: string;
  contextSource: QrContextSource;
  plainLanguageSummary: string;
  warnings: string[];
  riskPoints: number;
}

export interface VpaReputationSummary {
  vpaHash?: string;
  found?: boolean;
  reportCount: number;
  status: VpaReputationStatus;
  reviewedByName?: string;
  verifiedByName?: string;
  updatedAt?: string;
  verifiedAt?: string;
}

export interface ConsentOptions {
  allowExternalAi: boolean;
  allowStorage: boolean;
  allowHumanReview: boolean;
  policyVersion: string;
}

export interface ScamAnalysisResult {
  id: string;
  verdict: Verdict;
  riskScore: number;
  confidence: ConfidenceLevel;
  warningSigns: string[];
  explanation: string;
  recommendedActions: string[];
  humanReviewRecommended: boolean;
  assessmentSource: AssessmentSource;
  aiProviderUsed?: string;
  fallbackReason?: string;
  maskedText: string;
  redactions: RedactionSummary[];
  inputType: InputType;
  language: LanguageCode;
  urlAnalysis: UrlAnalysisSummary;
  interopAnalysis?: InteropCheckSummary;
  trustScoreBreakdown?: TrustScoreBreakdown;
  qrAnalysis?: QrAnalysisSummary;
  vpaReputation?: VpaReputationSummary;
  ocrEngine?: 'gemini_vision' | 'tesseract_fallback';
  ocrSource?: 'gemini_vision' | 'tesseract_local';
  evidencePath?: string;
  consentSnapshot: ConsentOptions;
  advisoryDisclaimer: string;
  createdAt: string;
}

export interface AnalyzeRequestPayload {
  message: string;
  inputType: InputType;
  language: LanguageCode;
  consent: ConsentOptions;
  actorRole?: 'citizen' | 'helper';
}

export interface OfflineQueueItem {
  id: string;
  maskedText: string;
  inputType: InputType;
  language: LanguageCode;
  localPreviewVerdict: Verdict;
  localPreviewScore: number;
  createdAt: string;
  redactions: RedactionSummary[];
}

export interface ReviewCaseRecord {
  id: string;
  userId: string;
  analysisId: string;
  maskedText: string;
  inputType: InputType;
  language: LanguageCode;
  aiVerdict: Verdict;
  riskScore: number;
  consentHumanReview: boolean;
  status: ReviewCaseStatus;
  humanVerdict?: Verdict;
  agreesWithAi?: boolean;
  reviewerNotes?: string;
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewedByPhoto?: string;
  reviewedAt?: string;
  evidencePath?: string;
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  eventType: AuditEventType;
  actorRole: ActorRole;
  summary: string;
  relatedAnalysisId?: string;
  createdAt: string;
}

export interface ConsentLedgerRecord {
  id: string;
  inputType: InputType;
  language: LanguageCode;
  allowExternalAi: boolean;
  allowStorage: boolean;
  allowHumanReview: boolean;
  policyVersion: string;
  createdAt: string;
}

export interface ReviewerRequestRecord {
  uid: string;
  name: string;
  organisation: string;
  reason: string;
  email: string;
  status: ReviewerRequestStatus;
  createdAt: string;
  decidedAt?: string;
  decidedByUid?: string;
  decidedByName?: string;
  reviewedAt?: string;
  reviewedBy?: string;
}

export interface SafetyBadge {
  id: string;
  earned: boolean;
}

export interface SafetyProgressSummary {
  safetyScore: number;
  streakDays: number;
  totalChecks: number;
  scamsCaught: number;
  badges: SafetyBadge[];
}

export interface SyntheticTestCase {
  id: string;
  number: number;
  title: string;
  category: string;
  inputType: InputType;
  language: LanguageCode;
  sampleMessage: string;
  expectedVerdicts: Verdict[];
  notes: string;
}

export interface ProviderHealthStatus {
  status: 'ok' | 'degraded';
  activeProvider: string;
  aiConfigured: boolean;
  ruleEngineReady: boolean;
  firestoreEnabled: boolean;
  mysqlSchemaAvailable: boolean;
  emulated?: boolean;
  emulatorMode?: boolean;
  timestamp: string;
}
