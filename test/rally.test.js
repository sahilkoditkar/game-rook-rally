import test from 'node:test';
import assert from 'node:assert/strict';
import { WAIT, clockOf, legTimes, standings, LiveGap } from '../js/rally.js';

const legs = (...times) => times.map((t) => ({ times: t }));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('a rally is won on the combined clock, not on stages won', () => {
  const all = legs([60, 63], [100, 102], [130, 120]); // red takes two, blue the last by more
  assert.equal(clockOf(all, 0), 290);
  assert.equal(clockOf(all, 1), 285);
  assert.deepEqual(standings(all), { win: 1, gap: 5, down: 5 });
  assert.deepEqual(standings(all.slice(0, 2)), { win: 0, gap: 5, down: 0 });
});

test('a winner who was never behind has nothing to come back from, and a tie is a tie', () => {
  assert.equal(standings(legs([50, 60], [50, 60])).down, 0);
  assert.deepEqual(standings(legs([50, 60], [60, 50])), { win: -1, gap: 0, down: 0 });
});

test('a car that is not home in time still gets a time', () => {
  const run = (total, finished = true) => ({ total, finished });
  assert.deepEqual(legTimes([run(60), run(70)]), [60, 70]);
  assert.deepEqual(legTimes([run(60), run(88, false)]), [60, 60 + WAIT], 'never closer than the wait');
  assert.deepEqual(legTimes([run(100, false), run(60)]), [100, 60], 'and its own penalties still count');
});

test('the live gap compares the two at the last place both have been', () => {
  const live = new LiveGap(100, legs([60, 64]));
  near(live.for(0), -4);
  near(live.for(1), 4);
  live.step(0, 50, 20); // red is far up the road
  live.step(1, 10, 5);
  for (let i = 11; i <= 30; i++) live.step(1, i, 5 + i);
  near(live.for(1), 4 + 35 - 20);
  live.step(0, 20, 99); // going backwards changes nothing
  near(live.for(1), 4 + 35 - 20);
  live.step(1, 1e6, 50); // over the line, however far past it
  near(live.for(0), -(live.for(1)));
});
