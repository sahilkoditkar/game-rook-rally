// The leaderboard shared by the games on sahilkoditkar.github.io. Its script is
// missing when the game runs anywhere else, and the game plays on without it.
//
// A stage has two boards: times in milliseconds under its own id, and drift
// points. Each region has one more, for the combined time of its rally.

import { STAGES, REGION_IDS } from './track.js';
import { save, persist } from './progress.js';

const GAME = 'rook-rally';
export const driftBoard = (id) => `${id}-drift`;
export const rallyBoard = (region) => `${region}-rally`;

const scores = () => (globalThis.Scores?.ready ? globalThis.Scores : null);
export const hasBoards = () => !!scores();
export const openBoard = (board) => scores()?.open(GAME, board);

/** Resolves to the player's rank, or null if the score did not get there. */
export async function sendScore(board, value) {
  const result = await scores()?.submit(GAME, value, board);
  return result?.ok ? result.rank : null;
}

/** Bests from before the leaderboard. Each browser sends them once. */
export async function sendPast() {
  const it = scores();
  if (!it) return;
  const ms = (book, board, time) => Object.entries(book).map(([id, best]) => [board(id), time(best) * 1000]);
  it.addPast(GAME, Object.fromEntries(ms(save.best, (id) => id, (best) => best.time)));
  // addPast works once per game and stage times have used it, so the boards
  // that came later keep their own note.
  if (save.pastSent) return;
  const open = new Set((await it.boards())?.filter((b) => b.game === GAME).map((b) => b.board));
  if (![driftBoard(STAGES[0].id), rallyBoard(REGION_IDS[0])].every((b) => open.has(b))) return; // try next visit
  save.pastSent = true;
  persist();
  const past = [...Object.entries(save.drift).map(([id, best]) => [driftBoard(id), best.score]), ...ms(save.rallies, rallyBoard, (time) => time)];
  for (const [board, value] of past) if (value > 0) await sendScore(board, value);
}
