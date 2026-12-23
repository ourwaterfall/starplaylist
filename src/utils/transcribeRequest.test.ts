import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transcribeResilient, type TranscribeDeps } from './transcribeRequest';
import { isNetworkFetchError } from './transcriptionPlan';

const ok = (body: unknown, status = 200, ct = 'application/json') => new Response(JSON.stringify(body), { status, headers: { 'content-type': ct } });
const result = { result: { title: 'Again', lines: [{ text: 'you don\'t know', start: 1, end: 2 }] } };

function deps(script: Array<(url: string) => Promise<Response> | Response>, over: Partial<TranscribeDeps> = {}) {
  const calls: string[] = [];
  let bodies = 0;
  const d: TranscribeDeps = {
    fetch: async (url) => {
      calls.push(url);
      const step = script.shift();
      if (!step) throw new Error('no more scripted responses');
      return step(url);
    },
    body: () => {
      bodies++;
      return 'x';
    },
    authHeaders: async () => ({ Authorization: 'Bearer t' }),
    consumeStream: async (resp) => (await resp.json()) as never,
    signal: new AbortController().signal,
    sleep: async () => undefined,
    ...over,
  };
  return { d, calls, bodies: () => bodies };
}

test('Android\'s bare "network error" counts as a dropped connection (it used to fail the song)', () => {
  for (const m of ['network error', 'TypeError: network error', 'Failed to fetch', 'The network connection was lost.', 'net::ERR_HTTP2_PROTOCOL_ERROR', 'Error in input stream', 'NetworkError when attempting to fetch resource.'])
    assert.equal(isNetworkFetchError(new TypeError(m)), true, m);
  assert.equal(isNetworkFetchError(new Error('Unsupported file')), false);
  assert.equal(isNetworkFetchError(new DOMException('x', 'AbortError')), false);
});

test('stream drops with "network error" twice: falls back to the one-shot request and gets the lyrics', async () => {
  const net = () => Promise.reject(new TypeError('network error'));
  const { d, calls, bodies } = deps([net, net, () => ok(result)]);
  const env = await transcribeResilient(d);
  assert.equal(env.result?.title, 'Again');
  assert.deepEqual(calls, ['/api/transcribe-stream', '/api/transcribe-stream', '/api/transcribe']);
  assert.equal(bodies(), 3, 'a fresh body for every try');
});

test('the stream breaks while reading (mid-song): falls back and still finishes', async () => {
  let reads = 0;
  const { d, calls } = deps([() => ok({}), () => ok({}), () => ok(result)], {
    consumeStream: async () => {
      reads++;
      throw new TypeError('network error');
    },
  });
  const env = await transcribeResilient(d);
  assert.equal(env.result?.title, 'Again');
  assert.equal(reads, 2);
  assert.equal(calls.at(-1), '/api/transcribe');
});

test('the one-shot request retries dropped connections, busy servers and proxy pages, then succeeds', async () => {
  const { d, calls } = deps([
    () => ok({}, 503),
    () => Promise.reject(new TypeError('network error')),
    () => ok({ error: 'busy' }, 429),
    () => new Response('<html>sign in</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    () => ok(result),
  ], { unaryTries: 4 });
  // 503 on the stream -> one-shot; one-shot: network error, 429, html page, then the result
  const env = await transcribeResilient(d);
  assert.equal(env.result?.title, 'Again');
  assert.equal(calls.length, 5);
});

test('a real refusal (bad file) fails at once with the server\'s words, no pointless retries', async () => {
  const { d, calls } = deps([() => ok({ error: 'That file has no audio.' }, 400)]);
  await assert.rejects(transcribeResilient(d), /no audio/);
  assert.equal(calls.length, 1);
});

test('sends the sign-in on both requests (saved AI keys)', async () => {
  const seen: Array<Record<string, string>> = [];
  const { d } = deps([() => ok({}, 502), () => ok(result)]);
  const inner = d.fetch;
  d.fetch = (url, init) => {
    seen.push(init.headers as Record<string, string>);
    return inner(url, init);
  };
  await transcribeResilient(d);
  assert.equal(seen.length, 2);
  assert.ok(seen.every((h) => h.Authorization === 'Bearer t'));
});

test('cancelling stops right away', async () => {
  const ctrl = new AbortController();
  ctrl.abort();
  const { d, calls } = deps([() => ok(result)], { signal: ctrl.signal });
  await assert.rejects(transcribeResilient(d), (e: Error) => e.name === 'AbortError');
  assert.equal(calls.length, 0);
});

test('watchdog: a request that hangs is dropped and the one-shot request takes over (never stuck)', async () => {
  const hang = (_u: string) => new Promise<Response>(() => undefined);
  const calls: string[] = [];
  const env = await transcribeResilient({
    fetch: (url, init) => {
      calls.push(url);
      if (url === '/api/transcribe-stream')
        return new Promise<Response>((_, rej) => (init.signal as AbortSignal).addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError'))));
      return Promise.resolve(ok(result));
    },
    body: () => 'x',
    authHeaders: async () => ({}),
    consumeStream: async () => ({}),
    signal: new AbortController().signal,
    sleep: async () => undefined,
    idleTimeoutMs: 30,
  });
  void hang;
  assert.equal(env.result?.title, 'Again');
  assert.deepEqual(calls, ['/api/transcribe-stream', '/api/transcribe'], 'a timed-out stream goes straight to the fallback');
});

test('deadline: no new tries after the time budget, the part fails cleanly instead of looping', async () => {
  let t = 0;
  const { d, calls } = deps(Array.from({ length: 10 }, () => () => Promise.reject(new TypeError('network error'))), {
    now: () => t,
    deadlineMs: 1000,
    sleep: async () => {
      t += 800;
    },
  });
  await assert.rejects(transcribeResilient(d), /network error/);
  assert.ok(calls.length <= 4, `stopped after ${calls.length} tries`);
});

test('watchdog: a slow stream that keeps sending (keepalives) is NOT cut off; only silence is', async () => {
  const enc = new TextEncoder();
  let alive = 0;
  const slowStream = () => {
    let n = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(c) {
        await new Promise((r) => setTimeout(r, 15));
        if (n++ < 8) c.enqueue(enc.encode(': keepalive\n\n'));
        else c.close();
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const calls: string[] = [];
  const env = await transcribeResilient({
    fetch: async (url) => {
      calls.push(url);
      return slowStream();
    },
    body: () => 'x',
    authHeaders: async () => ({}),
    consumeStream: async (resp) => {
      const r = resp.body!.getReader();
      while (!(await r.read()).done) {
        /* read it all */
      }
      return { result: { title: 'Slow but fine', lines: [] } } as never;
    },
    signal: new AbortController().signal,
    sleep: async () => undefined,
    idleTimeoutMs: 60, // each keepalive comes every ~15 ms; the whole stream takes ~135 ms
    onAlive: () => alive++,
  });
  assert.equal((env.result as { title?: string })?.title, 'Slow but fine');
  assert.deepEqual(calls, ['/api/transcribe-stream'], 'no fallback, no retry');
  assert.ok(alive >= 8, `alive pokes: ${alive}`);
});
