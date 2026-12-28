// Sends different drivers down every stage and prints their drift scores
// against the medals, to see whether the targets are fair.
import { STAGES, Track } from '../js/track.js';
import { autopilot } from '../js/car.js';
import { driftTargets } from '../js/drift.js';
import { parTime, driftMedal } from '../js/progress.js';
import { driftRun, makeDrifter } from './drifter.js';

const DRIVERS = {
  racer: (car) => () => autopilot(car),
  beginner: (car) => makeDrifter(car, { beginner: true, hold: 0.25, corner: 1 / 60, pace: 0.9 }),
  steady: (car) => makeDrifter(car, { pace: 0.88, hold: 0.42 }),
  keen: (car) => makeDrifter(car, { pace: 0.95, hold: 0.32 }),
};
for (const stage of STAGES) {
  const track = new Track(stage);
  const targets = driftTargets(track, parTime(track));
  const scores = Object.entries(DRIVERS).map(([name, drive]) => {
    const { score } = driftRun(track, drive);
    return `${name} ${score} ${driftMedal(score, targets) ?? 'none'}`;
  });
  console.log(`${stage.id} medals ${Object.values(targets).join(' ')} | ${scores.join(', ')}`);
}
