import test from 'node:test';
import assert from 'node:assert/strict';
import { newDb } from 'pg-mem';
import { createApiKeyStore, decryptSecret, encryptSecret, maskKey } from './apiKeys.ts';

test('keys are encrypted at rest, masked when shown, and env wins', async () => {
  assert.equal(maskKey('gsk_abcdefghijklmnop1234'), 'gsk_…1234');
  const enc = encryptSecret('secret-value');
  assert.ok(!enc.includes('secret-value'));
  assert.equal(decryptSecret(enc), 'secret-value');
  assert.equal(decryptSecret('v1:bad:data:x'), null);

  const { Pool } = newDb().adapters.createPg();
  const store = createApiKeyStore(new Pool());
  delete process.env.GROQ_API_KEY;
  await store.save('u1', 'groq', 'gsk_abcdefghijklmnopqrstuv1234');
  const st = await store.status('u1');
  assert.deepEqual(st.groq, { available: true, source: 'saved', preview: 'gsk_…1234' });
  assert.equal(st.replicate.available, false);
  assert.equal(JSON.stringify(st).includes('abcdefghijklmnop'), false);
  assert.equal(await store.resolve('groq', 'u1'), 'gsk_abcdefghijklmnopqrstuv1234');
  assert.equal(await store.resolve('groq', 'someone-else'), undefined);
  process.env.GROQ_API_KEY = 'env-key-wins-0000000000';
  assert.equal(await store.resolve('groq', 'u1'), 'env-key-wins-0000000000');
  assert.equal((await store.status('u1')).groq.source, 'env');
  delete process.env.GROQ_API_KEY;
  await store.remove('u1', 'groq');
  assert.equal(await store.resolve('groq', 'u1'), undefined);
  await assert.rejects(store.save('u1', 'groq', 'short'), /valid key/);
});

test('Cloudflare Workers AI counts as available only with both its token and its account id', async () => {
  const { Pool } = newDb().adapters.createPg();
  const store = createApiKeyStore(new Pool());
  delete process.env.CLOUDFLARE_AI_TOKEN;
  delete process.env.CLOUDFLARE_ACCOUNT_ID;
  await store.save('u1', 'cloudflare', 'cf_token_abcdefghijklmnopqrstuvwxyz');
  assert.equal((await store.status('u1')).cloudflare.available, false);
  await assert.rejects(store.save('u1', 'cloudflare-account', 'not-an-account-id'), /valid key/);
  await store.save('u1', 'cloudflare-account', '0123456789abcdef0123456789abcdef');
  const st = await store.status('u1');
  assert.equal(st.cloudflare.available, true);
  assert.equal(st['cloudflare-account'].available, true);
  process.env.CLOUDFLARE_ACCOUNT_ID = 'fedcba9876543210fedcba9876543210';
  assert.equal(await store.resolve('cloudflare-account', 'u1'), 'fedcba9876543210fedcba9876543210');
  delete process.env.CLOUDFLARE_ACCOUNT_ID;
});
