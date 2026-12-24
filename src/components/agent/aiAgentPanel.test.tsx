/** The AI tab renders before any model list or provider answers (server render = first paint). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import AiAgentPanel from './AiAgentPanel';
import { createDemoProject } from '../../data/presets';

test('first paint: empty chat with quick actions and the provider order', () => {
  const noop = () => undefined;
  const html = renderToStaticMarkup(
    <AiAgentPanel
      project={createDemoProject('test_user')}
      hasLocalMedia={false}
      onUpdateStyle={noop}
      onSwitchStyle={noop}
      onUpdateMeta={noop}
      onOpenImport={noop}
      onReplaceLyrics={noop}
      onUndoLyrics={noop}
      transcribe={async () => []}
    />
  );
  assert.match(html, /data-testid="ai-agent-panel"/);
  assert.match(html, /Free cloud AI, nothing to set up/);
  for (const label of ['Find song', 'Fix lyrics', 'Sync timing', 'Captions', 'Thumbnail', 'Upload audio']) assert.ok(html.includes(label), label);
  assert.match(html, /Auto: Gemini \(app\) → Pollinations → AI Horde/);
  assert.doesNotMatch(html, /WebGPU|MB to download|Download \d/);
  assert.match(html, /aria-label="Message the AI"/);
});
