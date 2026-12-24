/** The AI tab renders before any model, device check or worker exists (server render = first paint). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import AiAgentPanel from './AiAgentPanel';
import { createDemoProject } from '../../data/presets';

test('first paint: empty chat with quick actions and the device check', () => {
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
      loadAudio={async () => ({ durationSec: 0 })}
    />
  );
  assert.match(html, /data-testid="ai-agent-panel"/);
  assert.match(html, /Free AI that runs on this device/);
  for (const label of ['Find song', 'Fix lyrics', 'Sync timing', 'Captions', 'Thumbnail', 'Upload audio']) assert.ok(html.includes(label), label);
  assert.match(html, /Checking this device/);
  assert.match(html, /aria-label="Message the AI"/);
});
