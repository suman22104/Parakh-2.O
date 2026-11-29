import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeUpiQrPayload,
  buildQrScamAnalysisResult,
  detectLookalikeHandle,
} from '../../../shared/upiQrAnalyzer';
import type { ConsentOptions } from '../../../shared/types';

const NO_CONSENT: ConsentOptions = {
  allowExternalAi: false,
  allowStorage: false,
  allowHumanReview: false,
  policyVersion: 'v1.0',
};

test('valid verified merchant QR (recognized handle, MCC, no refund trap) scores low risk', () => {
  const payload =
    'upi://pay?pa=sharmakiranas@okhdfcbank&pn=Sharma%20Kirana%20Store&mc=5411&cu=INR';
  const summary = analyzeUpiQrPayload(payload, 'en', 'screen');
  assert.equal(summary.isUpiPayment, true);
  assert.equal(summary.parsed.mc, '5411');
  assert.equal(summary.lookalikeMatch, undefined);

  const { result } = buildQrScamAnalysisResult({
    rawPayload: payload,
    qrSource: 'screen',
    language: 'en',
    consent: NO_CONSENT,
  });
  assert.equal(result.inputType, 'qr');
  assert.equal(result.verdict, 'SAFE');
  assert.ok(result.riskScore < 30);
  assert.ok(result.qrAnalysis?.parsed.maskedPa?.includes('@okhdfcbank'));
  assert.equal(result.maskedText.includes('sharmakiranas@okhdfcbank'), false);
});

test('look-alike UPI handles (paytrn, okhdfebank) are caught as look-alike scams', () => {
  assert.ok(detectLookalikeHandle('paytrn'));
  assert.ok(detectLookalikeHandle('okhdfebank'));

  for (const badHandle of ['paytrn', 'okhdfebank']) {
    const payload = `upi://pay?pa=merchant123@${badHandle}&pn=Official%20Store&cu=INR`;
    const { result } = buildQrScamAnalysisResult({
      rawPayload: payload,
      qrSource: 'sticker',
      language: 'en',
      consent: NO_CONSENT,
    });
    assert.ok(result.qrAnalysis?.lookalikeMatch, `Expected lookalikeMatch for @${badHandle}`);
    assert.ok(
      result.verdict === 'SCAM' || result.verdict === 'SUSPICIOUS',
      `Expected SCAM or SUSPICIOUS for @${badHandle}, got ${result.verdict}`
    );
    assert.ok(result.riskScore >= 38);
  }
});

test('refund QR with pre-filled amount is flagged as SCAM', () => {
  const payload =
    'upi://pay?pa=refunddesk99@ybl&pn=SBI%20Customer%20Care&am=4999&cu=INR&tn=Claim%20Refund%20Now';
  const { result } = buildQrScamAnalysisResult({
    rawPayload: payload,
    qrSource: 'screen',
    language: 'en',
    consent: NO_CONSENT,
  });
  assert.equal(result.verdict, 'SCAM');
  assert.ok(result.riskScore >= 75);
  assert.equal(result.qrAnalysis?.refundWithAmountTrap, true);
  assert.ok(result.trustScoreBreakdown);
});

test('non-UPI HTTP shortened URL inside QR is flagged as dangerous without opening it', () => {
  const payload = 'http://bit.ly/sbi-kyc-refund';
  const { result } = buildQrScamAnalysisResult({
    rawPayload: payload,
    qrSource: 'sticker',
    language: 'en',
    consent: NO_CONSENT,
  });
  assert.equal(result.qrAnalysis?.parsed.rawType, 'url');
  assert.ok(result.verdict === 'SCAM' || result.verdict === 'SUSPICIOUS');
  assert.ok(result.warningSigns.length > 0);
});

test('malformed UPI payload returns clear warning and never crashes', () => {
  const { result } = buildQrScamAnalysisResult({
    rawPayload: 'upi://pay?pn=NoPayeeAddress',
    qrSource: 'unknown',
    language: 'hi',
    consent: NO_CONSENT,
  });
  assert.equal(result.inputType, 'qr');
  assert.equal(result.qrAnalysis?.parsed.rawType, 'malformed');
  assert.ok(result.explanation.length > 10);
  assert.ok(result.warningSigns.length > 0);
  assert.ok(['SUSPICIOUS', 'UNCERTAIN', 'SCAM'].includes(result.verdict));
});
