# Parakh — Check before you pay

**Track:** Code Relay 5.0, IIT Bhubaneswar - Domain: FinTech, Track: Financial Inclusion.

**Parakh** (`परख` / `পরখ`) is a privacy-first, multilingual UPI scam-warning Progressive Web App (PWA) designed to help Indian citizens, senior citizens, and local shop helpers verify suspicious SMS messages, WhatsApp forwards, screenshots, web links, UPI payment requests, and UPI QR codes **before** sending money or sharing OTPs.

---

## Core Capabilities

- **Hybrid Scam Detection & Explainable Trust Score Breakdown**:
  - Combines deterministic Indian digital-payment safety rules (`40`), static lexical URL inspection (`25`, links are never opened or fetched), offline UPI bank-handle / IFSC interoperability checks (`20`), and consented AI analysis (`15`, **Gemini `gemini-2.5-flash`** primary, plus optional **Groq** / **Ollama**) with automatic, transparently labeled rule-based fallback.
  - Every result renders a **Trust Score Breakdown** and **"How we verified this (AI + Rules + Human)"** panel.
- **Screenshot Evidence Upload with AI Vision & Offline OCR Fallback**:
  - Upload or capture a screenshot directly on `/check` (JPEG/PNG/WebP <= 5 MB).
  - Resized to max 1280px and stripped of EXIF/GPS metadata on-device before transmission; backend verifies real magic bytes and blocks SVG/spoofed files.
  - Falls back to lazy-loaded in-browser `tesseract.js` (`eng+hin+ben`) when offline or without an AI key.
  - Separate, strictly OFF-by-default opt-in checkbox to share the stripped screenshot with a human reviewer (`evidence/{uid}/{caseId}.webp`).
- **UPI QR Code Static Verification & Hashed VPA Reputation**:
  - Decode UPI QR codes client-side (`BarcodeDetector` + lazy `jsqr`) from camera or image upload — works offline and **never** opens, fetches, or pays the QR.
  - Flags look-alike PSP handles (`@paytrn`, `@okhdfebank`), pre-filled refund trap amounts, payee-name vs VPA mismatches, non-UPI URLs, and sticker-overlay tampering.
  - Salted HMAC-SHA256 VPA reputation lookup/reporting (`/api/vpa-reputation/*`) never stores or logs raw VPAs.
- **Accounts, Guest Upgrade, Safety Score & Real-Human Reviewers**:
  - `/account` supports **Continue with Google** (popup with redirect fallback), **Continue as guest** (anonymous auth), **Link Google** / **Link email** (keeps guest history on the same `uid`), **Safety Score / streak / badges**, **Export my data (JSON)**, and **Delete my account** (clears Firestore collections, Storage evidence, and Auth user).
  - Roles (`citizen`, `reviewer`, `admin`) come exclusively from server-set Firebase custom claims (`role`), never client-writable fields.
  - Verified citizens can click **"Ask a real human"** on `/result/:id` with a **Live Human Review Tracker** (`Pending → Reviewed / Escalated / Closed`) displaying reviewer notes and a **Verified human reviewer** badge.
  - Citizens can request reviewer access on `/account`; admins approve/reject on `/reviewer` or run `npm run grant-reviewer -- <email> <reviewer|admin>`.
- **Inclusive Access & Low-Bandwidth PWA**:
  - Complete UI and plain-language guidance in **English**, **हिन्दी (Hindi)**, and **বাংলা (Bengali)** (enforced by automated key-parity tests).
  - Read-Aloud (TTS), Voice Input (STT), and high-contrast **Assisted Mode (`/assisted`)** with large UPI QR verification entry.

---

## Security & Privacy Guarantees

- **PII Masking First**: Phone numbers, UPI VPAs, OTPs, account numbers, Aadhaar, PAN, cards, and emails are masked before any AI call or storage.
- **Hardened Firebase Rules (`firebase/firestore.rules` & `firebase/storage.rules`)**:
  - Custom-claim `isReviewer()` / `isAdmin()` checks on both `get` and `list` (zero hardcoded emails).
  - Reviewers only read cases with `consentHumanReview == true`; Storage evidence is owner-writable (<=5 MB, JPEG/PNG/WebP) and reviewer-readable only for consented cases.
  - `/userProfiles/{uid}` blocks writing `role`; `/vpaReputation/{hash}` and `/admins/{uid}` deny all client writes.
- **Prompt Injection Defense**: Untrusted user/OCR content is strictly delimited in AI prompts, and prompt-injection triggers enforce a safety floor so adversarial text can never force a `SAFE` verdict.
- **API Hardening**: Route-specific 8 MB parser only on `/api/analyze-image` (64 KB global JSON limit), rate limits across `/api/analyze`, `/api/analyze-image`, `/api/translate`, `/api/tts`, and `/api/vpa-reputation/report`, strict production CSP & frameguard, and non-prod-only preview CORS regex.
- **Key Rotation Hygiene**: Never commit `.env` or API keys. If a `GEMINI_API_KEY` was ever placed in a local `.env` or shared log, revoke it immediately in Google AI Studio and generate a fresh key before deploying.

---

## Quick Start & Local Development

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables (never commit .env)
cp .env.example .env

# 3. Run typecheck, unit/security/rules tests, and production build
npm run lint
npm test
npm run build

# 4. Run full-stack Express + Vite server on port 3000
npm run dev
```

### Local Emulated Mode (No Production Firebase Writes)

```bash
# Runs official Firebase Emulator Suite if Java is installed,
# or Parakh's non-production local Node emulator automatically:
npm run dev:emulated

# Grant admin or reviewer role in local emulator or Firebase Admin SDK:
npm run grant-reviewer -- admin@parakh.local admin

# Run full Playwright E2E browser suite (8 end-to-end journeys):
npm run e2e
```

---

## Firebase Console Production Setup Checklist

1. **Rotate & Set Secrets**: Revoke any old Gemini key, generate a new `GEMINI_API_KEY`, and set a strong random `VPA_HASH_SALT` (at least 32 random bytes) in your hosting environment.
2. **Enable Auth Providers** (*Firebase Console → Authentication → Sign-in method*): Enable **Google**, **Anonymous**, and **Email/Password**.
3. **Authorized Domains** (*Authentication → Settings → Authorized domains*): Add `localhost` and your production domain (e.g., `<your-app>.onrender.com`).
4. **Enable Firebase Storage**: Initialize Cloud Storage in Firebase Console.
5. **Deploy Security Rules**:
   ```bash
   firebase deploy --only firestore:rules,storage --project gen-lang-client-0980170558
   ```
6. **Provision Firebase Admin Service Account**: Generate a service account JSON key in *Firebase Console → Project Settings → Service accounts*, keep it outside the repo, and set `GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json`.
7. **Grant Your First Admin**:
   ```bash
   npm run grant-reviewer -- your-email@gmail.com admin
   ```
   Then sign out and sign back in on `/account` (or click **Refresh role status**) so the custom `role` claim takes effect.

---

## Advisory Disclaimer

Automated checks are advisory only and cannot guarantee that any message, screenshot, or QR code is 100% safe or fraudulent. If you suspect financial fraud in India, immediately call the **National Cybercrime Helpline at `1930`** or report at **https://cybercrime.gov.in**.
