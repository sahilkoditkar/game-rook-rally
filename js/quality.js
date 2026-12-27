// Keeps the frame rate up: lowers resolution, shadows, grass and the finishing
// touches when frames take too long, and raises them again when there is headroom.

// ratio: most device pixels drawn per CSS pixel. shadow, wide: size of the
// shadow maps near the car and all round it. samples: edge smoothing. ao, blur:
// how finely corners are shaded and motion is blurred. view: metres that full
// trees, plain trees, photographs of trees and undergrowth are drawn to.
// rings: grass, as [clumps, metres across, blades in each, height].
export const LEVELS = [
  { name: 'Low', ratio: 0.8, shadow: 1024, wide: 0, samples: 0, ao: 0, blur: 0, rays: false, view: { near: 16, mid: 60, far: 420, low: 45 }, rings: [[2400, 42, 4, 1]] },
  { name: 'Medium', ratio: 1.15, shadow: 1536, wide: 1024, samples: 2, ao: 0, blur: 0, rays: true, view: { near: 30, mid: 90, far: 650, low: 80 }, rings: [[6000, 46, 5, 1], [3000, 120, 4, 1.15]] },
  { name: 'High', ratio: 1.5, shadow: 2048, wide: 2048, samples: 4, ao: 8, blur: 7, rays: true, view: { near: 42, mid: 135, far: 950, low: 130 }, rings: [[15000, 52, 6, 1], [10000, 150, 5, 1.2]] },
  { name: 'Ultra', ratio: 2, shadow: 4096, wide: 2048, samples: 4, ao: 12, blur: 10, rays: true, view: { near: 70, mid: 190, far: 1250, low: 180 }, rings: [[30000, 60, 7, 1], [22000, 180, 6, 1.25]] },
];

const SLOW = 1 / 48; // average frame longer than this: step down
const FAST = 1 / 57; // shorter than this for a good while: try stepping up

export class Quality {
  constructor(onChange, start = 2) {
    this.onChange = onChange;
    this.mode = 'auto';
    this.level = start;
    this.ceiling = LEVELS.length - 1;
    this.reset();
  }
  get settings() {
    return LEVELS[this.level];
  }
  setMode(mode) {
    this.mode = mode;
    this.ceiling = LEVELS.length - 1;
    if (mode !== 'auto') this.go(+mode);
    this.reset();
  }
  reset() {
    this.avg = 1 / 60;
    this.good = 0;
    this.gaps = 0;
    this.wait = 1.5; // let things settle before judging
  }
  go(level) {
    if (level === this.level) return;
    this.level = level;
    this.onChange(this.settings);
    this.reset();
  }
  /** dt is the real time since the last frame. */
  update(dt) {
    if (this.mode !== 'auto') return;
    // One long gap is a hidden tab; several in a row is a computer that is struggling.
    this.gaps = dt > 0.4 ? this.gaps + 1 : 0;
    if (this.gaps === 1 || this.gaps === 2) return;
    dt = Math.min(dt, 0.4);
    this.wait -= dt;
    this.avg += (dt - this.avg) * 0.05;
    if (this.wait > 0) return;
    if (this.avg > SLOW && this.level > 0) {
      // If going up is what broke it, do not try that again this session.
      this.ceiling = Math.min(this.ceiling, this.level - 1 + (this.avg < SLOW * 1.15 ? 1 : 0));
      this.go(this.level - 1);
    } else if (this.avg < FAST) {
      this.good += dt;
      if (this.good > 9 && this.level < this.ceiling) this.go(this.level + 1);
    } else this.good = 0;
  }
}
