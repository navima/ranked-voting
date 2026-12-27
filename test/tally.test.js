import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SYSTEMS, tally } from '../src/tally.js';

const repeat = (times, ballot) => Array.from({ length: times }, () => ballot);

describe('tally', () => {
  it('has no winner without ballots', () => {
    for (const system of Object.keys(SYSTEMS)) {
      assert.deepEqual(tally(system, [], 3).winners, [], system);
    }
  });

  it('counts plurality and approval votes, reporting ties', () => {
    assert.deepEqual(tally('plurality', [[1], [1], [0]], 3).winners, [1]);
    const result = tally('approval', [[0, 1], [1, 2], [0]], 3);
    assert.deepEqual(result.scores, [2, 2, 1]);
    assert.deepEqual(result.winners, [0, 1]);
  });

  it('adds up scores', () => {
    assert.deepEqual(tally('score', [[5, 0, 3], [1, 2, 3]], 3).scores, [6, 2, 6]);
  });

  it('awards Borda points and nothing to unranked candidates', () => {
    assert.deepEqual(tally('borda', [[0, 1, 2], [1]], 3).scores, [2, 3, 0]);
  });

  it('transfers instant-runoff votes until a majority', () => {
    const ballots = [...repeat(4, [0]), ...repeat(3, [1]), ...repeat(2, [2, 1])];
    const result = tally('irv', ballots, 3);
    assert.deepEqual(result.winners, [1]);
    assert.deepEqual(result.rounds.map((r) => r.counts), [[4, 3, 2], [4, 5, null]]);
  });

  it('ignores exhausted ballots when determining the majority', () => {
    const ballots = [...repeat(3, [0]), ...repeat(2, [1]), [2]];
    const result = tally('irv', ballots, 3);
    assert.deepEqual(result.winners, [0]);
    assert.equal(result.rounds.at(-1).exhausted, 1);
  });

  it('settles a tie for last place using earlier rounds', () => {
    // Candidates 1 and 2 are level in round 2, but 2 had fewer votes in round 1.
    const ballots = [...repeat(5, [0]), ...repeat(3, [1]), ...repeat(2, [2]), [3, 2]];
    const { rounds } = tally('irv', ballots, 4);
    assert.deepEqual(rounds[1].eliminated, [2]);
    assert.equal(rounds[1].tieBreak, false);
  });

  it('declares a tie when all remaining candidates are level', () => {
    assert.deepEqual(tally('irv', [[0], [1]], 3).winners, [0, 1]);
  });
});

describe('ballot validation', () => {
  it('rejects ballots that do not fit the system', () => {
    assert.equal(SYSTEMS.plurality.isValid([0, 1], 3), false);
    assert.equal(SYSTEMS.approval.isValid([], 3), false);
    assert.equal(SYSTEMS.irv.isValid([0, 0], 3), false);
    assert.equal(SYSTEMS.borda.isValid([3], 3), false);
    assert.equal(SYSTEMS.score.isValid([6, 0, 0], 3), false);
    assert.equal(SYSTEMS.score.isValid([1, 2], 3), false);
    assert.equal(SYSTEMS.score.isValid([0, 0, 0], 3), true);
  });
});
