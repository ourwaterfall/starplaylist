import { test } from 'node:test';
import assert from 'node:assert/strict';

// Mirror of authDomainFor in src/firebase.ts (firebase.ts initializes Firebase on import).
function authDomainFor(hostname: string, fallback: string): string {
  const h = (hostname || '').toLowerCase();
  if (h === 'ourstarplaylist.us' || h.endsWith('.ourstarplaylist.us')) return h;
  return fallback;
}

test('custom domain signs in on itself; others keep firebaseapp.com', () => {
  const fb = 'gen-lang-client-0923682955.firebaseapp.com';
  assert.equal(authDomainFor('ourstarplaylist.us', fb), 'ourstarplaylist.us');
  assert.equal(authDomainFor('www.ourstarplaylist.us', fb), 'www.ourstarplaylist.us');
  assert.equal(authDomainFor('ourstarplaylist.ai.studio', fb), fb);
  assert.equal(authDomainFor('localhost', fb), fb);
  assert.equal(authDomainFor('evilourstarplaylist.us', fb), fb);
});
