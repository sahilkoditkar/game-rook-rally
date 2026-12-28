// A driver that slides: handbrake in, then steer to hold the angle on the
// power. The game never uses it. It is here to see what drift scores a road
// gives, and for the tests.
import { SPACING } from '../js/track.js';
import { Car, STEP, autopilot } from '../js/car.js';
import { RunRules } from '../js/rules.js';
import { DriftScore, driftResult } from '../js/drift.js';
import { parTime } from '../js/progress.js';
import { clamp, wrapAngle } from '../js/util.js';

const STYLE = { pace: 0.92, look: 0.46, corner: 1 / 110, hold: 0.36, angle: 0.6 };

/** Keen drivers hold a slide; a beginner only pulls the handbrake now and then. */
export function makeDrifter(car, style = {}) {
  const s = { ...STYLE, ...style };
  const { track } = car;
  const out = {};
  let mode = 'drive';
  let time = 0;
  let dir = 1; // the way the corner turns
  const at = (metres) => clamp(car.idx + Math.round(metres / SPACING), 0, track.n - 1);
  const go = (next) => {
    mode = next;
    time = 0;
  };
  return (dt = STEP) => {
    time += dt;
    autopilot(car, { pace: s.pace, out });
    const bend = track.k[at(car.speed * s.look)];
    const over = Math.abs(car.ground.lat) - track.hw;
    const slip = Math.abs(car.slip);
    if (mode === 'drive' && Math.abs(bend) > s.corner && car.speed > 11 && time > 0.35 && over < -0.6) {
      dir = Math.sign(bend);
      go('flick');
    }
    if (mode === 'flick') {
      Object.assign(out, { hand: true, brake: 0, throttle: 0.6, steer: -dir });
      if (time > s.hold || slip > 0.32) go(s.beginner ? 'drive' : 'slide');
    } else if (mode === 'slide') {
      // How hard does the road ahead turn, and how hard is the car turning?
      const j = at(6 + car.speed * 0.45);
      const inside = clamp(-track.k[j] * 60, -1, 1) * (track.hw - 2.6);
      const dx = track.x[j] - Math.cos(track.h[j]) * inside - car.x;
      const dz = track.z[j] + Math.sin(track.h[j]) * inside - car.z;
      const need = ((2 * Math.sin(wrapAngle(Math.atan2(dx, dz) - Math.atan2(car.vx, car.vz)))) / Math.hypot(dx, dz)) * dir;
      const have = Math.abs(car.ay) / Math.max(6, car.speed) / Math.max(3, car.speed);
      const wide = -car.ground.lat * dir > 0 ? Math.max(0, over + 1.6) : 0;
      const exit = track.k[at(car.speed * s.look * 1.2)] * dir;
      let angle = clamp(s.angle + (need - have) * 14, 0.12, 0.75);
      if (exit < s.corner * 0.25 || need < -0.002) angle = 0;
      else if (wide) angle = Math.min(0.7, angle + wide * 0.12);
      const open = (angle - slip) * 2.2 - 0.32;
      const into = open > 0 ? open / 0.75 : (open / 2.2) * (angle ? 1 : 1.6);
      Object.assign(out, { hand: false, brake: 0, throttle: !angle ? 0.6 : wide > 0.6 ? 0.5 : 1, steer: -dir * clamp(into, -1, 1) });
      if ((slip < 0.13 && time > 0.25) || time > 9) go('drive');
    }
    return out;
  };
}

/** One drift run from line to line. `drive` makes the inputs for a car. */
export function driftRun(track, drive = makeDrifter, { levels, assist } = {}) {
  const car = new Car(track, levels);
  const rules = new RunRules(track);
  const drift = new DriftScore(track);
  let step = drive(car);
  const lost = {};
  let slid = 0;
  while (!rules.finished && rules.ticks * STEP < 600) {
    const input = step(STEP);
    car.step(STEP, assist ? assist(car, { ...input }) : input);
    for (const e of rules.step(car, STEP)) {
      if (e.type !== 'lost') continue;
      drift.lose('reset');
      car.place(car.idx);
      rules.addReset();
      step = drive(car);
    }
    for (const e of drift.step(car, STEP)) if (e.type === 'lost') lost[e.why] = (lost[e.why] ?? 0) + 1;
    if (drift.sliding) slid += car.speed * STEP;
    car.events.length = 0;
  }
  drift.bank();
  return { ...driftResult(drift, rules.total, parTime(track)), finished: rules.finished, missed: rules.missed, resets: rules.resets, lost, slid: slid / track.length };
}
