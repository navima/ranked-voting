// Ballots are arrays of candidate indices (ordered for ranked systems),
// except for score voting, where they hold one score per candidate.

export const MAX_SCORE = 5;

function isChoiceList(vote, count, maxLength) {
  return Array.isArray(vote)
    && vote.length >= 1
    && vote.length <= maxLength
    && vote.every((i) => Number.isInteger(i) && i >= 0 && i < count)
    && new Set(vote).size === vote.length;
}

const zeros = (count) => new Array(count).fill(0);

function topScorers(scores, totalBallots) {
  if (totalBallots === 0) return [];
  const best = Math.max(...scores);
  return scores.flatMap((score, i) => (score === best ? [i] : []));
}

function additive(addBallot) {
  return (ballots, count) => {
    const scores = zeros(count);
    for (const ballot of ballots) addBallot(scores, ballot, count);
    return { scores, winners: topScorers(scores, ballots.length) };
  };
}

const countChoices = additive((scores, ballot) => {
  for (const i of ballot) scores[i] += 1;
});

function instantRunoff(ballots, count) {
  const active = new Set(Array.from({ length: count }, (_, i) => i));
  const rounds = [];
  if (ballots.length === 0) return { rounds, winners: [] };

  for (;;) {
    const counts = Array.from({ length: count }, (_, i) => (active.has(i) ? 0 : null));
    let exhausted = 0;
    for (const ballot of ballots) {
      const choice = ballot.find((i) => active.has(i));
      if (choice === undefined) exhausted += 1;
      else counts[choice] += 1;
    }

    const remaining = [...active];
    const total = ballots.length - exhausted;
    const max = Math.max(...remaining.map((i) => counts[i]));
    const min = Math.min(...remaining.map((i) => counts[i]));
    const round = { counts, exhausted, eliminated: [], tieBreak: false };
    rounds.push(round);

    if (max * 2 > total) return { rounds, winners: remaining.filter((i) => counts[i] === max) };
    if (max === min) return { rounds, winners: remaining };

    let lowest = remaining.filter((i) => counts[i] === min);
    // Candidates with no votes have nothing to transfer, so they can all leave at once.
    if (min > 0 && lowest.length > 1) {
      for (let r = rounds.length - 2; r >= 0 && lowest.length > 1; r -= 1) {
        const previousMin = Math.min(...lowest.map((i) => rounds[r].counts[i]));
        lowest = lowest.filter((i) => rounds[r].counts[i] === previousMin);
      }
      if (lowest.length > 1) {
        lowest = [lowest.at(-1)];
        round.tieBreak = true;
      }
    }
    round.eliminated = lowest;
    for (const i of lowest) active.delete(i);
  }
}

export const SYSTEMS = {
  plurality: {
    isValid: (vote, count) => isChoiceList(vote, count, 1),
    tally: countChoices,
  },
  approval: {
    isValid: (vote, count) => isChoiceList(vote, count, count),
    tally: countChoices,
  },
  score: {
    isValid: (vote, count) => Array.isArray(vote)
      && vote.length === count
      && vote.every((s) => Number.isInteger(s) && s >= 0 && s <= MAX_SCORE),
    tally: additive((scores, ballot) => {
      ballot.forEach((score, i) => { scores[i] += score; });
    }),
  },
  irv: {
    isValid: (vote, count) => isChoiceList(vote, count, count),
    tally: instantRunoff,
  },
  borda: {
    isValid: (vote, count) => isChoiceList(vote, count, count),
    // Unranked candidates receive no points.
    tally: additive((scores, ballot, count) => {
      ballot.forEach((i, position) => { scores[i] += count - 1 - position; });
    }),
  },
};

export function tally(system, ballots, candidateCount) {
  return { totalBallots: ballots.length, ...SYSTEMS[system].tally(ballots, candidateCount) };
}
