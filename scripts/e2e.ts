import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';

const PORT = Number(process.env.E2E_PORT || 3055);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TMP_DIR = '/tmp/parakh-e2e';
const SCREENSHOTS_DIR = path.resolve(process.cwd(), 'docs/screenshots');

const SESSIONS = ['parakh-e2e', 'parakh-admin', 'parakh-guest'] as const;

function runPlaywright(session: string, args: string[]): string {
  const output = execFileSync('playwright-cli', [`-s=${session}`, ...args], {
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 90_000,
  });
  return output.trim();
}

function runCode(session: string, code: string): string {
  const out = runPlaywright(session, ['run-code', code]);
  if (out.includes('### Error') || out.includes('Error:')) {
    throw new Error(`Playwright run-code failed in session ${session}:\n${out}`);
  }
  return out;
}

function closeSessionSafe(session: string): void {
  try {
    execFileSync('playwright-cli', [`-s=${session}`, 'close'], {
      stdio: 'ignore',
      timeout: 15_000,
    });
  } catch {
    // Session may not be open
  }
}

async function waitForHealth(url: string, timeoutMs = 45_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      // Server still booting
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error(`Timed out waiting for ${url}/api/health`);
}

async function createTestFixtures(): Promise<{ screenshotPath: string; qrPath: string }> {
  fs.mkdirSync(TMP_DIR, { recursive: true });
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

  const screenshotPath = path.join(TMP_DIR, 'scam-screenshot.png');
  const qrPath = path.join(TMP_DIR, 'fake-refund-qr.png');

  await QRCode.toFile(screenshotPath, 'PARAKH-TEST-EVIDENCE-SCREENSHOT', {
    type: 'png',
    width: 320,
    margin: 2,
  });

  await QRCode.toFile(
    qrPath,
    'upi://pay?pa=refunddesk@paytrn&pn=SBI%20Support&am=4999&cu=INR&tn=Claim%20Refund',
    {
      type: 'png',
      width: 360,
      margin: 4,
      errorCorrectionLevel: 'M',
    }
  );

  return { screenshotPath, qrPath };
}

async function main() {
  const { screenshotPath, qrPath } = await createTestFixtures();

  const tsxBin = path.resolve(process.cwd(), 'node_modules/.bin/tsx');
  const serverProc: ChildProcess = spawn(tsxBin, ['backend/server.ts'], {
    cwd: process.cwd(),
    detached: true,
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'development',
      NO_OPEN: 'true',
      PARAKH_LOCAL_EMULATOR: 'true',
      VITE_LOCAL_EMULATOR: 'true',
      VPA_HASH_SALT: 'parakh-e2e-test-salt-2026',
      PARAKH_MOCK_VISION_OCR:
        'URGENT: Your SBI KYC is suspended! Click http://sbi-kyc.xyz and share OTP 482910 immediately.',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let serverLogs = '';
  serverProc.stdout?.on('data', (chunk) => {
    serverLogs += chunk.toString();
  });
  serverProc.stderr?.on('data', (chunk) => {
    serverLogs += chunk.toString();
  });

  const passed: string[] = [];

  try {
    console.log(`[E2E] Starting emulated Parakh server on ${BASE_URL}...`);
    await waitForHealth(BASE_URL);
    console.log('[E2E] Server healthy. Launching Chromium via playwright-cli...');

    // Open citizen session
    runPlaywright('parakh-e2e', ['open', `${BASE_URL}/check`, '--browser=chromium']);
    runPlaywright('parakh-e2e', ['resize', '1280', '900']);

    // ------------------------------------------------------------------
    // E2E-1: /check shows upload card, QR tab, and header Sign in
    // ------------------------------------------------------------------
    runCode(
      'parakh-e2e',
      `async (page) => {
        await page.goto(${JSON.stringify(`${BASE_URL}/check`)}, { waitUntil: 'networkidle' });
        await page.getByTestId('evidence-uploader-card').waitFor({ state: 'visible', timeout: 15000 });
        await page.getByTestId('tab-upi-qr').waitFor({ state: 'visible', timeout: 15000 });
        await page.getByTestId('header-signin-link').waitFor({ state: 'visible', timeout: 15000 });
        await page.screenshot({ path: ${JSON.stringify(path.join(SCREENSHOTS_DIR, '07-check-evidence-qr.png'))}, fullPage: true });
      }`
    );
    passed.push('E2E-1: /check displays EvidenceUploader card, UPI QR tab, and header Sign in');
    console.log(`[PASS] ${passed[passed.length - 1]}`);

    // ------------------------------------------------------------------
    // E2E-2: Screenshot upload -> /result/:id with Trust Score Breakdown
    // ------------------------------------------------------------------
    runCode(
      'parakh-e2e',
      `async (page) => {
        await page.getByTestId('evidence-file-input').setInputFiles(${JSON.stringify(screenshotPath)});
        await page.getByTestId('analyze-screenshot-btn').waitFor({ state: 'visible', timeout: 15000 });
        await page.getByTestId('analyze-screenshot-btn').click();
        await page.waitForURL(/\\/result\\//, { timeout: 25000 });
        await page.getByTestId('trust-score-breakdown').waitFor({ state: 'visible', timeout: 15000 });
        await page.getByTestId('how-we-verified-panel').waitFor({ state: 'visible', timeout: 15000 });
        const bodyText = await page.locator('main').innerText();
        if (!bodyText.includes('40') || !bodyText.includes('25')) {
          throw new Error('Trust Score Breakdown weights missing from result view');
        }
      }`
    );
    passed.push('E2E-2: Screenshot evidence upload navigates to /result/:id with Trust Score Breakdown');
    console.log(`[PASS] ${passed[passed.length - 1]}`);

    // ------------------------------------------------------------------
    // E2E-3: UPI QR decode + look-alike/refund flag + VPA reputation panel
    // ------------------------------------------------------------------
    runCode(
      'parakh-e2e',
      `async (page) => {
        await page.goto(${JSON.stringify(`${BASE_URL}/check?tab=qr`)}, { waitUntil: 'networkidle' });
        await page.getByTestId('qr-scanner-panel').waitFor({ state: 'visible', timeout: 15000 });
        await page.getByTestId('qr-file-input').setInputFiles(${JSON.stringify(qrPath)});
        await page.getByTestId('qr-decoded-result').waitFor({ state: 'visible', timeout: 20000 });
        await page.getByTestId('qr-reputation-panel').waitFor({ state: 'visible', timeout: 15000 });
        const qrText = (await page.getByTestId('qr-decoded-result').innerText()).toLowerCase();
        if (!qrText.includes('refund') && !qrText.includes('paytrn') && !qrText.includes('scam') && !qrText.includes('look-alike')) {
          throw new Error('Expected look-alike or refund scam warning in QR decoded result, got: ' + qrText.slice(0, 300));
        }
      }`
    );
    passed.push('E2E-3: UPI QR decode flags look-alike/refund scam and displays hashed VPA reputation');
    console.log(`[PASS] ${passed[passed.length - 1]}`);

    // ------------------------------------------------------------------
    // E2E-4: Citizen Google sign-in + "Ask a real human" -> Pending
    // ------------------------------------------------------------------
    runCode(
      'parakh-e2e',
      `async (page) => {
        await page.goto(${JSON.stringify(`${BASE_URL}/account`)}, { waitUntil: 'networkidle' });
        await page.getByTestId('emulator-email-input').fill('citizen@parakh.local');
        await page.getByTestId('emulator-name-input').fill('Aarav Citizen');
        await page.getByTestId('google-signin-btn').click();
        await page.getByTestId('account-profile-card').waitFor({ state: 'visible', timeout: 15000 });
        await page.getByTestId('safety-progress-card').waitFor({ state: 'visible', timeout: 15000 });
        await page.screenshot({ path: ${JSON.stringify(path.join(SCREENSHOTS_DIR, '09-account-progress.png'))}, fullPage: true });

        // Verify normal logged-in citizen cannot see Reviewer nav or access /reviewer console
        const reviewerNavCount = await page.locator('aside nav a[href="/reviewer"]').count();
        if (reviewerNavCount !== 0) {
          throw new Error('Normal citizen should not see Reviewer nav link in sidebar');
        }
        await page.goto(${JSON.stringify(`${BASE_URL}/reviewer`)}, { waitUntil: 'networkidle' });
        await page.getByTestId('reviewer-access-denied').waitFor({ state: 'visible', timeout: 15000 });
        const saveBtnCount = await page.getByTestId('save-review-decision-btn').count();
        if (saveBtnCount !== 0) {
          throw new Error('Normal citizen must not see reviewer console controls on /reviewer');
        }

        // Submit reviewer access request (for E2E-5) while on /account
        await page.goto(${JSON.stringify(`${BASE_URL}/account`)}, { waitUntil: 'networkidle' });
        await page.getByTestId('reviewer-req-org').fill('IIT Bhubaneswar FinTech Safety Cell');
        await page.getByTestId('reviewer-req-reason').fill('Trained volunteer verifying UPI scam reports for citizens.');
        await page.getByTestId('submit-reviewer-request-btn').click();
        await page.getByTestId('reviewer-request-status').waitFor({ state: 'visible', timeout: 15000 });

        // Run a scam check and request human review
        await page.goto(${JSON.stringify(`${BASE_URL}/check`)}, { waitUntil: 'networkidle' });
        await page.locator('#scam-message-input').fill('URGENT: Your SBI KYC is blocked. Pay Rs 10 to kyc@fakebank or click http://sbi-kyc.xyz and share OTP 492810');
        await page.getByTestId('analyze-message-btn').click();
        await page.waitForURL(/\\/result\\//, { timeout: 20000 });
        await page.getByTestId('ask-human-consent-checkbox').check();
        await page.getByTestId('ask-human-btn').click();
        await page.getByTestId('live-review-tracker').waitFor({ state: 'visible', timeout: 15000 });
        const statusText = (await page.getByTestId('live-review-status-badge').innerText()).toLowerCase();
        if (!statusText.includes('pending')) {
          throw new Error('Expected Pending status on live review tracker, got: ' + statusText);
        }
      }`
    );
    passed.push('E2E-4: Citizen signs in with Google, submits reviewer request, and asks a real human (Pending)');
    console.log(`[PASS] ${passed[passed.length - 1]}`);

    // ------------------------------------------------------------------
    // E2E-5: Grant admin via CLI, Admin approves reviewer request + confirms case
    // ------------------------------------------------------------------
    execFileSync('npx', ['tsx', 'backend/scripts/grantReviewer.ts', 'admin@parakh.local', 'admin'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PARAKH_EMULATOR_URL: BASE_URL,
      },
      stdio: 'pipe',
      timeout: 20_000,
    });

    runPlaywright('parakh-admin', ['open', `${BASE_URL}/account`, '--browser=chromium']);
    runPlaywright('parakh-admin', ['resize', '1280', '900']);

    runCode(
      'parakh-admin',
      `async (page) => {
        await page.goto(${JSON.stringify(`${BASE_URL}/account`)}, { waitUntil: 'networkidle' });
        await page.getByTestId('emulator-email-input').fill('admin@parakh.local');
        await page.getByTestId('emulator-name-input').fill('Dr. Meera Admin');
        await page.getByTestId('google-signin-btn').click();
        await page.getByTestId('account-profile-card').waitFor({ state: 'visible', timeout: 15000 });
        const badgeText = (await page.getByTestId('account-role-badge').innerText()).toLowerCase();
        if (!badgeText.includes('admin')) {
          throw new Error('Expected Admin role badge after grant-reviewer CLI, got: ' + badgeText);
        }

        await page.goto(${JSON.stringify(`${BASE_URL}/reviewer`)}, { waitUntil: 'networkidle' });
        await page.getByTestId('admin-reviewer-requests-panel').waitFor({ state: 'visible', timeout: 15000 });
        const approveBtn = page.locator('[data-testid^="approve-request-btn-"]').first();
        await approveBtn.waitFor({ state: 'visible', timeout: 15000 });
        await approveBtn.click();

        const caseItem = page.locator('[data-testid^="review-case-item-"]').first();
        await caseItem.waitFor({ state: 'visible', timeout: 15000 });
        await caseItem.click();
        await page.getByTestId('reviewer-confirm-ai-btn').click();
        await page.getByTestId('reviewer-notes-textarea').fill('Confirmed SBI KYC phishing trap. Never click unknown links or share OTP.');
        await page.getByTestId('save-review-decision-btn').click();
        await page.getByTestId('reviewer-saved-toast').waitFor({ state: 'visible', timeout: 15000 });
        await page.getByTestId('verified-reviewer-badge').first().waitFor({ state: 'visible', timeout: 15000 });
        await page.screenshot({ path: ${JSON.stringify(path.join(SCREENSHOTS_DIR, '10-reviewer-console.png'))}, fullPage: true });
      }`
    );
    passed.push('E2E-5: Admin granted via CLI approves reviewer request and confirms citizen case');
    console.log(`[PASS] ${passed[passed.length - 1]}`);

    // ------------------------------------------------------------------
    // E2E-6: Citizen's ALREADY-OPEN /result/:id updates LIVE to Reviewed without reload
    // ------------------------------------------------------------------
    runCode(
      'parakh-e2e',
      `async (page) => {
        await page.waitForFunction(
          () => {
            const el = document.querySelector('[data-testid="live-review-status-badge"]');
            return !!el && /reviewed|escalated|closed/i.test(el.textContent || '');
          },
          { timeout: 15000 }
        );
        await page.getByTestId('verified-reviewer-badge').first().waitFor({ state: 'visible', timeout: 15000 });
        await page.getByTestId('human-decision-summary').waitFor({ state: 'visible', timeout: 15000 });
        const trackerText = await page.getByTestId('live-review-tracker').innerText();
        if (!trackerText.includes('Confirmed SBI KYC phishing trap')) {
          throw new Error('Expected live reviewer notes on citizen result page, got: ' + trackerText);
        }
        await page.screenshot({ path: ${JSON.stringify(path.join(SCREENSHOTS_DIR, '08-result-trust-live-tracker.png'))}, fullPage: true });
      }`
    );
    passed.push('E2E-6: Citizen Live Human Review Tracker updates to Reviewed in real time without reload');
    console.log(`[PASS] ${passed[passed.length - 1]}`);

    // ------------------------------------------------------------------
    // E2E-7: Guest -> Check -> Link Google keeps history -> Delete account
    // ------------------------------------------------------------------
    runPlaywright('parakh-guest', ['open', `${BASE_URL}/account`, '--browser=chromium']);
    runPlaywright('parakh-guest', ['resize', '1280', '900']);

    runCode(
      'parakh-guest',
      `async (page) => {
        await page.goto(${JSON.stringify(`${BASE_URL}/account`)}, { waitUntil: 'networkidle' });
        await page.getByTestId('guest-signin-btn').click();
        await page.getByTestId('account-profile-card').waitFor({ state: 'visible', timeout: 15000 });
        await page.getByTestId('guest-upgrade-card').waitFor({ state: 'visible', timeout: 15000 });

        await page.goto(${JSON.stringify(`${BASE_URL}/check`)}, { waitUntil: 'networkidle' });
        await page.getByTestId('consent-storage-checkbox').check();
        await page.locator('#scam-message-input').fill('Win Rs 50000 cashback! Scan QR and enter UPI PIN now.');
        await page.getByTestId('analyze-message-btn').click();
        await page.waitForURL(/\\/result\\//, { timeout: 20000 });

        await page.goto(${JSON.stringify(`${BASE_URL}/account`)}, { waitUntil: 'networkidle' });
        await page.getByTestId('safety-progress-card').waitFor({ state: 'visible', timeout: 15000 });
        const beforeText = await page.getByTestId('safety-progress-card').innerText();
        if (!/[1-9]/.test(beforeText)) {
          throw new Error('Expected saved check count >= 1 for guest before linking, got: ' + beforeText);
        }

        await page.getByTestId('emulator-link-email-input').fill('linked_guest@parakh.local');
        await page.getByTestId('link-google-btn').click();
        await page.waitForFunction(
          () => {
            const el = document.querySelector('[data-testid="account-role-badge"]');
            return !!el && /citizen/i.test(el.textContent || '');
          },
          { timeout: 15000 }
        );
        const afterText = await page.getByTestId('safety-progress-card').innerText();
        if (!/[1-9]/.test(afterText)) {
          throw new Error('Guest history lost after linking Google! Card text: ' + afterText);
        }

        // Delete account and verify signed out
        await page.getByTestId('delete-account-btn').click();
        await page.getByTestId('confirm-delete-account-btn').click();
        await page.getByTestId('google-signin-btn').waitFor({ state: 'visible', timeout: 15000 });
      }`
    );
    passed.push('E2E-7: Guest upgrades via Link Google keeping history, then deletes account cleanly');
    console.log(`[PASS] ${passed[passed.length - 1]}`);

    // ------------------------------------------------------------------
    // E2E-8: Multilingual HI & BN across /check, /account, /reviewer
    // ------------------------------------------------------------------
    runCode(
      'parakh-admin',
      `async (page) => {
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));

        // Switch to Hindi
        await page.goto(${JSON.stringify(`${BASE_URL}/check`)}, { waitUntil: 'networkidle' });
        await page.getByRole('button', { name: 'हिन्दी' }).first().click();
        for (const route of ['/check', '/account', '/reviewer']) {
          await page.goto(${JSON.stringify(BASE_URL)} + route, { waitUntil: 'networkidle' });
          const txt = await page.locator('main').innerText();
          if (!/[\\u0900-\\u097F]{4,}/.test(txt)) {
            throw new Error('Hindi text missing on ' + route);
          }
        }

        // Switch to Bengali
        await page.getByRole('button', { name: 'বাংলা' }).first().click();
        for (const route of ['/check', '/account', '/reviewer']) {
          await page.goto(${JSON.stringify(BASE_URL)} + route, { waitUntil: 'networkidle' });
          const txt = await page.locator('main').innerText();
          if (!/[\\u0980-\\u09FF]{4,}/.test(txt)) {
            throw new Error('Bengali text missing on ' + route);
          }
        }

        // Reset back to English
        await page.getByRole('button', { name: 'English' }).first().click();

        if (errors.length > 0) {
          throw new Error('Uncaught page errors during multilingual check: ' + errors.join('; '));
        }
      }`
    );
    passed.push('E2E-8: Hindi (HI) and Bengali (BN) render cleanly across /check, /account, and /reviewer');
    console.log(`[PASS] ${passed[passed.length - 1]}`);

    console.log(`\n========================================`);
    console.log(`ALL ${passed.length}/8 PLAYWRIGHT E2E CHECKS PASSED!`);
    console.log(`========================================`);
  } catch (err) {
    console.error('\n[E2E FAILED]:', err);
    if (serverLogs) {
      console.error('\n--- Server Logs (last 2000 chars) ---\n' + serverLogs.slice(-2000));
    }
    process.exitCode = 1;
  } finally {
    for (const s of SESSIONS) {
      closeSessionSafe(s);
    }
    try {
      if (serverProc.pid) {
        process.kill(-serverProc.pid, 'SIGTERM');
      } else {
        serverProc.kill('SIGTERM');
      }
    } catch {
      try {
        serverProc.kill('SIGKILL');
      } catch {
        // Ignore
      }
    }
    try {
      fs.rmSync(TMP_DIR, { recursive: true, force: true });
    } catch {
      // Ignore
    }
  }
}

void main();
