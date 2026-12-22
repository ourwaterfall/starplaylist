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
