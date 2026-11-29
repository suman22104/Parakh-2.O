import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearMemoryVpaReputationForTests,
  confirmVpaReputationStatus,
  getRawStoredVpaRecordsForTests,
  hashVpa,
  lookupVpaReputation,
  reportVpaReputation,
} from '../services/vpaReputationService';
import type { ServerConfig } from '../config/env';

function makeTestConfig(salt: string): ServerConfig {
  return {
    port: 3000,
    nodeEnv: 'test',
    aiProvider: 'rules',
    geminiApiKey: '',
    geminiModel: 'gemini-2.5-flash',
    groqApiKey: '',
    groqModel: 'llama-3.1-8b-instant',
    ollamaBaseUrl: '',
    ollamaModel: '',
    allowedOrigins: [],
    vpaHashSalt: salt,
    googleApplicationCredentials: '',
    adminEmail: '',
    noOpen: true,
    localEmulatorMode: false,
  };
}

test('hashVpa produces different hashes for different salts and normalizes case/whitespace', () => {
  const h1 = hashVpa('Scammer@Paytrn', 'salt-alpha-1');
  const h2 = hashVpa('  scammer@paytrn  ', 'salt-alpha-1');
  const h3 = hashVpa('scammer@paytrn', 'salt-beta-2');

  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.equal(h1.length, 64); // SHA-256 hex
});

test('VPA reputation never stores raw VPA, increments per unique user, and supports reviewer confirmation', async () => {
  clearMemoryVpaReputationForTests();
  const rawVpa = 'secret.victim.scam99@okaxis';
  const config = makeTestConfig('unit-test-vpa-salt-2026');

  const initial = await lookupVpaReputation(rawVpa, config);
  assert.equal(initial.reportCount, 0);
  assert.equal(initial.status, 'unverified');

  // First user reports
  const afterFirst = await reportVpaReputation({
    vpa: rawVpa,
    reporterUid: 'uid_citizen_1',
    config,
  });
  assert.equal(afterFirst.summary.reportCount, 1);

  // Same user reporting again does not double-count
  const afterDup = await reportVpaReputation({
    vpa: rawVpa,
    reporterUid: 'uid_citizen_1',
    config,
  });
  assert.equal(afterDup.summary.reportCount, 1);

  // Second user reports -> increments to 2
  const afterSecond = await reportVpaReputation({
    vpa: rawVpa,
    reporterUid: 'uid_citizen_2',
    config,
  });
  assert.equal(afterSecond.summary.reportCount, 2);

  // Reviewer confirms scam
  const confirmed = await confirmVpaReputationStatus({
    vpa: rawVpa,
    status: 'confirmed_scam',
    reviewerUid: 'uid_rev_1',
    reviewerName: 'Meera Reviewer',
    config,
  });
  assert.equal(confirmed.summary.status, 'confirmed_scam');
  assert.equal(confirmed.summary.reviewedByName, 'Meera Reviewer');
  assert.equal(confirmed.summary.reportCount, 2);

  // Verify raw VPA never appears anywhere in persisted records
  const serialized = JSON.stringify(getRawStoredVpaRecordsForTests());
  assert.equal(serialized.toLowerCase().includes('secret.victim.scam99'), false);
  assert.equal(serialized.includes(rawVpa), false);
});
