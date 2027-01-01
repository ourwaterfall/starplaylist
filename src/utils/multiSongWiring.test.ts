/**
 * "Songs in this audio" wiring (2026-12-31): the parts that are not pure functions — the App's
 * scan handler, the automatic scan after the song agent, and the panel's button. Read from the
 * source so a regression in the conditions (which is exactly what made the user see one song and
 * a dead button) fails a test.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const app = read('App.tsx');
const panel = read('components/SongsInAudioPanel.tsx');
const inspector = read('components/LyricsInspector.tsx');

test('App: a scan that recognised nothing leaves the project untouched and says so', () => {
  const start = app.indexOf('const handleDetectSongsInAudio = useCallback(');
  assert.ok(start > 0, 'scan handler exists');
  const body = app.slice(start, app.indexOf('const handleDetectSongsInAudioRef', start));
  const emptyCheck = body.indexOf('if (result.sections.length === 0)');
  const firstWrite = body.indexOf('updateActiveProject(');
  assert.ok(emptyCheck > 0, 'empty result is handled explicitly');
  assert.ok(firstWrite > emptyCheck, 'nothing is written to the project before the empty-result check');
  assert.ok(/setMultiSongError\(msg\)/.test(body.slice(emptyCheck, firstWrite)), 'the user is told nothing was recognised');
  assert.ok(!/One song in this audio: your lyrics and timing are unchanged/.test(body), 'an unrecognised file is never reported as "one song"');
});

test('App: the scan button and the automatic scan can never be blocked by a stale busy flag', () => {
  const start = app.indexOf('const handleDetectSongsInAudio = useCallback(');
  const body = app.slice(start, app.indexOf('const handleDetectSongsInAudioRef', start));
  assert.ok(/if \(multiSongBusyRef\.current\) return;/.test(body), 'busy guard is a ref, not the state value');
  assert.ok(/multiSongBusyRef\.current = true/.test(body) && /multiSongBusyRef\.current = false/.test(body));
  assert.ok(/if \(!project\) \{/.test(body) && /Open a project with audio first/.test(body), 'a press with no project explains itself');
});

test('App: the automatic scan runs again for a file that only has one saved part, through the latest handler', () => {
  const gate = app.indexOf('audio.durationSec >= 30');
  assert.ok(gate > 0, 'auto-scan gate exists');
  const line = app.slice(gate, app.indexOf('\n', gate));
  assert.ok(/\(activeProject\.songSections\?\.length \?\? 0\) <= 1/.test(line), `gate: ${line.trim()}`);
  assert.ok(!/!activeProject\.songSections\?\.length/.test(line), 'one saved part must not stop the check');
  const block = app.slice(gate, gate + 600);
  assert.ok(/handleDetectSongsInAudioRef\.current\(\)/.test(block), 'the timer calls the latest handler (no stale closure)');
});

test('panel: the Detect / Re-run button is only disabled while busy or without audio', () => {
  const btn = panel.slice(panel.indexOf('data-testid="songs-in-audio-rerun"'));
  const disabled = btn.slice(0, btn.indexOf('onClick'));
  assert.ok(/disabled=\{busy \|\| !hasAudio\}/.test(disabled), `button disabled rule: ${disabled.replace(/\s+/g, ' ').slice(0, 120)}`);
  assert.ok(/Re-run recognition/.test(btn) && /Detect songs in this audio/.test(btn));
});

test('inspector: the button also works when the audio is only on the server', () => {
  assert.ok(/hasAudio=\{hasLocalMedia \|\| Boolean\(project\.mediaId\)\}/.test(inspector));
});
