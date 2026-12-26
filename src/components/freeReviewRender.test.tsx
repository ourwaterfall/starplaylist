/**
 * Free Review & Fix in the Studio (2026-12-25): the button is labelled free / on-device next to the
 * Gemini review, and the review panel shows the live status ("Reviewing…" → "Fixed N issues" →
 * "Ready ✓ video prepared" with the quality score) plus the timing fixes in its change list.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LyricsReviewPanel } from './LyricsReviewPanel';
import { LyricsInspector } from './LyricsInspector';
import { createDemoProject } from '../data/presets';
import { runFreeReview } from '../utils/freeReviewAgent';
import { initialReviewState, reduceReviewEvent } from '../utils/lyricsReviewState';
import type { ReviewEvent } from '../server/lyricsReview';
import type { ReviewLine } from '../utils/lyricsReview';

const line = (id: string, words: Array<[string, number, number]>): ReviewLine => ({ id, text: words.map((w) => w[0]).join(' '), start: words[0][1], end: words[words.length - 1][2], words: words.map(([text, start, end]) => ({ text, start, end })) });
const LINES = [
  line('a', [['you', 13.76, 14.42], ["don't", 14.42, 14.78], ['need', 14.78, 14.92], ['no', 14.92, 15.16], ['papers', 15.16, 15.52]]),
  line('d', [["I'm", 15.6, 15.7], ['gonna', 18.6, 18.62], ['take', 18.62, 18.64], ['a', 18.64, 18.66], ['good', 18.66, 18.68], ['girl', 18.68, 19.4]]),
];
const noop = () => undefined;
const panel = (st: ReturnType<typeof initialReviewState>) => renderToStaticMarkup(<LyricsReviewPanel state={st} onCancel={noop} onClose={noop} onUndoAll={noop} onUndoFix={noop} onJump={noop} />);

test('free review panel: "Reviewing…", the running fix count, then "Ready ✓ video prepared" with the score', async () => {
  const events: ReviewEvent[] = [];
  await runFreeReview({ lines: LINES, durationSec: 20, reference: null, onEvent: (e) => events.push(e) });
  let st = initialReviewState(LINES, 'free');
  assert.match(panel(st), /Free Review &amp; Fix/);
  assert.match(panel(st), /FREE · ON-DEVICE · NO KEY/);
  assert.match(panel(st), /Reviewing…/);
  // halfway: the timing step is done, fixes listed
  const mid = events.findIndex((e) => e.type === 'step' && e.id === 'timing' && e.status === 'done');
  for (const e of events.slice(0, mid + 1)) st = reduceReviewEvent(st, e);
  assert.match(panel(st), /Fixed \d+ issues? so far/);
  for (const e of events.slice(mid + 1)) st = reduceReviewEvent(st, e);
  const html = panel(st);
  assert.match(html, /Ready ✓ video prepared/);
  assert.match(html, /data-testid="review-quality">\d+</);
  assert.match(html, /Timing, flashing &amp; cut-off lines/);
});

test('Studio: the Free Review & Fix button (free / on-device) and its options sit above the Gemini review', () => {
  const html = renderToStaticMarkup(
    <LyricsInspector
      {...({
        activeTab: 'lyrics',
        project: { ...createDemoProject('u'), lyrics: [{ id: 'l1', text: 'hello there', start: 1, end: 2, words: [] }] },
        activeLineId: null,
        getCurrentTime: () => 0,
        selectedLineId: null,
        hasLocalMedia: true,
        isRefining: false,
        backgroundPhotos: [],
        backgroundPhotosVersion: 0,
        userFonts: [],
        stylePresets: [],
        currentUid: 'u',
        activePresetId: null,
        presetBusyId: null,
        onLyricsReview: noop,
        onFreeReview: noop,
        onAiFindAndSync: noop,
        autoReview: true,
        onAutoReviewChange: noop,
        freeReviewListen: true,
        onFreeReviewListenChange: noop,
      } as unknown as React.ComponentProps<typeof LyricsInspector>)}
    />
  );
  assert.ok(html.includes("free-review-fix"), "the Free Review button is rendered");
  assert.ok(html.indexOf('free-review-fix') < html.indexOf('ai-review-fix'));
  assert.match(html, /FREE · ON-DEVICE/);
  assert.match(html, /Gemini Review &amp; Fix/);
  assert.match(html, /data-testid="free-review-listen"/);
});
