import test from 'node:test';
import assert from 'node:assert/strict';
import { aliasFamilyFor } from './fontStore';

test('uploaded font files alias to the family a style asks for', () => {
  for (const name of ['coolvetica rg', 'Coolvetica Rg', 'Coolvetica-Regular', 'coolvetica']) assert.equal(aliasFamilyFor(name), 'Coolvetica Rg', name);
  // other Coolvetica cuts are not the line face
  assert.equal(aliasFamilyFor('Coolvetica Rg Cond'), 'Coolvetica Rg Cond');
  for (const name of ['Veere', 'veere', 'Veere-Regular', 'veere rg', 'Veere_Regular', 'VEERE Display', 'Veere-Demo', 'Veere Personal Use']) assert.equal(aliasFamilyFor(name), 'Veere', name);
  assert.equal(aliasFamilyFor('Mickten-Regular'), 'Mickten');
  assert.equal(aliasFamilyFor('Veeresh Sans'), 'Veeresh Sans', 'only Veere itself');
});
