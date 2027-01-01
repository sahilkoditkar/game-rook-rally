// A rally: the three stages of a region on one clock, driven alone or against
// each other. A leg is { name, times, in }, with one time for each driver.

/** Seconds the last car in a duel has to get home after the first. */
export const WAIT = 30;

export const clockOf = (legs, player = 0) => legs.reduce((sum, leg) => sum + leg.times[player], 0);

/**
 * What a stage puts on each driver's clock. A car that was not home in time
 * still gets one, so that a bad stage can be won back: what its own clock said,
 * and never less than WAIT behind the best.
 */
export function legTimes(runs) {
  const best = Math.min(...runs.filter((r) => r.finished).map((r) => r.total));
  return runs.map((r) => (r.finished ? r.total : Math.max(r.total, best + WAIT)));
}

/** Who is ahead (-1 for nobody), by how much, and how far behind they have been. */
export function standings(legs) {
  const leads = legs.map((_, n) => clockOf(legs.slice(0, n + 1), 1) - clockOf(legs.slice(0, n + 1), 0)); // above 0: red leads
  const lead = leads[leads.length - 1];
  const win = lead === 0 ? -1 : lead > 0 ? 0 : 1;
  const down = win < 0 ? 0 : Math.max(0, ...leads.map((l) => (win ? l : -l)));
  return { win, gap: Math.abs(lead), down };
}

/**
 * The gap while a duel's rally is being driven. The car in front on the road
 * may be behind on the clock, so this compares the two at the last point that
 * both have reached, earlier stages included.
 */
export class LiveGap {
  constructor(samples, legs) {
    this.carried = clockOf(legs, 0) - clockOf(legs, 1);
    this.road = [0, 1].map(() => ({ far: -1, at: new Float64Array(samples) }));
  }
  step(player, idx, time) {
    const r = this.road[player];
    const to = Math.min(Math.floor(idx), r.at.length - 1);
    while (r.far < to) r.at[++r.far] = time;
  }
  /** Seconds this player is behind the other; below 0 is ahead. */
  for(player) {
    const [a, b] = this.road;
    const i = Math.min(a.far, b.far);
    const red = this.carried + (i < 0 ? 0 : a.at[i] - b.at[i]);
    return player ? -red : red;
  }
}
