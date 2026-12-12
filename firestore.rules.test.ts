import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Verifies that the production firestore.rules file enforces every invariant
 * required by security_spec.md and firebase-blueprint.json.
 */
test('firestore.rules enforces all Eight Pillars and Dirty Dozen defenses', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf8');

  assert.match(rules, /rules_version\s*=\s*'2'/);
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write:\s*if false;/);
  assert.match(rules, /function isValidId\(id\)/);
  assert.match(rules, /request\.auth\.token\.email_verified\s*==\s*true/);
  assert.match(rules, /function isValidUserProfile\(data\)/);
  assert.match(rules, /function isValidSimulation\(data,\s*userId,\s*simulationId\)/);
  assert.match(rules, /data\.items is list\s+&& data\.items\.size\(\) >= 1\s+&& data\.items\.size\(\) <= 50\s+&& data\.items\[0\] is map/);
  assert.match(rules, /allow list:\s*if isSignedIn\(\) && request\.auth\.uid == userId && resource\.data\.userId == request\.auth\.uid;/);
  assert.match(rules, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rules, /incoming\(\)\.updatedAt == request\.time/);
  assert.match(rules, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(/);
  assert.doesNotMatch(rules, /allow read:\s*if isSignedIn\(\)/);
  assert.doesNotMatch(rules, /allow list:\s*if isSignedIn\(\);/);
});
