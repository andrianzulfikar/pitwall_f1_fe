import assert from 'node:assert/strict';
import { test } from 'node:test';
import { steerFromTouch } from '../src/features/hud/steerSlider';

test('Setir geser: tengah lurus, simetris, halus di tengah, penuh sebelum ujung, dan tidak lewat -1..1', () => {
  const at = (x: number) => steerFromTouch(100 + x, 100, 200);
  assert.equal(at(100), 0);
  assert.equal(at(180), 1);
  assert.equal(at(500), 1);
  assert.equal(at(-50), -1);
  assert.ok(Math.abs(at(130) + at(70)) < 1e-9);
  assert.ok(at(120) > 0 && at(120) < 0.25);
});
