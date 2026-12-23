import { test } from 'node:test';
import assert from 'node:assert/strict';
import { primoSettings } from './primoStyle';
import { thunder1Settings } from './thunder1Style';
import { giantText, kennSettings } from './kennStyle';

test('primo v1 CD and thunderclouds v1: own Letter case, old saves stay as written', () => {
  assert.equal(primoSettings({}).textCase, 'none');
  assert.equal(thunder1Settings({}).textCase, 'none');
  assert.equal(primoSettings({ primo: { textCase: 'upper' } }).textCase, 'upper');
  assert.equal(thunder1Settings({ thunder1: { textCase: 'lower' } }).textCase, 'lower');
  assert.equal(primoSettings({ primo: { textCase: 'shout' as never } }).textCase, 'none');
});

test('kenn: giant words stay CAPITALS unless Giant words follow case', () => {
  assert.equal(kennSettings({}).giantFollowsCase, false);
  assert.equal(giantText("don't forget"), 'DONT FORGET');
  assert.equal(giantText("don't forget", true), 'dont forget');
});
