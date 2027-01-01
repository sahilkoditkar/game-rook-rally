import test from 'node:test';
import assert from 'node:assert/strict';
import { sendScore, sendPast, hasBoards, driftBoard, rallyBoard } from '../js/board.js';
import { save, wipe } from '../js/progress.js';

/** A stand-in for the shared script, with only some boards open. */
function fake(open) {
  const sent = [];
  const past = [];
  globalThis.Scores = {
    ready: true,
    submit: async (game, value, board) => (open.includes(board) ? (sent.push([board, value]), { ok: true, rank: 1 }) : { ok: false }),
    addPast: (game, bests) => past.push(bests),
    boards: async () => open.map((board) => ({ game: 'rook-rally', board })),
  };
  return { sent, past };
}
const TIMES = ['forest-1'];
const ALL = ['forest-1', 'forest-1-drift', 'coast-1-drift', 'forest-rally'];

function played() {
  wipe();
  save.best['forest-1'] = { time: 60, medal: null };
  save.drift['forest-1'] = { score: 2000, medal: null };
  save.drift['coast-1'] = { score: 0, medal: null };
  save.rallies.forest = 300.5;
}

test('without the shared script nothing is sent and nothing breaks', async () => {
  delete globalThis.Scores;
  played();
  assert.equal(hasBoards(), false);
  assert.equal(await sendScore('forest-1', 1), null);
  await sendPast();
  assert.equal(save.pastSent, false);
});

test('a score gives back a rank, or null if it was refused', async () => {
  fake(TIMES);
  assert.equal(await sendScore('forest-1', 1), 1);
  assert.equal(await sendScore(driftBoard('forest-1'), 1), null);
});

test('old drift scores and rallies wait for their boards, then go once', async () => {
  played();
  const before = fake(TIMES);
  await sendPast();
  assert.deepEqual(before.past, [{ 'forest-1': 60000 }]);
  assert.deepEqual(before.sent, []);
  assert.equal(save.pastSent, false);

  const after = fake(ALL);
  await sendPast();
  assert.deepEqual(after.sent, [[driftBoard('forest-1'), 2000], [rallyBoard('forest'), 300500]], 'a score of nothing stays at home');
  await sendPast();
  assert.equal(after.sent.length, 2);
});
