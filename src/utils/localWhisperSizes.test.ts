import test from 'node:test';
import assert from 'node:assert/strict';
import { LOCAL_WHISPER_OPTIONS, describeLocalModel, isLowMemoryDevice } from './localWhisper.ts';
import { LOCAL_WHISPER_SIZES } from './songProviders.ts';

test('on-device sizes: every size has a timestamped onnx-community build; base is the old default', () => {
  for (const s of LOCAL_WHISPER_SIZES) assert.match(LOCAL_WHISPER_OPTIONS[s].repo, /^onnx-community\/whisper-.*_timestamped$/);
  assert.equal(LOCAL_WHISPER_OPTIONS.base.repo, 'onnx-community/whisper-base_timestamped');
  assert.equal(LOCAL_WHISPER_OPTIONS['large-v3-turbo'].repo, 'onnx-community/whisper-large-v3-turbo_timestamped');
});

test('on-device: download size for the device path, and a warning for the big ones on phones', () => {
  assert.match(describeLocalModel('base', { webgpu: false, lowMemory: true }), /77 MB/);
  assert.doesNotMatch(describeLocalModel('base', { webgpu: false, lowMemory: true }), /phones/);
  assert.match(describeLocalModel('large-v3-turbo', { webgpu: true, lowMemory: false }), /1\.6 GB.*WebGPU/);
  assert.match(describeLocalModel('large-v3-turbo', { webgpu: true, lowMemory: true }), /Too big for most phones/);
  assert.match(describeLocalModel('medium', { webgpu: false, lowMemory: false }), /slow/);
  assert.equal(isLowMemoryDevice({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' }), true);
  assert.equal(isLowMemoryDevice({ deviceMemory: 4, userAgent: 'Mozilla/5.0 (Windows NT 10.0)' }), true);
  assert.equal(isLowMemoryDevice({ deviceMemory: 16, userAgent: 'Mozilla/5.0 (Macintosh)' }), false);
});
