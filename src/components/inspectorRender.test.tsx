/**
 * The editor (Lyrics tab) and the style settings (Style tab) must render whatever the preset /
 * preference database returned: nothing, nulls, odd shapes, an unknown saved tab. And the tab bar must
 * stay three separate tabs even without the design-system CSS (it once collapsed into the plain text
 * "LyricsStyleTrack" with the settings out of sight).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LyricsInspector } from './LyricsInspector';
import { InspectorTabBar, INSPECTOR_TABS, normalizeInspectorTab } from './InspectorTabBar';
import { PanelErrorBoundary } from './PanelErrorBoundary';
import { createDemoProject } from '../data/presets';
import type { LeftInspectorTab } from '../types/studio';

const CALLBACKS = [
  'onTabChange', 'onSelectLine', 'onUpdateLine', 'onAddLine', 'onClearAllLines', 'onDeleteLine', 'onSplitLine',
  'onMergeWithNext', 'onShiftAll', 'onUpdateStyle', 'onSwitchStyle', 'onResetStyle', 'onAddPhotos', 'onSetCdImage',
  'onClearCdImage', 'onRemovePhoto', 'onMovePhoto', 'onUploadFont', 'onUpdateMeta', 'onOpenImport', 'onRefineWithAi',
  'onAiResync', 'onImproveSync', 'onToggleLineLock', 'onAiFindAndSync', 'onSyncSettingsChange', 'onCommitHistory', 'onSaveNewStylePreset',
  'onUpdateStylePreset', 'onLoadStylePreset', 'onDeleteStylePreset', 'onUploadCommunityPreset', 'onUseCommunityPreset',
  'onCopyCommunityPreset', 'onRemoveCommunityPreset',
];

type InspectorProps = React.ComponentProps<typeof LyricsInspector>;

function inspectorProps(activeTab: unknown, extra: Record<string, unknown> = {}): InspectorProps {
  const noop = () => undefined;
  const props: Record<string, unknown> = {
    activeTab,
    project: {
      ...createDemoProject('test_user'),
      lyrics: [
        { id: 'l1', text: 'Midnight on the highway', start: 1, end: 3, words: [] },
        { id: 'l2', text: 'Headlights in the rain', start: 3.2, end: 5.5, words: [] },
      ],
    },
    activeLineId: null,
    getCurrentTime: () => 0,
    selectedLineId: null,
    hasLocalMedia: false,
    isRefining: false,
    backgroundPhotos: [],
    backgroundPhotosVersion: 0,
    userFonts: [],
    stylePresets: [],
    currentUid: 'test_user',
    activePresetId: null,
    presetBusyId: null,
    ...extra,
  };
  for (const name of CALLBACKS) if (!(name in props)) props[name] = noop;
  return props as unknown as InspectorProps;
}

function tabsIn(html: string): Array<{ label: string; selected: boolean; style: string }> {
  const out: Array<{ label: string; selected: boolean; style: string }> = [];
  const re = /<button[^>]*role="tab"[^>]*>([^<]*)<\/button>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    out.push({
      label: m[1],
      selected: /aria-selected="true"/.test(m[0]),
      style: /style="([^"]*)"/.exec(m[0])?.[1] ?? '',
    });
  }
  return out;
}

test('normalizeInspectorTab keeps the tabs and turns anything else into lyrics', () => {
  for (const t of INSPECTOR_TABS) assert.equal(normalizeInspectorTab(t.id), t.id);
  for (const bad of [undefined, null, '', 'LyricsStyleTrack', 'styles', 42, {}]) assert.equal(normalizeInspectorTab(bad), 'lyrics');
});

test('tab bar: separate tabs laid out inline, so they never collapse into "LyricsStyleTrack"', () => {
  const html = renderToStaticMarkup(<InspectorTabBar activeTab="style" onTabChange={() => undefined} />);
  const tabs = tabsIn(html);
  assert.deepEqual(tabs.map((t) => t.label), ['Lyrics', 'Style', 'Track', 'AI']);
  assert.deepEqual(tabs.map((t) => t.selected), [false, true, false, false]);
  for (const t of tabs) {
    assert.match(t.style, /display:inline-flex/);
    assert.match(t.style, /flex:1 1 0/);
    assert.match(t.style, /padding:/);
  }
  assert.match(html, /role="tablist"[^>]*style="[^"]*display:flex/);
});

test('tab bar: an unknown tab value selects Lyrics', () => {
  const html = renderToStaticMarkup(<InspectorTabBar activeTab={'bogus' as LeftInspectorTab} onTabChange={() => undefined} />);
  assert.deepEqual(tabsIn(html).map((t) => t.selected), [true, false, false, false]);
});

const DB_ANSWERS: Array<[string, Record<string, unknown>]> = [
  ['nothing from the database', {}],
  ['empty lists', { stylePresets: [], communityPresets: [], communityError: null }],
  ['database not reachable', { communityPresets: [], communityError: 'Could not load community presets right now. Retrying.' }],
  ['null lists (unexpected shape)', { stylePresets: null, communityPresets: null }],
  [
    'presets from the database (source cloud) with missing fields',
    {
      stylePresets: [
        { id: 'p1', name: 'Mine', styleId: 'primo-v1', style: {}, ownerId: 'test_user', updatedAt: 1, source: 'cloud' },
        { id: 'p2', name: '', styleId: 'not-a-style', style: null, ownerId: 'someone', source: 'local' },
      ],
      activePresetId: 'p1',
      communityPresets: [{ id: 'c1', name: 'Shared', styleId: 'primo-v1', style: {}, ownerId: 'x', ownerName: '', createdAt: 0 }],
    },
  ],
];

for (const tab of ['lyrics', 'style', 'track', 'not-a-tab'] as const) {
  for (const [what, extra] of DB_ANSWERS) {
    test(`inspector renders the ${tab} tab with ${what}`, () => {
      const html = renderToStaticMarkup(<LyricsInspector {...inspectorProps(tab, extra)} />);
      assert.deepEqual(tabsIn(html).map((t) => t.label).slice(0, 3), ['Lyrics', 'Style', 'Track']);
      // the panel under the tabs has its real content, not just the tab bar
      const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      assert.ok(!/could not open/.test(html), `the ${tab} panel crashed`);
      const expected = tab === 'style' ? /Video style/i : tab === 'track' ? /Song title/ : /Add line.*Midnight on the highway/;
      assert.match(text, expected, `the ${tab} panel rendered without its content`);
      assert.ok(text.length > 120);
    });
  }
}

test('PanelErrorBoundary: a crash shows a message with Retry, and a new tab / style tries again', () => {
  const state = PanelErrorBoundary.getDerivedStateFromError(new Error('boom'));
  assert.equal(state.error?.message, 'boom');
  assert.equal(PanelErrorBoundary.getDerivedStateFromError('plain').error?.message, 'plain');

  const boundary = new PanelErrorBoundary({ label: 'Style settings', resetKey: 'style:a', children: null });
  boundary.state = { error: new Error('boom'), resetKey: 'style:a' };
  const html = renderToStaticMarkup(<>{boundary.render()}</>);
  assert.match(html, /role="alert"/);
  assert.match(html, /Style settings could not open/);
  assert.match(html, /boom/);
  assert.match(html, />Retry</);

  assert.equal(PanelErrorBoundary.getDerivedStateFromProps({ label: 'x', resetKey: 'style:a', children: null }, boundary.state), null);
  assert.deepEqual(PanelErrorBoundary.getDerivedStateFromProps({ label: 'x', resetKey: 'style:b', children: null }, boundary.state), {
    resetKey: 'style:b',
    error: null,
  });
});

test('the AI tab shows the panel App hands in (and a note when there is none)', () => {
  const html = renderToStaticMarkup(<LyricsInspector {...inspectorProps('ai', { aiPanel: <p>AI-PANEL-HERE</p> })} />);
  assert.deepEqual(tabsIn(html).map((t) => t.selected), [false, false, false, true]);
  assert.match(html, /AI-PANEL-HERE/);
  const none = renderToStaticMarkup(<LyricsInspector {...inspectorProps('ai')} />);
  assert.match(none, /AI helper is not available/);
});
