import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  FileImage,
  Loader2,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { runRuleBasedAnalysis } from '../../../shared/ruleEngine';
import type { ConsentOptions, LanguageCode, ScamAnalysisResult } from '../../../shared/types';
import { useApp } from '../contexts/AppContext';
import { analyzeImageRequest } from '../services/api';

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_DIMENSION = 1280;

interface EvidenceUploaderProps {
  consent: ConsentOptions;
  language: LanguageCode;
  onResultReady: (result: ScamAnalysisResult, pendingEvidenceBlob?: Blob) => void;
  onPasteInstead: () => void;
}

/**
 * Resizes an image to max 1280px and re-encodes through an HTML canvas,
 * stripping EXIF/GPS metadata entirely on the user's device before upload.
 */
async function stripExifAndResize(file: File): Promise<{
  blob: Blob;
  dataUrl: string;
  mimeType: string;
}> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image file.'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, MAX_DIMENSION / Math.max(img.width || 1, img.height || 1));
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable.');
    ctx.drawImage(img, 0, 0, targetW, targetH);

    // Prefer WebP; fall back to PNG if browser canvas doesn't encode WebP
    const outBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => {
          if (b) return resolve(b);
          canvas.toBlob(
            (pngBlob) => {
              if (pngBlob) resolve(pngBlob);
              else reject(new Error('Failed to encode sanitized image.'));
            },
            'image/png'
          );
        },
        'image/webp',
        0.86
      );
    });

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read sanitized image.'));
      reader.readAsDataURL(outBlob);
    });

    return {
      blob: outBlob,
      dataUrl,
      mimeType: outBlob.type || 'image/webp',
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function runBrowserTesseractFallback(dataUrl: string): Promise<string> {
  const mod = await import('tesseract.js');
  const recognize = mod.recognize ?? mod.default?.recognize;
  if (!recognize) {
    throw new Error('Local OCR engine unavailable.');
  }
  const result = await recognize(dataUrl, 'eng+hin+ben');
  return (result?.data?.text || '').trim();
}

export const EvidenceUploader: React.FC<EvidenceUploaderProps> = ({
  consent,
  language,
  onResultReady,
  onPasteInstead,
}) => {
  const { t, isOnline } = useApp();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [sanitizedBlob, setSanitizedBlob] = useState<Blob | null>(null);
  const [sanitizedDataUrl, setSanitizedDataUrl] = useState<string | null>(null);
  const [sanitizedMime, setSanitizedMime] = useState<string>('image/webp');
  const [allowVisionAi, setAllowVisionAi] = useState(true);
  const [shareWithReviewer, setShareWithReviewer] = useState(false); // Strictly OFF by default
  const [isDragging, setIsDragging] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const clearSelection = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(null);
    setPreviewUrl(null);
    setSanitizedBlob(null);
    setSanitizedDataUrl(null);
    setErrorMessage(null);
    setStatusMessage(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  };

  const handleFilePicked = async (file: File | undefined) => {
    if (!file) return;
    setErrorMessage(null);
    setStatusMessage(null);

    const lowerName = file.name.toLowerCase();
    if (
      !ALLOWED_MIMES.has(file.type) ||
      lowerName.endsWith('.svg') ||
      lowerName.endsWith('.svgz')
    ) {
      setErrorMessage(t.evidence.invalidFileError);
      return;
    }

    if (file.size > MAX_BYTES) {
      setErrorMessage(t.evidence.sizeError);
      return;
    }

    try {
      const sanitized = await stripExifAndResize(file);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setSelectedFile(file);
      setSanitizedBlob(sanitized.blob);
      setSanitizedDataUrl(sanitized.dataUrl);
      setSanitizedMime(sanitized.mimeType);
      setPreviewUrl(URL.createObjectURL(sanitized.blob));
    } catch {
      setErrorMessage(t.evidence.invalidFileError);
    }
  };

  const handleAnalyzeScreenshot = async () => {
    if (!sanitizedDataUrl || !selectedFile) return;
    setAnalyzing(true);
    setErrorMessage(null);
    setStatusMessage(null);

    const effectiveConsent: ConsentOptions = {
      ...consent,
      allowExternalAi: allowVisionAi,
    };

    try {
      // 1. Try server vision OCR first when online & vision OCR enabled
      if (isOnline && effectiveConsent.allowExternalAi) {
        const apiOutcome = await analyzeImageRequest({
          imageBase64: sanitizedDataUrl,
          mimeType: sanitizedMime,
          fileName:
            selectedFile.name.replace(/\.[^.]+$/, '') +
            (sanitizedMime === 'image/png' ? '.png' : '.webp'),
          language,
          consent: effectiveConsent,
          isOnline,
        });
        if (apiOutcome.ok) {
          onResultReady(apiOutcome.result, shareWithReviewer && sanitizedBlob ? sanitizedBlob : undefined);
          return;
        }
        // If image itself failed security validation (400), show exact error immediately
        if (
          apiOutcome.code === 'SVG_NOT_ALLOWED' ||
          apiOutcome.code === 'MIME_MISMATCH' ||
          apiOutcome.code === 'EXTENSION_MISMATCH' ||
          apiOutcome.code === 'IMAGE_TOO_LARGE' ||
          apiOutcome.code === 'UNSUPPORTED_MAGIC_BYTES'
        ) {
          setErrorMessage(apiOutcome.error);
          return;
        }
      }

      // 2. Offline or no-AI-key fallback: lazy-load tesseract.js in browser
      setStatusMessage(t.evidence.ocrFallbackNote);
      let extractedText = '';
      try {
        extractedText = await runBrowserTesseractFallback(sanitizedDataUrl);
      } catch {
        extractedText = '';
      }

      if (!extractedText) {
        setErrorMessage(
          'Could not read readable text from this screenshot (cloud AI unavailable and local OCR found no clear text). You can paste the message text directly instead.'
        );
        return;
      }

      const fallbackResult = runRuleBasedAnalysis({
        message: extractedText,
        inputType: 'image',
        language,
        consent,
        assessmentSource: 'rule_based_fallback',
        fallbackReason: isOnline
          ? 'Cloud vision OCR unavailable or skipped; analyzed locally with browser OCR and safety rules.'
          : 'Device is offline; analyzed locally with browser OCR and safety rules.',
      });

      onResultReady(
        { ...fallbackResult, ocrEngine: 'tesseract_fallback' },
        shareWithReviewer && sanitizedBlob ? sanitizedBlob : undefined
      );
    } finally {
      setAnalyzing(false);
      setStatusMessage(null);
    }
  };

  return (
    <section
      data-testid="evidence-uploader-card"
      className="rounded-2xl border border-[#DDD5C5] bg-[#FFFDF8] p-5 sm:p-6 space-y-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="font-display text-lg font-bold text-[#132A23] flex items-center gap-2">
            <FileImage className="w-5 h-5 text-[#C84620]" aria-hidden={true} />
            {t.evidence.title}
          </h2>
          <p className="text-xs sm:text-sm text-[#57534E] leading-relaxed">
            {t.evidence.subtitle}
          </p>
        </div>
      </div>

      {/* Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          void handleFilePicked(e.dataTransfer.files?.[0]);
        }}
        className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
          isDragging
            ? 'border-[#C84620] bg-[#FFF5F0]'
            : 'border-[#D4CBB8] bg-[#F7F3EA]/70 hover:border-[#132A23]/40'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          data-testid="evidence-file-input"
          className="sr-only"
          onChange={(e) => void handleFilePicked(e.target.files?.[0])}
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          className="sr-only"
          onChange={(e) => void handleFilePicked(e.target.files?.[0])}
        />

        {previewUrl && selectedFile ? (
          <div className="space-y-3">
            <div className="relative inline-block max-w-full">
              <img
                src={previewUrl}
                alt="Sanitized screenshot preview"
                className="max-h-56 mx-auto rounded-lg border border-[#DDD5C5] object-contain"
              />
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-[#57534E]">
              <span className="font-medium text-[#132A23]">{selectedFile.name}</span>
              <span>· EXIF/GPS stripped</span>
              <button
                type="button"
                onClick={clearSelection}
                className="inline-flex items-center gap-1 text-[#B91C1C] font-semibold hover:underline"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden={true} />
                {t.evidence.removeBtn}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <Upload className="w-7 h-7 text-[#C84620] mx-auto" aria-hidden={true} />
            <p className="text-sm font-medium text-[#132A23]">{t.evidence.dropLabel}</p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2 rounded-lg bg-[#132A23] text-white text-xs sm:text-sm font-semibold hover:bg-[#1E3F35]"
              >
                <Upload className="w-4 h-4" aria-hidden={true} />
                {t.evidence.selectFileBtn}
              </button>
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2 rounded-lg border border-[#132A23] bg-[#FFFDF8] text-[#132A23] text-xs sm:text-sm font-semibold hover:bg-[#EFE9DC]"
              >
                <Camera className="w-4 h-4" aria-hidden={true} />
                {t.evidence.cameraBtn}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Consent Notice & Separate Off-by-Default Reviewer Image Consent */}
      <div className="rounded-xl bg-[#F7F3EA] border border-[#E6DFD0] p-3.5 space-y-2.5 text-xs">
        <p className="text-[#44403C] flex items-start gap-2 leading-relaxed">
          <ShieldCheck className="w-4 h-4 text-[#1E4D3B] shrink-0 mt-0.5" aria-hidden={true} />
          <span>{t.evidence.consentNotice}</span>
        </p>

        <label className="flex items-start gap-2.5 cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={allowVisionAi}
            onChange={(e) => setAllowVisionAi(e.target.checked)}
            data-testid="evidence-vision-ai-checkbox"
            className="mt-0.5 w-4 h-4 rounded border-[#132A23] text-[#1E4D3B] focus:ring-[#1E4D3B]"
          />
          <span>
            <span className="font-semibold text-[#132A23] block">
              {t.checker.consentExternalAiLabel}
            </span>
            <span className="text-[#57534E]">{t.checker.consentExternalAiHelp}</span>
          </span>
        </label>

        <label className="flex items-start gap-2.5 cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={shareWithReviewer}
            onChange={(e) => setShareWithReviewer(e.target.checked)}
            data-testid="share-image-reviewer-checkbox"
            className="mt-0.5 w-4 h-4 rounded border-[#132A23] text-[#C84620] focus:ring-[#C84620]"
          />
          <span>
            <span className="font-semibold text-[#132A23] block">
              {t.evidence.shareWithReviewerLabel}
            </span>
            <span className="text-[#57534E]">{t.evidence.shareWithReviewerHelp}</span>
          </span>
        </label>
      </div>

      {statusMessage && (
        <div className="flex items-center gap-2 text-xs font-medium text-[#1E4D3B] bg-[#ECF5F0] border border-[#1E4D3B]/20 rounded-lg px-3 py-2">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden={true} />
          <span>{statusMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-[#DC2626]/30 bg-[#FEF2F2] p-3.5 text-xs sm:text-sm text-[#991B1B] space-y-2.5"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden={true} />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={onPasteInstead}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D]"
          >
            {t.evidence.pasteInsteadBtn}
          </button>
        </div>
      )}

      {selectedFile && (
        <button
          type="button"
          disabled={analyzing}
          onClick={() => void handleAnalyzeScreenshot()}
          data-testid="analyze-screenshot-btn"
          className="w-full inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-3 rounded-xl bg-[#C84620] text-white text-sm font-bold hover:bg-[#AD3A18] disabled:opacity-60 transition-colors"
        >
          {analyzing ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden={true} />
              {t.evidence.analyzingImageBtn}
            </>
          ) : (
            t.evidence.analyzeImageBtn
          )}
        </button>
      )}
    </section>
  );
};
