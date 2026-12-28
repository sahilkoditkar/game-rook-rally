// Drift scoring: points for sliding down the road, chains, and the time bonus.
//
// It is stepped with the physics and only reads the car, so the same drive
// always scores the same.

import { SPACING } from './track.js';
import { clamp } from './util.js';

const ANGLE = 0.2; // radians sideways before it counts as a slide
const SPEED = 8; // metres a second, likewise
const FULL_ANGLE = (30 * Math.PI) / 180; // where the angle pays exactly 1
const FULL_SPEED = 25; // where the speed pays exactly 1
const PER_METRE = 10;
const LINK = 10; // metres a slide has to last to raise the multiplier
const EDGE = 0.9; // metres past the edge with some of the car still on the road
const OFF_TIME = 0.35; // seconds right off the road before the chain is lost
const CRASH = 0.15; // how hard a knock has to be to lose it

export const CHAIN_TIME = 4; // seconds to start the next slide
export const MAX_MULT = 5;
export const PER_SECOND = 50; // bonus for each second under the time limit

export class DriftScore {
  constructor(track) {
    this.track = track;
    this.banked = 0;
    this.chain = 0; // points not banked yet
    this.mult = 1; // what points count for as they are earned
    this.slides = 0; // slides in this chain that were long enough to count
    this.left = 0; // seconds to start another slide before the chain banks
    this.angle = 0; // degrees, for the gauge
    this.sliding = false;
    this.wide = false; // sliding, but too far off the road to score
    this.best = 0; // the best single chain
    this.metres = 0; // slid in all
    this.far = -Infinity; // the furthest down the road so far, in samples
    this.run = 0; // metres in this slide
    this.off = 0;
  }

  /** Advance by one physics step. Returns events: {type:'link'|'bank'|'lost'}. */
  step(car, dt) {
    const events = [];
    const { track } = this;
    const i = clamp(car.idx, 0, track.n - 1);
    const fx = Math.sin(track.h[i]);
    const fz = Math.cos(track.h[i]);
    const at = i + ((car.x - track.x[i]) * fx + (car.z - track.z[i]) * fz) / SPACING;
    // Only new road pays, so there is nothing to gain by going round in circles.
    const ahead = this.far === -Infinity ? 0 : clamp((at - this.far) * SPACING, 0, car.speed * dt * 1.5);
    this.far = Math.max(this.far, at);

    if (car.events.some((e) => e.type === 'hit' && e.kind !== 'car' && e.power > CRASH)) return this.lose('crash', events);
    const over = Math.abs(car.ground.lat) - car.ground.hw;
    this.off = over > EDGE && !car.air ? this.off + dt : 0;
    if (this.off > OFF_TIME) return this.lose('off', events);

    const slip = Math.abs(car.slip);
    this.angle = car.speed > 3 && !car.air ? (slip * 180) / Math.PI : 0;
    const sideways = !car.air && slip > ANGLE && car.speed > SPEED && car.vx * fx + car.vz * fz > 0;
    this.wide = sideways && over > EDGE;
    this.sliding = sideways && !this.wide;
    if (this.sliding) {
      const before = this.run;
      this.run += ahead;
      this.metres += ahead;
      this.chain += this.mult * ahead * worth(slip, car.speed);
      this.left = CHAIN_TIME;
      if (before < LINK && this.run >= LINK) {
        this.slides++;
        const mult = Math.min(MAX_MULT, this.slides);
        if (mult > this.mult) events.push({ type: 'link', mult });
        this.mult = Math.max(this.mult, mult);
      }
    } else if (!car.air) {
      this.run = 0;
      if (this.left > 0) {
        this.left -= dt;
        if (this.left <= 0) this.bank(events);
      }
    }
    return events;
  }

  /** What banking now would add. */
  get pending() {
    return Math.round(this.chain);
  }

  bank(events = []) {
    const points = this.pending;
    if (points) {
      this.banked += points;
      this.best = Math.max(this.best, points);
      events.push({ type: 'bank', points });
    }
    this.clear();
    return events;
  }

  /** A crash, the rough or a reset: the chain is gone, what is banked stays. */
  lose(why, events = []) {
    if (this.pending) events.push({ type: 'lost', why, points: this.pending });
    this.clear();
    return events;
  }

  clear() {
    this.chain = this.left = this.run = this.slides = 0;
    this.mult = 1;
    this.sliding = this.wide = false;
  }
}

const worth = (angle, speed) => PER_METRE * Math.min(1.5, angle / FULL_ANGLE) * Math.min(1.6, speed / FULL_SPEED);

/**
 * Medal scores, from the shape of the road: what every corner on it would pay
 * once through at a useful angle and the speed it allows, and a share of that
 * for each medal. On top comes the time bonus of a quick, tidy run, so that
 * hurrying down the road without sliding is not enough for a medal.
 */
const SHARE = { bronze: 0.22, silver: 0.45, gold: 0.8, ace: 1.3 };
const CORNER = 1 / 110; // anything straighter is not worth sliding for
const USEFUL = (24 * Math.PI) / 180;

export function driftTargets(track, par) {
  let road = 0;
  for (let i = track.startIdx; i < track.finishIdx; i++) if (Math.abs(track.k[i]) > CORNER) road += SPACING * worth(USEFUL, track.vmax[i]);
  const out = {};
  for (const m in SHARE) out[m] = Math.ceil((road * SHARE[m] + par * 0.25 * PER_SECOND) / 100) * 100;
  return out;
}

/** Seconds on the clock, penalties included, before the time bonus is nothing. */
export const timeLimit = (par) => Math.ceil(par * 1.3);

/** The whole score for a finished run. */
export function driftResult(drift, time, par) {
  const limit = timeLimit(par);
  const under = Math.max(0, limit - time);
  const bonus = Math.round(under * PER_SECOND);
  return { drift: drift.banked, bonus, under, limit, time, best: drift.best, score: drift.banked + bonus };
}
