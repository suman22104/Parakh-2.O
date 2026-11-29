# System Architecture — Parakh

## 1. High-Level Architecture

Parakh runs as a mobile-first full-stack web application on a single Express + Vite server (port 3000), paired with an installable PWA shell, Firebase Auth/Firestore/Storage (with local Emulator support), and portable MySQL schema.

```
Browser PWA (React 19 + Vite + Tailwind 4 + Workbox SW)
 ├── Routes (frontend/src/app/router.tsx):
 │    / | /check (Text + Screenshot + UPI QR tabs) | /result/:id | /dashboard | /assisted | /reviewer | /account | /status
 ├── Shared Pure Modules (shared/):
 │    ├── masking.ts         (Deterministic phone, UPI VPA, OTP, A/c, PAN, Aadhaar, card, email redaction)
 │    ├── urlAnalyzer.ts     (Static lexical link inspection — NEVER fetches or opens URLs)
 │    ├── interopCheck.ts    (Offline UPI PSP bank-handle & IFSC prefix lookup)
 │    ├── upiQrAnalyzer.ts   (Static UPI QR parser & look-alike handle / refund trap detector)
 │    ├── trustScore.ts      (Explainable 4-layer Trust Score Breakdown + Safety Score/Badges)
 │    └── ruleEngine.ts      (Multilingual EN/HI/BN scam rules + prompt-injection safety floor)
 ├── Client Vision & QR Engines:
 │    ├── EvidenceUploader   (Canvas EXIF/GPS strip + 1280px resize + lazy tesseract.js fallback)
 │    └── QrScannerTab       (BarcodeDetector + lazy jsqr offline decode — never opens/pays QR)
 └── Persistence & Auth:
      ├── Firebase Auth (Google popup/redirect, Anonymous guest, linkWithPopup / linkWithCredential)
      ├── Firestore (analyses, consents, reviewCases with onSnapshot live tracker, reviewerRequests, userProfiles, auditLogs)
      └── Firebase Storage (opt-in evidence/{uid}/{caseId}.webp, <= 5 MB)
            │
            ▼  HTTPS REST API
Express Backend (backend/server.ts + backend/src/)
 ├── Security Middleware: Helmet (prod CSP + frameguard), Scoped CORS, 5 Route Rate Limiters
 ├── Auth Middleware: Firebase Admin ID token verification + custom-claim RBAC (citizen / reviewer / admin)
 ├── Routes:
 │    ├── /api/analyze, /api/translate, /api/tts, /api/health, /api/test-cases
 │    ├── /api/analyze-image      (8 MB route-only parser, magic-byte check, Gemini Vision OCR)
 │    ├── /api/vpa-reputation/*   (Salted HMAC-SHA256 lookup, citizen report, reviewer confirm)
 │    ├── /api/admin/reviewer-requests*  (Admin list/approve/reject + custom claim grant)
 │    ├── /api/evidence/signed-url (Consent-checked short-lived URL + EVIDENCE_REVIEWED audit)
 │    └── /api/emulator/*         (Non-production local emulator + SSE live updates)
 └── Hybrid Analysis Service:
      ├── 1. Deterministic Rules (40) + Static URL (25) + Bank Handle Interop (20)
      ├── 2. Delimited Untrusted-Input AI Prompt (15) with strict JSON validator
      └── 3. Prompt-Injection & Critical-Rule Safety Floor + Transparent Rule Fallback
```

## 2. Privacy, Roles & Human Oversight

1. **Masking Before AI or Storage**: Sensitive identifiers are masked on-device for preview and again on the server before any AI prompt is built. Raw OCR text, raw VPAs, and image bytes are never logged.
2. **Custom-Claim Roles**: `citizen`, `reviewer`, and `admin` roles live solely in Firebase Auth custom claims (`role`), set via `backend/scripts/grantReviewer.ts` or admin approval on `/reviewer`.
3. **Live Human Review**: Verified signed-in citizens can request human review on `/result/:id` (`consentHumanReview == true`). Reviewers confirm or override the AI verdict with notes; citizens see updates live via Firestore `onSnapshot` (or SSE in local emulator mode) with a **Verified human reviewer** badge.
4. **Account Deletion & Export**: On `/account`, users can export all saved data as JSON (`DATA_EXPORTED`) or permanently delete their account, Firestore documents, Storage evidence, and Auth record.

## 3. Known Limitations

- Automated scores and AI outputs are advisory only and cannot guarantee 100% accuracy.
- Browser `tesseract.js` OCR accuracy depends on screenshot resolution and font clarity; users always have a one-click **"Paste the text instead"** fallback.
- Static QR analysis inspects UPI fields and look-alike handles without querying live NPCI merchant registries, so a recognized bank handle alone never guarantees legitimacy.
