import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyStreamResponse,
  consumeTranscriptionStreamResponse,
  extractSseFrames,
  NonSseFallbackError,
} from './transcribeStream';

test('extractSseFrames parses LF and CRLF blocks, comments, and trailing remainder', () => {
  const input =
    ': stream-open\r\n\r\n' +
    'event: stage\r\n' +
    'data: {"step":"transcribe","progress":26}\r\n\r\n' +
    'event: thought\n' +
    'data: {"text":"line1"}\n\n' +
    'event: result\n' +
    'data: {"result":{"title":"Song","lines":[]}}';

  const pass1 = extractSseFrames(input, false);
  assert.equal(pass1.frames.length, 2);
  assert.equal(pass1.frames[0].event, 'stage');
  assert.equal(pass1.frames[1].event, 'thought');
  assert.ok(pass1.rest.includes('event: result'));

  const pass2 = extractSseFrames(pass1.rest, true);
  assert.equal(pass2.frames.length, 1);
  assert.equal(pass2.frames[0].event, 'result');
  assert.equal(pass2.rest, '');
});

test('classifyStreamResponse distinguishes sse, json, html, and stripped headers', () => {
  assert.equal(classifyStreamResponse('text/event-stream; charset=utf-8', true), 'sse');
  assert.equal(classifyStreamResponse('TEXT/EVENT-STREAM', true), 'sse');
  assert.equal(classifyStreamResponse('application/json; charset=utf-8', true), 'json');
  assert.equal(classifyStreamResponse('text/html; charset=utf-8', true), 'html');
  assert.equal(classifyStreamResponse('text/plain', true), 'sse');
  assert.equal(classifyStreamResponse('', true), 'sse');
  assert.equal(classifyStreamResponse('text/event-stream', false), 'fallback');
});

test('consumeTranscriptionStreamResponse handles SSE even when proxy strips Content-Type', async () => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(': keepalive\r\n\r\nevent: stage\r\ndata: {"step":"search","status":"active"}\r\n\r\n'));
      controller.enqueue(encoder.encode('event: result\r\ndata: {"result":{"title":"Verified","lines":[]}}'));
      controller.close();
    },
  });
  const resp = new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/plain' },
  });

  const events: string[] = [];
  const envelope = await consumeTranscriptionStreamResponse(resp, (name) => {
    events.push(name);
  });
  assert.deepEqual(events, ['stage', 'result']);
  assert.equal(envelope.result?.title, 'Verified');
});

test('consumeTranscriptionStreamResponse parses application/json response seamlessly', async () => {
  const resp = new Response(
    JSON.stringify({ result: { title: 'Unary Fallback', lines: [] } }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );
  const envelope = await consumeTranscriptionStreamResponse(resp, () => {});
  assert.equal(envelope.result?.title, 'Unary Fallback');
});

test('consumeTranscriptionStreamResponse throws NonSseFallbackError on HTML response', async () => {
  const resp = new Response('<!doctype html><html><body>SPA</body></html>', {
    status: 200,
    headers: { 'content-type': 'text/html' },
  });
  await assert.rejects(
    () => consumeTranscriptionStreamResponse(resp, () => {}),
    (err: unknown) => err instanceof NonSseFallbackError
  );
});

test('consumeTranscriptionStreamResponse throws NonSseFallbackError on disguised HTML body', async () => {
  const resp = new Response('<!DOCTYPE html><html></html>', {
    status: 200,
    headers: { 'content-type': 'application/octet-stream' },
  });
  await assert.rejects(
    () => consumeTranscriptionStreamResponse(resp, () => {}),
    (err: unknown) => err instanceof NonSseFallbackError
  );
});
