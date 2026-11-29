import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createRequireFirebaseAuth, requireRole } from '../middleware/auth';
import { createRateLimiters, isAllowedCorsOrigin } from '../middleware/security';
import { createApiRouter } from '../routes/api';
import type { ServerConfig } from '../config/env';
import type { VerifiedAuthUser } from '../services/firebaseAdmin';

async function startTestApp(app: express.Express): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise<void>((res) => server.close(() => res())),
      });
    });
  });
}

function makeCorsConfig(nodeEnv: string, allowedOrigins: string[]): ServerConfig {
  return {
    port: 3000,
    nodeEnv,
    aiProvider: 'rules',
    geminiApiKey: '',
    geminiModel: 'gemini-2.5-flash',
    groqApiKey: '',
    groqModel: 'llama-3.1-8b-instant',
    ollamaBaseUrl: '',
    ollamaModel: '',
    allowedOrigins,
    vpaHashSalt: 'test-salt',
    googleApplicationCredentials: '',
    adminEmail: '',
    noOpen: true,
    localEmulatorMode: false,
  };
}

test('auth middleware rejects missing token (401), invalid token (401), enforces role (403), and allows authorized role (200)', async () => {
  const tokenMap: Record<string, VerifiedAuthUser> = {
    citizen_token: {
      uid: 'u_citizen',
      email: 'citizen@example.com',
      displayName: 'Citizen User',
      photoURL: null,
      emailVerified: true,
      isAnonymous: false,
      role: 'citizen',
    },
    reviewer_token: {
      uid: 'u_reviewer',
      email: 'reviewer@example.com',
      displayName: 'Reviewer User',
      photoURL: null,
      emailVerified: true,
      isAnonymous: false,
      role: 'reviewer',
    },
    admin_token: {
      uid: 'u_admin',
      email: 'admin@example.com',
      displayName: 'Admin User',
      photoURL: null,
      emailVerified: true,
      isAnonymous: false,
      role: 'admin',
    },
  };

  const authMw = createRequireFirebaseAuth(async (tok) => tokenMap[tok] ?? null);
  const app = express();
  app.use(express.json());
  app.get('/api/protected', authMw, (_req, res) => res.json({ ok: true }));
  app.post('/api/vpa-reputation/confirm', authMw, requireRole(['reviewer', 'admin']), (_req, res) =>
    res.json({ ok: true })
  );
  app.get('/api/admin/reviewer-requests', authMw, requireRole(['admin']), (_req, res) =>
    res.json({ requests: [] })
  );

  const srv = await startTestApp(app);
  try {
    // No token -> 401
    const rNoToken = await fetch(`${srv.baseUrl}/api/protected`);
    assert.equal(rNoToken.status, 401);

    // Bad token -> 401
    const rBadToken = await fetch(`${srv.baseUrl}/api/protected`, {
      headers: { Authorization: 'Bearer totally-invalid-jwt' },
    });
    assert.equal(rBadToken.status, 401);

    // Valid citizen token -> 200 on protected, 403 on reviewer & admin routes
    const rCitizenProtected = await fetch(`${srv.baseUrl}/api/protected`, {
      headers: { Authorization: 'Bearer citizen_token' },
    });
    assert.equal(rCitizenProtected.status, 200);

    const rCitizenConfirm = await fetch(`${srv.baseUrl}/api/vpa-reputation/confirm`, {
      method: 'POST',
      headers: { Authorization: 'Bearer citizen_token' },
    });
    assert.equal(rCitizenConfirm.status, 403);

    const rCitizenAdmin = await fetch(`${srv.baseUrl}/api/admin/reviewer-requests`, {
      headers: { Authorization: 'Bearer citizen_token' },
    });
    assert.equal(rCitizenAdmin.status, 403);

    // Reviewer -> 200 on confirm, 403 on admin requests
    const rReviewerConfirm = await fetch(`${srv.baseUrl}/api/vpa-reputation/confirm`, {
      method: 'POST',
      headers: { Authorization: 'Bearer reviewer_token' },
    });
    assert.equal(rReviewerConfirm.status, 200);

    const rReviewerAdmin = await fetch(`${srv.baseUrl}/api/admin/reviewer-requests`, {
      headers: { Authorization: 'Bearer reviewer_token' },
    });
    assert.equal(rReviewerAdmin.status, 403);

    // Admin -> 200 on both
    const rAdmin = await fetch(`${srv.baseUrl}/api/admin/reviewer-requests`, {
      headers: { Authorization: 'Bearer admin_token' },
    });
    assert.equal(rAdmin.status, 200);
  } finally {
    await srv.close();
  }
});

test('rate limiters return 429 on /api/translate, /api/tts, and /api/analyze-image after threshold', async () => {
  const limiters = createRateLimiters({
    analyzeMax: 2,
    analyzeImageMax: 2,
    translateMax: 2,
    ttsMax: 2,
    vpaReportMax: 2,
  });

  const app = express();
  app.post('/api/translate', limiters.translateLimiter, (_req, res) => res.json({ ok: true }));
  app.post('/api/tts', limiters.ttsLimiter, (_req, res) => res.json({ ok: true }));
  app.post('/api/analyze-image', limiters.analyzeImageLimiter, (_req, res) => res.json({ ok: true }));

  const srv = await startTestApp(app);
  try {
    for (const path of ['/api/translate', '/api/tts', '/api/analyze-image']) {
      const r1 = await fetch(`${srv.baseUrl}${path}`, { method: 'POST' });
      const r2 = await fetch(`${srv.baseUrl}${path}`, { method: 'POST' });
      const r3 = await fetch(`${srv.baseUrl}${path}`, { method: 'POST' });
      assert.equal(r1.status, 200, `${path} 1st request should be 200`);
      assert.equal(r2.status, 200, `${path} 2nd request should be 200`);
      assert.equal(r3.status, 429, `${path} 3rd request should be 429`);
    }
  } finally {
    await srv.close();
  }
});

test('production CORS blocks ais-dev-* / ais-pre-* preview origins unless explicitly allowlisted', () => {
  const prodCfg = makeCorsConfig('production', ['https://parakh.example.org']);
  const devCfg = makeCorsConfig('development', ['https://parakh.example.org']);

  assert.equal(
    isAllowedCorsOrigin('https://ais-dev-abc123.asia-southeast1.run.app', prodCfg),
    false
  );
  assert.equal(
    isAllowedCorsOrigin('https://ais-pre-xyz987.us-west1.run.app', prodCfg),
    false
  );
  assert.equal(isAllowedCorsOrigin('https://parakh.example.org', prodCfg), true);
  // Non-production allows preview URLs for AI Studio dev preview
  assert.equal(
    isAllowedCorsOrigin('https://ais-dev-abc123.asia-southeast1.run.app', devCfg),
    true
  );
});

test('POST /api/audit-logs requires auth, enforces eventType allowlist, and records account lifecycle events', async () => {
  const testUser: VerifiedAuthUser = {
    uid: 'citizen-audit-1',
    email: 'citizen@example.org',
    displayName: 'Citizen Audit',
    photoURL: null,
    emailVerified: true,
    isAnonymous: false,
    role: 'citizen',
  };

  const cfg: ServerConfig = {
    ...makeCorsConfig('development', []),
    localEmulatorMode: true,
  };

  const app = express();
  app.use(express.json());
  app.use(
    '/api',
    createApiRouter(cfg, {
      tokenVerifier: async (token) => (token === 'valid-citizen-token' ? testUser : null),
    })
  );

  const srv = await startTestApp(app);
  try {
    // 1. Missing token -> 401
    const unauth = await fetch(`${srv.baseUrl}/api/audit-logs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventType: 'DATA_EXPORTED', summary: 'Test' }),
    });
    assert.equal(unauth.status, 401);

    // 2. Disallowed eventType -> 400
    const badEvent = await fetch(`${srv.baseUrl}/api/audit-logs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-citizen-token',
      },
      body: JSON.stringify({ eventType: 'REVIEWER_GRANTED', summary: 'Spoof attempt' }),
    });
    assert.equal(badEvent.status, 400);

    // 3. Valid DATA_EXPORTED -> 201
    const okExport = await fetch(`${srv.baseUrl}/api/audit-logs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-citizen-token',
      },
      body: JSON.stringify({ eventType: 'DATA_EXPORTED', summary: 'Exported 2 analyses' }),
    });
    assert.equal(okExport.status, 201);
    const exportBody = (await okExport.json()) as { ok: boolean; eventType: string; id: string };
    assert.equal(exportBody.ok, true);
    assert.equal(exportBody.eventType, 'DATA_EXPORTED');
    assert.ok(exportBody.id);

    // 4. Valid ACCOUNT_DELETED -> 201
    const okDelete = await fetch(`${srv.baseUrl}/api/audit-logs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-citizen-token',
      },
      body: JSON.stringify({ eventType: 'ACCOUNT_DELETED', summary: 'User deleted account' }),
    });
    assert.equal(okDelete.status, 201);
  } finally {
    await srv.close();
  }
});
