import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSystemPrompt, closeJson, findJsonObjects, looseJsonParse, normalizeToolName, parseAgentReply, stripThinking, TOOL_SPECS } from './toolProtocol.ts';

test('a plain tool call parses', () => {
  const r = parseAgentReply('{"tool": "set_settings", "args": {"changes": {"fontSize": 72}}}');
  assert.equal(r.kind, 'tool');
  if (r.kind === 'tool') {
    assert.equal(r.tool, 'set_settings');
    assert.deepEqual(r.args, { changes: { fontSize: 72 } });
  }
});

test('code fences, prose around the JSON and thinking are ignored', () => {
  const r = parseAgentReply('<think>the user wants captions</think>Sure!\n```json\n{"tool":"create_captions","args":{"format":"srt"}}\n```\nDone.');
  assert.equal(r.kind, 'tool');
  if (r.kind === 'tool') assert.deepEqual(r.args, { format: 'srt' });
});

test('OpenAI / other shapes and aliases parse', () => {
  const a = parseAgentReply('{"name": "thumbnail", "arguments": "{\\"title\\": \\"Hi\\"}"}');
  assert.equal(a.kind, 'tool');
  if (a.kind === 'tool') {
    assert.equal(a.tool, 'make_thumbnail');
    assert.deepEqual(a.args, { title: 'Hi' });
  }
  const b = parseAgentReply('{"function_call": {"name": "find_song", "parameters": {}}}');
  assert.equal(b.kind, 'tool');
  if (b.kind === 'tool') assert.equal(b.tool, 'identify_song');
  assert.equal(normalizeToolName('Web Search'), 'web_lookup');
  assert.equal(normalizeToolName('nope'), null);
});

test('loose JSON: single quotes, trailing commas, bare keys, python literals', () => {
  assert.deepEqual(looseJsonParse("{'tool': 'get_settings', 'args': {},}"), { tool: 'get_settings', args: {} });
  assert.deepEqual(looseJsonParse('{tool: "switch_style", args: {style: "riri v1", on: True}}'), { tool: 'switch_style', args: { style: 'riri v1', on: true } });
  const r = parseAgentReply("{'tool': 'adjust_timing', 'args': {'mode': 'shift', 'seconds': -0.3}}");
  assert.equal(r.kind, 'tool');
});

test('final answers: {"final"}, {"tool":"final"} and plain prose', () => {
  assert.deepEqual(parseAgentReply('{"final": "All set!"}'), { kind: 'final', text: 'All set!', raw: '{"final": "All set!"}' });
  const t = parseAgentReply('{"tool": "final_answer", "args": {"text": "Bye"}}');
  assert.equal(t.kind, 'final');
  const p = parseAgentReply('Final answer: the song is in C major.');
  assert.equal(p.kind, 'final');
  if (p.kind === 'final') assert.equal(p.text, 'the song is in C major.');
});

test('unknown tools and broken JSON are invalid (the loop retries)', () => {
  assert.equal(parseAgentReply('{"tool": "launch_rocket", "args": {}}').kind, 'invalid');
  assert.equal(parseAgentReply('{"tool": "get_settings", "args": {"keys": "fo').kind, 'invalid');
  // only missing closing braces: closed and read
  assert.equal(parseAgentReply('{"tool": "get_settings", "args": {').kind, 'tool');
  assert.equal(parseAgentReply('').kind, 'invalid');
  assert.equal(parseAgentReply('{"foo": 1}').kind, 'invalid');
});

test('findJsonObjects respects strings with braces', () => {
  assert.deepEqual(findJsonObjects('a {"x": "}{"} b {"y": 2}'), ['{"x": "}{"}', '{"y": 2}']);
  assert.equal(stripThinking('<think>unfinished'), '');
});

test('the system prompt lists every tool and stays short', () => {
  const p = buildSystemPrompt({ projectTitle: 'Song', projectArtist: 'Artist', styleLabel: 'riri v1', lineCount: 20, durationSec: 180, hasAudio: true, settingHints: ['fontSize'], styleNames: ['riri v1'] });
  for (const t of TOOL_SPECS) assert.ok(p.includes(t.name));
  assert.ok(p.length < 3600, `prompt is ${p.length} chars`);
});

test('a tool call one brace short (Pollinations openai-fast, 2026-12-24) is closed and read', () => {
  const r = parseAgentReply('{"tool": "set_settings", "args": {"changes": {"fontSize": 48, "activeColor": "#FFD700"}}');
  assert.equal(r.kind, 'tool');
  if (r.kind === 'tool') {
    assert.equal(r.tool, 'set_settings');
    assert.deepEqual(r.args, { changes: { fontSize: 48, activeColor: '#FFD700' } });
  }
  // ...and one that closes with a stray bracket (the exact reply seen live)
  const r2 = parseAgentReply('{"tool": "set_settings", "args": {"changes": {"fontSize": 48, "activeColor": "#FFD700"}}]');
  assert.equal(r2.kind, 'tool');
  assert.equal(closeJson('{"a": "unterminated'), null);
  assert.equal(closeJson('{"a": 1}'), null, 'nothing to repair');
  assert.equal(closeJson('{"a": [1, 2'), '{"a": [1, 2]}');
  assert.equal(parseAgentReply('{"tool": "set_settings", "args": {"changes": {"x": "}').kind, 'invalid');
});
