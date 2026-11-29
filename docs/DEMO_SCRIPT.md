# 3-Minute Demo Script — Parakh

**Target Duration:** 3 minutes

---

### 0:00 – 0:30 | Problem, Multilingual Access & QR Entry (`/`)
- Open the Landing Page (`/`) and switch between **English**, **हिन्दी**, and **বাংলা** to show full three-language coverage.
- Highlight the three clear entry points: **Check a Suspicious Message**, **Verify a UPI QR Code**, and **Open Assisted Mode (For Helpers)**.

### 0:30 – 1:15 | Screenshot Evidence Upload & Trust Score Breakdown (`/check` → `/result/:id`)
- On `/check`, point out the directly visible **Upload a Screenshot** card (strips EXIF/GPS on-device, rejects SVG/spoofed files, keeps "Share with reviewer" OFF by default).
- Upload a scam screenshot (or paste a KYC SMS) to open `/result/:id`.
- Highlight the **Trust Score Breakdown (Rules 40 / URL 25 / Bank handle 20 / AI 15)** and **"How we verified this (AI + Rules + Human)"** panel, plus **Read Aloud** and **1930 / cybercrime.gov.in** guidance.

### 1:15 – 1:50 | UPI QR Code Verification (`/check?tab=qr`)
- Switch to the **UPI QR Code** tab, select **"Sticker pasted at a shop"** or **"Sent on WhatsApp / phone screen"**, and upload a fake refund-trap QR (`upi://pay?pa=refund@paytrn&am=4999...`).
- Show instant client-side decoding (works offline, never opens or pays the QR), look-alike `@paytrn` warning, refund-trap alert, and hashed VPA community reputation panel.

### 1:50 – 2:30 | Citizen Account, Guest Linking & "Ask a Real Human" (`/account` → `/result/:id`)
- On `/account`, sign in as guest or with Google (show Safety Score, streak, badges, JSON export, and account deletion).
- On `/result/:id`, tick human-review consent and click **Ask a real human** — show the **Live Human Review Tracker** starting in **Pending**.

### 2:30 – 3:00 | Real-Human Reviewer Approval & Live Verification (`/reviewer`)
- Sign in as an Admin/Reviewer on `/reviewer` (custom-claim gated).
- Show the **Reviewer access requests** panel (Approve / Reject), confirm the citizen's consented case with notes, and show the citizen's result tracker updating live to **Reviewed** with the **Verified human reviewer** badge.
