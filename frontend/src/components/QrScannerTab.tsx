import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Flag,
  Loader2,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  Upload,
  VideoOff,
} from 'lucide-react';
import { buildQrScamAnalysisResult } from '../../../shared/upiQrAnalyzer';
import type {
  ConsentOptions,
  LanguageCode,
  QrContextSource,
  ScamAnalysisResult,
  VpaReputationSummary,
} from '../../../shared/types';
import { useApp } from '../contexts/AppContext';
import { lookupVpaReputation, reportVpaReputationRequest } from '../services/api';
import { VerdictBadge } from './VerdictBadge';
import { VerifiedReviewerBadge } from './VerifiedReviewerBadge';

interface QrScannerTabProps {
  consent: ConsentOptions;
  language: LanguageCode;
  onOpenFullResult: (result: ScamAnalysisResult) => void;
}

declare global {
  interface Window {
    BarcodeDetector?: new (options?: { formats?: string[] }) => {
      detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
    };
  }
}

async function decodeQrFromCanvas(canvas: HTMLCanvasElement): Promise<string | null> {
  if (typeof window !== 'undefined' && window.BarcodeDetector) {
    try {
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      const hits = await detector.detect(canvas);
      const val = hits.find((h) => h.rawValue)?.rawValue;
      if (val) return val;
    } catch {
      // Fall through to jsQR
    }
  }

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const mod = await import('jsqr');
  const jsQR = mod.default;
  const decoded = jsQR(imageData.data, imageData.width, imageData.height);
  return decoded?.data ?? null;
}

async function decodeQrFromImageFile(file: File): Promise<string | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not load QR image.'));
      el.src = url;
    });

    const maxSide = 1200;
    const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await decodeQrFromCanvas(canvas);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const QrScannerTab: React.FC<QrScannerTabProps> = ({
  consent,
  language,
  onOpenFullResult,
}) => {
  const { t, isOnline, isVerifiedCitizen, getAuthToken } = useApp();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);

  const [qrSource, setQrSource] = useState<QrContextSource>('screen');
  const [cameraActive, setCameraActive] = useState(false);
  const [decoding, setDecoding] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [rawVpaForReport, setRawVpaForReport] = useState<string | null>(null);
  const [qrResult, setQrResult] = useState<ScamAnalysisResult | null>(null);
  const [reputation, setReputation] = useState<VpaReputationSummary | null>(null);
  const [reportConsent, setReportConsent] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reportMsg, setReportMsg] = useState<string | null>(null);

  const stopCamera = () => {
    if (scanTimerRef.current) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    return () => stopCamera();
  }, []);

  const inspectDecodedPayload = async (rawPayload: string) => {
    setErrorMsg(null);
    setReportMsg(null);
    setReportConsent(false);

    const { result: analyzed, rawVpa } = buildQrScamAnalysisResult({
      rawPayload,
      qrSource,
      language,
      consent,
    });

    setRawVpaForReport(rawVpa);

    let rep: VpaReputationSummary | null = null;
    if (rawVpa && isOnline) {
      rep = await lookupVpaReputation(rawVpa, isOnline);
    }
    setReputation(rep);

    const enriched: ScamAnalysisResult = {
      ...analyzed,
      vpaReputation: rep ?? undefined,
    };
    setQrResult(enriched);
  };

  const handleUploadQrFile = async (file: File | undefined) => {
    if (!file) return;
    setDecoding(true);
    setErrorMsg(null);
    try {
      const payload = await decodeQrFromImageFile(file);
      if (!payload) {
        setErrorMsg(t.qr.noQrFound);
        return;
      }
      await inspectDecodedPayload(payload);
    } catch {
      setErrorMsg(t.qr.noQrFound);
    } finally {
      setDecoding(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleStartCamera = async () => {
    setErrorMsg(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg(t.qr.cameraUnavailable);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);

      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      });

      const canvas = document.createElement('canvas');
      scanTimerRef.current = window.setInterval(async () => {
        const video = videoRef.current;
        if (!video || video.readyState < 2 || video.videoWidth === 0) return;
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const found = await decodeQrFromCanvas(canvas);
        if (found) {
          stopCamera();
          await inspectDecodedPayload(found);
        }
      }, 450);
    } catch {
      setErrorMsg(t.qr.cameraUnavailable);
      stopCamera();
    }
  };

  const handleReportQr = async () => {
    if (!rawVpaForReport || !reportConsent) return;
    setReporting(true);
    setReportMsg(null);
    setErrorMsg(null);
    try {
      const token = await getAuthToken();
      if (!token) {
        setErrorMsg(t.qr.signInToReport);
        return;
      }
      const updated = await reportVpaReputationRequest(rawVpaForReport, token);
      setReputation(updated);
      setQrResult((prev) => (prev ? { ...prev, vpaReputation: updated } : prev));
      setReportMsg(t.qr.reportSuccess);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not report this QR right now.');
    } finally {
      setReporting(false);
    }
  };

  return (
    <div data-testid="qr-scanner-panel" className="space-y-5">
      <section className="rounded-2xl border border-[#DDD5C5] bg-[#FFFDF8] p-5 sm:p-6 space-y-5">
        <div className="space-y-1">
          <h2 className="font-display text-lg sm:text-xl font-bold text-[#132A23] flex items-center gap-2">
            <QrCode className="w-5 h-5 text-[#C84620]" aria-hidden={true} />
            {t.qr.title}
          </h2>
          <p className="text-xs sm:text-sm text-[#57534E]">{t.qr.subtitle}</p>
        </div>

        {/* Sticker vs Screen Context Prompt */}
        <div className="space-y-2">
          <p className="text-sm font-semibold text-[#132A23]">{t.qr.contextQuestion}</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {(
              [
                { value: 'sticker', label: t.qr.contextSticker },
                { value: 'screen', label: t.qr.contextScreen },
                { value: 'unknown', label: t.qr.contextUnknown },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setQrSource(opt.value)}
                className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-semibold text-left transition-colors ${
                  qrSource === opt.value
                    ? 'border-[#C84620] bg-[#FFF5F0] text-[#9A3412]'
                    : 'border-[#DDD5C5] bg-[#F7F3EA] text-[#132A23] hover:bg-[#EFE9DC]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Upload QR Image or Scan Camera */}
        <div className="flex flex-wrap gap-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            data-testid="qr-file-input"
            className="sr-only"
            onChange={(e) => void handleUploadQrFile(e.target.files?.[0])}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 min-h-[46px] px-5 py-2.5 rounded-xl bg-[#C84620] text-white text-sm font-bold hover:bg-[#AD3A18]"
          >
            <Upload className="w-4 h-4" aria-hidden={true} />
            {t.qr.uploadQrBtn}
          </button>

          {cameraActive ? (
            <button
              type="button"
              onClick={stopCamera}
              className="inline-flex items-center gap-2 min-h-[46px] px-5 py-2.5 rounded-xl border border-[#B91C1C] bg-[#FEF2F2] text-[#991B1B] text-sm font-bold"
            >
              <VideoOff className="w-4 h-4" aria-hidden={true} />
              {t.qr.stopCameraBtn}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleStartCamera()}
              className="inline-flex items-center gap-2 min-h-[46px] px-5 py-2.5 rounded-xl border border-[#132A23] bg-[#FFFDF8] text-[#132A23] text-sm font-bold hover:bg-[#EFE9DC]"
            >
              <Camera className="w-4 h-4" aria-hidden={true} />
              {t.qr.scanCameraBtn}
            </button>
          )}
        </div>

        {cameraActive && (
          <div className="rounded-xl overflow-hidden border border-[#DDD5C5] bg-black max-w-md">
            <video ref={videoRef} playsInline muted className="w-full h-64 object-cover" />
          </div>
        )}

        <p className="text-xs text-[#57534E] flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-[#1E4D3B] shrink-0" aria-hidden={true} />
          {t.qr.neverPaysNotice}
        </p>

        {decoding && (
          <div className="flex items-center gap-2 text-sm text-[#1E4D3B] font-medium">
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden={true} />
            {t.qr.decodingQr}
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl border border-[#DC2626]/30 bg-[#FEF2F2] p-3.5 text-sm text-[#991B1B] flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden={true} />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>

      {/* Decoded QR Verdict & Reputation Panel */}
      {qrResult && qrResult.qrAnalysis && (
        <section
          data-testid="qr-decoded-result"
          className="rounded-2xl border border-[#DDD5C5] bg-[#FFFDF8] p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-display text-lg font-bold text-[#132A23]">{t.qr.decodedTitle}</h3>
            <VerdictBadge verdict={qrResult.verdict} label={t.result.verdicts[qrResult.verdict].label} />
          </div>

          <p className="text-sm text-[#132A23] leading-relaxed font-medium">
            {qrResult.explanation}
          </p>

          {/* Parsed static fields (masked VPA only!) */}
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs sm:text-sm bg-[#F7F3EA] border border-[#E6DFD0] rounded-xl p-4">
            <div>
              <dt className="text-[#57534E] font-medium">{t.qr.maskedVpaLabel}</dt>
              <dd className="font-mono font-semibold text-[#132A23] mt-0.5">
                {qrResult.qrAnalysis.parsed.maskedPa || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[#57534E] font-medium">{t.qr.merchantLabel}</dt>
              <dd className="font-semibold text-[#132A23] mt-0.5">
                {qrResult.qrAnalysis.parsed.pn || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[#57534E] font-medium">{t.qr.amountLabel}</dt>
              <dd className="font-mono font-semibold text-[#132A23] mt-0.5">
                {qrResult.qrAnalysis.parsed.am
                  ? `₹${qrResult.qrAnalysis.parsed.am} (${qrResult.qrAnalysis.parsed.cu || 'INR'})`
                  : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[#57534E] font-medium">{t.qr.noteLabel}</dt>
              <dd className="text-[#132A23] mt-0.5">
                {qrResult.qrAnalysis.parsed.tn || '—'}
              </dd>
            </div>
          </dl>

          {qrResult.warningSigns.length > 0 && (
            <ul className="space-y-2 text-sm text-[#991B1B] bg-[#FEF2F2] border border-[#DC2626]/20 rounded-xl p-4">
              {qrResult.warningSigns.map((w, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden={true} />
                  <span>{w}</span>
                </li>
              ))}
            </ul>
          )}

          {/* VPA Reputation Badge Area */}
          {rawVpaForReport && (
            <div
              data-testid="qr-reputation-panel"
              className="rounded-xl border border-[#DDD5C5] bg-[#F7F3EA] p-4 space-y-3"
            >
              <h4 className="text-sm font-bold text-[#132A23]">{t.qr.reputationTitle}</h4>

              <div className="flex flex-wrap items-center gap-2.5 text-xs sm:text-sm">
                {reputation && reputation.reportCount > 0 ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FEF3C7] text-[#92400E] font-semibold">
                    <Flag className="w-3.5 h-3.5" aria-hidden={true} />
                    {t.qr.reportedByPrefix} {reputation.reportCount} {t.qr.reportedBySuffix}
                  </span>
                ) : (
                  <span className="text-[#57534E]">{t.qr.unverifiedVpa}</span>
                )}

                {reputation?.status === 'confirmed_scam' && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FEE2E2] text-[#991B1B] font-bold">
                    <ShieldAlert className="w-4 h-4" aria-hidden={true} />
                    {t.qr.confirmedScamBadge}
                  </span>
                )}

                {reputation?.status === 'verified_genuine' && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#ECF5F0] text-[#1E4D3B] font-bold">
                    <CheckCircle2 className="w-4 h-4" aria-hidden={true} />
                    {t.qr.verifiedGenuineBadge}
                  </span>
                )}

                {reputation?.reviewedByName && (
                  <VerifiedReviewerBadge reviewerName={reputation.reviewedByName} compact />
                )}
              </div>

              {/* Consent-gated Report this QR */}
              {isVerifiedCitizen ? (
                <div className="pt-2 border-t border-[#E6DFD0] space-y-2.5">
                  <label className="flex items-start gap-2 text-xs text-[#44403C] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={reportConsent}
                      onChange={(e) => setReportConsent(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded border-[#132A23] text-[#C84620]"
                    />
                    <span>{t.qr.reportConsentLabel}</span>
                  </label>
                  <button
                    type="button"
                    disabled={!reportConsent || reporting || !isOnline}
                    onClick={() => void handleReportQr()}
                    className="inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-lg bg-[#132A23] text-white text-xs font-semibold hover:bg-[#1E3F35] disabled:opacity-50"
                  >
                    <Flag className="w-3.5 h-3.5" aria-hidden={true} />
                    {t.qr.reportQrBtn}
                  </button>
                  {reportMsg && <p className="text-xs font-semibold text-[#1E4D3B]">{reportMsg}</p>}
                </div>
              ) : (
                <p className="text-xs text-[#57534E]">
                  {t.qr.signInToReport}{' '}
                  <Link to="/account" className="text-[#C84620] font-semibold underline">
                    {t.nav.signIn}
                  </Link>
                </p>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => onOpenFullResult(qrResult)}
            data-testid="qr-open-full-result-btn"
            className="w-full inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-3 rounded-xl bg-[#132A23] text-white text-sm font-bold hover:bg-[#1E3F35]"
          >
            {t.qr.openFullResult}
          </button>
        </section>
      )}
    </div>
  );
};
