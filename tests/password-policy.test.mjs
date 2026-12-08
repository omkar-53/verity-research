import assert from 'node:assert/strict';
import test from 'node:test';
import { isStrongPassword } from '../server/password-policy.mjs';

test('registration password policy accepts a long mixed password', () => {
  assert.equal(isStrongPassword('Verity-Research2026!'), true);
});

test('registration password policy rejects missing length or character classes', () => {
  for (const password of ['Short1!', 'alllowercasewords', 'NOLOWERCASE123!', 'NoDigitsHere!!', 'NoSymbol123456'])
    assert.equal(isStrongPassword(password), false, password);
});
