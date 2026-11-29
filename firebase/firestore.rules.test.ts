/**
 * Firestore & Storage Security Rules Specification Verification
 * Verifies all hardened §9 & Dirty Dozen security invariants across
 * firebase/firestore.rules and firebase/storage.rules.
 */
import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

const rulesContent = fs.readFileSync(new URL('./firestore.rules', import.meta.url), 'utf8');
const storageRulesContent = fs.readFileSync(new URL('./storage.rules', import.meta.url), 'utf8');

test('Global default-deny safety net is present in both Firestore and Storage rules', () => {
  assert.match(rulesContent, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
  assert.match(
    storageRulesContent,
    /match \/\{allPaths=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/
  );
});

test('No hardcoded personal admin email remains in firestore.rules', () => {
  assert.equal(rulesContent.includes('suman124217e@gmail.com'), false);
});

test('Custom-claim role checks (reviewer/admin) enforce email_verified == true on get and list', () => {
  assert.match(rulesContent, /function isReviewer\(\)/);
  assert.match(rulesContent, /request\.auth\.token\.role in \['reviewer', 'admin'\]/);
  assert.match(rulesContent, /function isAdmin\(\)/);
  assert.match(rulesContent, /request\.auth\.token\.role == 'admin'/);
  assert.match(rulesContent, /request\.auth\.token\.email_verified == true/);
  // Same helper gates both get and list on reviewCases
  assert.match(
    rulesContent,
    /match \/reviewCases\/\{caseId\}[\s\S]*allow get: if[\s\S]*isReviewer\(\) && existing\(\)\.consentHumanReview == true[\s\S]*allow list: if[\s\S]*isReviewer\(\) && existing\(\)\.consentHumanReview == true/
  );
});

test('Storage and human review consent flags are strictly enforced', () => {
  assert.match(rulesContent, /data\.consentStorage is bool && data\.consentStorage == true/);
  assert.match(rulesContent, /data\.consentHumanReview is bool && data\.consentHumanReview == true/);
});

test('Identity matching and strict hasAll/hasOnly key allowlists are enforced', () => {
  assert.match(rulesContent, /data\.ownerId == request\.auth\.uid/);
  assert.match(rulesContent, /data\.keys\(\)\.hasAll\(/);
  assert.match(rulesContent, /data\.keys\(\)\.hasOnly\(/);
});

test('isValidStringList validates elements beyond index 0 (indices 0..11)', () => {
  assert.match(rulesContent, /isValidStringItem\(arr, 0, maxItemLen\)/);
  assert.match(rulesContent, /isValidStringItem\(arr, 1, maxItemLen\)/);
  assert.match(rulesContent, /isValidStringItem\(arr, 5, maxItemLen\)/);
  assert.match(rulesContent, /isValidStringItem\(arr, 11, maxItemLen\)/);
});

test('Citizens must create PENDING reviewCases and only reviewers can update decision fields', () => {
  assert.match(rulesContent, /incoming\(\)\.status == 'PENDING'/);
  assert.match(rulesContent, /allow update: if isReviewer\(\)/);
  assert.match(rulesContent, /'humanVerdict'/);
  assert.match(rulesContent, /'agreesWithAi'/);
  assert.match(rulesContent, /'reviewedByName'/);
  assert.match(rulesContent, /'reviewedByPhoto'/);
});

test('inputType allows image and qr alongside sms, whatsapp, url, upi_request', () => {
  assert.match(
    rulesContent,
    /val in \['sms', 'whatsapp', 'url', 'upi_request', 'image', 'qr'\]/
  );
});

test('New audit event types are allowlisted in auditLogs', () => {
  for (const evt of [
    'ACCOUNT_LINKED',
    'DATA_EXPORTED',
    'REVIEWER_GRANTED',
    'EVIDENCE_REVIEWED',
    'REVIEW_DECISION',
  ]) {
    assert.ok(rulesContent.includes(`'${evt}'`), `Missing audit event ${evt}`);
  }
});

test('/reviewerRequests enforces owner create with PENDING status and blocks client status updates', () => {
  assert.match(rulesContent, /match \/reviewerRequests\/\{uid\}/);
  assert.match(rulesContent, /data\.status == 'PENDING'/);
  assert.match(rulesContent, /match \/reviewerRequests\/\{uid\}[\s\S]*allow update: if false;/);
});

test('/userProfiles blocks clients from writing role field', () => {
  assert.match(rulesContent, /match \/userProfiles\/\{uid\}/);
  assert.match(rulesContent, /!\('role' in data\.keys\(\)\)/);
});

test('/vpaReputation and /admins deny all client writes', () => {
  assert.match(rulesContent, /match \/vpaReputation\/\{hash\}[\s\S]*allow read, write: if false;/);
  assert.match(rulesContent, /match \/admins\/\{uid\}[\s\S]*allow list, create, update, delete: if false;/);
});

test('Storage rules enforce 5 MB image-only owner upload and consent-gated reviewer read', () => {
  assert.match(storageRulesContent, /match \/evidence\/\{uid\}\/\{fileName\}/);
  assert.match(storageRulesContent, /request\.resource\.size <= 5 \* 1024 \* 1024/);
  assert.match(
    storageRulesContent,
    /request\.resource\.contentType in \['image\/jpeg', 'image\/png', 'image\/webp'\]/
  );
  assert.match(storageRulesContent, /consentHumanReview == true/);
  assert.match(storageRulesContent, /request\.auth\.token\.role in \['reviewer', 'admin'\]/);
});
