import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveInitialLanguage, SUPPORTED_LANGUAGES } from './LanguageContext';
import { TRANSLATIONS } from '../i18n/translations';

function collectLeafPaths(obj: unknown, prefix = ''): Map<string, unknown> {
  const map = new Map<string, unknown>();
  if (Array.isArray(obj)) {
    map.set(prefix, obj);
    obj.forEach((item, idx) => {
      if (item && typeof item === 'object') {
        for (const [k, v] of collectLeafPaths(item, `${prefix}[${idx}]`)) {
          map.set(k, v);
        }
      }
    });
    return map;
  }
  if (obj && typeof obj === 'object') {
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      const next = prefix ? `${prefix}.${key}` : key;
      if (value && typeof value === 'object') {
        for (const [k, v] of collectLeafPaths(value, next)) {
          map.set(k, v);
        }
      } else {
        map.set(next, value);
      }
    }
  }
  return map;
}

test('resolveInitialLanguage validates stored language codes and defaults safely to en', () => {
  assert.equal(resolveInitialLanguage('en'), 'en');
  assert.equal(resolveInitialLanguage('hi'), 'hi');
  assert.equal(resolveInitialLanguage('bn'), 'bn');
  assert.equal(resolveInitialLanguage('fr'), 'en');
  assert.equal(resolveInitialLanguage(''), 'en');
  assert.equal(resolveInitialLanguage(null), 'en');
});

test('every supported language has 100% key parity and non-empty strings across EN, HI, and BN', () => {
  assert.equal(SUPPORTED_LANGUAGES.length, 3);
  const enLeaves = collectLeafPaths(TRANSLATIONS.en);
  assert.ok(enLeaves.size > 150, `Expected comprehensive translation bundle, got ${enLeaves.size} keys`);

  for (const lang of SUPPORTED_LANGUAGES) {
    const bundle = TRANSLATIONS[lang.code];
    const langLeaves = collectLeafPaths(bundle);

    for (const [keyPath, enVal] of enLeaves.entries()) {
      assert.ok(
        langLeaves.has(keyPath),
        `Missing translation key "${keyPath}" in language "${lang.code}"`
      );
      const val = langLeaves.get(keyPath);
      if (typeof enVal === 'string') {
        assert.equal(
          typeof val,
          'string',
          `Translation key "${keyPath}" in "${lang.code}" must be a string`
        );
        assert.ok(
          (val as string).trim().length > 0,
          `Translation key "${keyPath}" in "${lang.code}" must not be empty`
        );
      } else if (Array.isArray(enVal)) {
        assert.ok(Array.isArray(val), `Translation key "${keyPath}" in "${lang.code}" must be an array`);
        assert.equal(
          (val as unknown[]).length,
          enVal.length,
          `Array length mismatch for "${keyPath}" in "${lang.code}"`
        );
      }
    }
  }
});
