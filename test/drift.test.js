import test from 'node:test';
import assert from 'node:assert/strict';
import { STAGES, Track, SPACING } from '../js/track.js';
import { STEP, autopilot } from '../js/car.js';
import { autoAccelerate } from '../js/assist.js';
import { DriftScore, driftResult, driftTargets, timeLimit, CHAIN_TIME, MAX_MULT, PER_SECOND } from '../js/drift.js';
import { parTime, driftMedal, recordDrift, recordRun, bestFor, medalPoints, save, wipe, MEDALS } from '../js/progress.js';
import { driftRun, makeDrifter } from '../tools/drifter.js';

const track = new Track(STAGES[0]);
const deg = (d) => (d * Math.PI) / 180;

/** A pretend car that goes along the road at a set speed, angle and offset. */
class Slider {
  constructor(on = track) {
    this.track = on;
    this.at = on.startIdx + 10;
    this.drift = new DriftScore(on);
    this.log = [];
  }
  go(metres, { slip = 0, speed = 25, lat = 0, air = false, hit = null, back = false } = {}) {
    const n = Math.max(1, Math.round(metres / (speed * STEP)));
    for (let k = 0; k < n; k++) {
      this.at += ((back ? -1 : 1) * speed * STEP) / SPACING;
      const i = Math.round(this.at);
      const h = this.track.h[i];
      const along = (this.at - i) * SPACING;
      const s = (back ? -1 : 1) * speed;
      this.log.push(...this.drift.step({
        idx: i, x: this.track.x[i] + Math.sin(h) * along - Math.cos(h) * lat, z: this.track.z[i] + Math.cos(h) * along + Math.sin(h) * lat,
        vx: Math.sin(h) * s, vz: Math.cos(h) * s, speed, slip: deg(slip), air, ground: { lat, hw: 4 }, events: hit && k === 0 ? [{ type: 'hit', ...hit }] : [],
      }, STEP));
    }
    return this;
  }
  wait(seconds, o = {}) {
    return this.go(seconds * (o.speed ?? 25), o);
  }
  get types() {
    return this.log.map((e) => e.type).join(' ');
  }
}

test('driving straight scores nothing, and sliding does', () => {
  assert.equal(new Slider().go(100).drift.pending, 0);
  const one = new Slider().go(30, { slip: 30 }).drift;
  assert.ok(Math.abs(one.pending - 300) < 15, `${one.pending}`);
});

test('a bigger angle and more speed are worth more, up to a point', () => {
  const pay = (o) => new Slider().go(40, o).drift.pending;
  assert.ok(pay({ slip: 40 }) > pay({ slip: 20 }) * 1.7);
  assert.ok(pay({ slip: 30, speed: 32 }) > pay({ slip: 30, speed: 16 }) * 1.7);
  assert.equal(pay({ slip: 60 }), pay({ slip: 50 }), 'spinning is not better than sliding');
  assert.equal(pay({ slip: 30, speed: 5 }), 0, 'too slow to count');
});

test('linked slides count for more, and bank when the bar runs out', () => {
  const s = new Slider().go(30, { slip: 30 });
  const first = s.drift.pending;
  s.wait(1).go(30, { slip: 30 });
  assert.equal(s.drift.mult, 2);
  assert.ok(s.drift.pending > first * 2.4, `${s.drift.pending} after ${first}`);
  assert.equal(s.drift.banked, 0);
  const due = s.drift.pending;
  s.wait(CHAIN_TIME + 0.1);
  assert.equal(s.drift.banked, due);
  assert.equal(s.drift.pending, 0);
  assert.equal(s.drift.mult, 1);
  assert.equal(s.types, 'link bank');
});

test('the multiplier has a ceiling, and a twitch is not a slide', () => {
  const s = new Slider();
  for (let i = 0; i < 9; i++) s.go(14, { slip: 25 }).wait(0.4);
  assert.equal(s.drift.mult, MAX_MULT);
  const t = new Slider();
  for (let i = 0; i < 9; i++) t.go(4, { slip: 25 }).wait(0.4);
  assert.equal(t.drift.mult, 1);
});

test('a crash, the rough or a reset loses the chain but not what is banked', () => {
  const start = () => new Slider().go(30, { slip: 30 }).wait(CHAIN_TIME + 0.1).go(30, { slip: 30 });
  const kept = start().drift.banked;
  assert.ok(kept > 0);
  const crash = start().go(5, { slip: 30, hit: { power: 0.5, kind: 'tree' } });
  assert.deepEqual([crash.log.at(-1).type, crash.log.at(-1).why, crash.drift.banked], ['lost', 'crash', kept]);
  const off = start().go(20, { slip: 30, lat: 6 });
  assert.deepEqual([off.log.at(-1).type, off.log.at(-1).why, off.drift.banked, off.drift.pending], ['lost', 'off', kept, 0]);
  const reset = start();
  assert.equal(reset.drift.lose('reset')[0].why, 'reset');
  assert.equal(reset.drift.banked, kept);
  // A nudge from the other car, a light touch and a jump are all forgiven.
  for (const o of [{ hit: { power: 0.5, kind: 'car' } }, { hit: { power: 0.1, kind: 'tree' } }, { air: true, lat: 6 }]) assert.equal(start().go(12, o).types.includes('lost'), false, JSON.stringify(o));
});

test('the same piece of road only pays once', () => {
  const s = new Slider().go(40, { slip: 30 });
  const once = s.drift.pending;
  s.go(30, { slip: 30, back: true }).go(30, { slip: 30 });
  assert.ok(Math.abs(s.drift.pending - once) < 5, `${s.drift.pending} after ${once}`);
});

test('the time bonus counts down to nothing and never below', () => {
  const s = new Slider().go(30, { slip: 30 }).drift;
  s.bank();
  const limit = timeLimit(100);
  assert.equal(driftResult(s, limit - 10, 100).bonus, 10 * PER_SECOND);
  assert.equal(driftResult(s, limit + 30, 100).bonus, 0);
  assert.equal(driftResult(s, limit + 30, 100).score, s.banked);
});

test('only a better score is kept, and drift medals stay out of the medal points', () => {
  wipe();
  const s = STAGES[0];
  const t = { bronze: 100, silver: 200, gold: 300, ace: 400 };
  assert.deepEqual([99, 100, 250, 400].map((n) => driftMedal(n, t)), [null, 'bronze', 'silver', 'ace']);
  assert.ok(recordDrift(s, 250, t).pb);
  assert.equal(recordDrift(s, 150, t).pb, false);
  assert.equal(recordDrift(s, 420, t).gained, 'ace');
  assert.deepEqual(bestFor(s, true), { score: 420, medal: 'ace' });
  assert.equal(bestFor(s), null);
  assert.equal(medalPoints(), 0);
  recordRun(s, 60, 100);
  assert.equal(save.drift[s.id].score, 420);
  wipe();
});

const STYLES = [
  { pace: 0.88, hold: 0.32 }, { pace: 0.88, hold: 0.42 }, { pace: 0.95, hold: 0.32 }, { pace: 0.95, hold: 0.42 },
  { pace: 0.84, hold: 0.32, angle: 0.66, corner: 1 / 130, look: 0.4 },
  { beginner: true, hold: 0.25, corner: 1 / 60, pace: 0.9 },
];
for (const stage of STAGES) {
  test(`${stage.id} rewards sliding, not just hurrying`, () => {
    const road = new Track(stage);
    const targets = driftTargets(road, parTime(road));
    const [b, s, g, a] = MEDALS.map((m) => targets[m]);
    assert.ok(b < s && s < g && g < a);
    const racer = driftRun(road, (car) => () => autopilot(car));
    assert.ok(racer.score < b, `racing scored ${racer.score} of ${b}`);
    // No one way of sliding suits every road, so send a few.
    const best = Math.max(...STYLES.map((style) => driftRun(road, (car) => makeDrifter(car, style)).score));
    assert.ok(best >= b, `sliding scored ${best} of ${b}`);
  });
}

test('the same drive always scores the same', () => {
  assert.deepEqual(driftRun(track), driftRun(track));
});

test('auto accelerate keeps the power on in a slide, but only in drift mode', () => {
  // The tightest corner on the stage, far too fast.
  const idx = track.k.reduce((best, k, i) => (Math.abs(k) > Math.abs(track.k[best]) ? i : best), track.startIdx);
  const car = { speed: 40, slip: 0.5, drift: 1, idx, track, tune: { grip: 1 }, ground: { lat: 0, hw: 4 } };
  assert.deepEqual(autoAccelerate(car, { brake: 0, throttle: 0 }, true), { brake: 0, throttle: 1 });
  assert.notDeepEqual(autoAccelerate(car, { brake: 0, throttle: 0 }), { brake: 0, throttle: 1 });
  assert.equal(autoAccelerate(car, { brake: 1, throttle: 1 }, true).throttle, 0, 'the driver can still brake');
});
