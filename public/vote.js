import { SYSTEMS, api, getVoterId, getVoterName, h, setVoterName, show } from './common.js';

const MAX_SCORE = 5;
const params = new URLSearchParams(location.hash.slice(1));
const pollId = params.get('poll');
const token = params.get('token');
const pollUrl = `/api/polls/${encodeURIComponent(pollId)}`;

const request = (path, options = {}) => api(path, {
  ...options,
  headers: { Authorization: `Bearer ${token}`, 'X-Voter-Id': getVoterId() },
});

// Each builder returns the form control for a voting system and a function reading the ballot from it.
function choiceInput(poll, saved, multiple) {
  const inputs = poll.candidates.map((_, i) => h('input', {
    type: multiple ? 'checkbox' : 'radio',
    name: 'choice',
    checked: saved?.includes(i) ?? false,
    disabled: poll.closed,
  }));
  return {
    element: h('div', {}, poll.candidates.map((name, i) => h('label', { className: 'option' },
      inputs[i],
      h('span', { className: 'grow' }, name)))),
    read: () => inputs.flatMap((input, i) => (input.checked ? [i] : [])),
  };
}

function scoreInput(poll, saved) {
  const scales = poll.candidates.map((_, i) => Array.from({ length: MAX_SCORE + 1 }, (__, score) => h('input', {
    type: 'radio',
    name: `score-${i}`,
    checked: score === (saved?.[i] ?? 0),
    disabled: poll.closed,
  })));
  return {
    element: h('div', {}, poll.candidates.map((name, i) => h('div', {
      className: 'option score', role: 'radiogroup', 'aria-label': name,
    },
    h('span', { className: 'grow' }, name),
    h('div', { className: 'scale' }, scales[i].map((radio, score) => h('label', {}, radio, h('span', {}, String(score)))))))),
    read: () => scales.map((radios) => radios.findIndex((radio) => radio.checked)),
  };
}

function rankInput(poll, saved) {
  const ranking = [...(saved ?? [])];
  const element = h('div');
  const unrankedCandidates = () => poll.candidates.map((_, i) => i).filter((i) => !ranking.includes(i));

  // Re-rendering replaces the pressed button, so put focus on the first of focusKeys that is still usable.
  function update(change, ...focusKeys) {
    change();
    render();
    focusKeys.map((key) => element.querySelector(`[data-key="${key}"]:not(:disabled)`)).find(Boolean)?.focus();
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }

  const button = (key, text, label, onclick, disabled = false) => h('button', {
    type: 'button', className: 'icon', 'data-key': key, onclick, disabled, 'aria-label': label,
  }, text);

  const move = (candidate, from, to, ...focusKeys) => update(
    () => ranking.splice(to, 0, ...ranking.splice(from, 1)), ...focusKeys);

  function rankedItem(candidate, position) {
    const name = poll.candidates[candidate];
    const up = `up-${candidate}`;
    const down = `down-${candidate}`;
    return h('li', { className: 'option ranked' },
      h('span', { className: 'rank', 'aria-hidden': 'true' }, String(position + 1)),
      h('span', { className: 'grow' }, name),
      !poll.closed && h('span', { className: 'controls' },
        button(up, '↑', `Move ${name} up`, () => move(candidate, position, position - 1, up, down), position === 0),
        button(down, '↓', `Move ${name} down`, () => move(candidate, position, position + 1, down, up),
          position === ranking.length - 1),
        button(`remove-${candidate}`, '✕', `Remove ${name}`,
          () => update(() => ranking.splice(position, 1), `add-${candidate}`))));
  }

  function unrankedItem(candidate) {
    const name = poll.candidates[candidate];
    return h('button', {
      type: 'button',
      className: 'option add',
      'data-key': `add-${candidate}`,
      'aria-label': `Add ${name}`,
      disabled: poll.closed,
      onclick: () => {
        const next = unrankedCandidates().find((i) => i !== candidate);
        update(() => ranking.push(candidate), `add-${next}`, `up-${candidate}`, `remove-${candidate}`);
      },
    },
    h('span', { className: 'rank empty', 'aria-hidden': 'true' }, poll.closed ? '–' : '+'),
    h('span', { className: 'grow' }, name));
  }

  function render() {
    const unranked = unrankedCandidates();
    element.replaceChildren(...[
      ranking.length > 0 && h('h2', {}, 'Your ranking'),
      ranking.length > 0 && h('ol', {}, ranking.map(rankedItem)),
      unranked.length > 0 && h('h2', {}, ranking.length > 0 || poll.closed ? 'Not ranked' : 'Candidates'),
      unranked.length > 0 && !poll.closed && h('p', { className: 'muted' },
        ranking.length === 0 ? 'Tap in order of preference, favorite first.' : 'Tap to add. Ranking everyone is optional.'),
      ...unranked.map(unrankedItem),
    ].filter(Boolean));
  }

  render();
  return { element, read: () => ranking };
}

const BALLOTS = {
  plurality: (poll, saved) => choiceInput(poll, saved, false),
  approval: (poll, saved) => choiceInput(poll, saved, true),
  score: scoreInput,
  irv: rankInput,
  borda: rankInput,
};

async function showBallot(notice = '') {
  const poll = await request(pollUrl);
  const { ballot } = await request(`${pollUrl}/ballot`);
  const input = BALLOTS[poll.system](poll, ballot?.vote);
  const message = h('p', { role: 'status', className: notice && 'success' }, notice);
  const say = (text, tone = '') => {
    message.className = tone;
    message.textContent = text;
  };
  const nameInput = h('input', {
    required: true, maxLength: 60, value: getVoterName() ?? '', autocomplete: 'name', placeholder: 'Enter your name',
  });
  const submit = h('button', {}, ballot ? 'Update vote' : 'Submit vote');

  const form = h('form', {
    oninput: () => say(ballot ? 'You have unsaved changes.' : ''),
    onsubmit: async (event) => {
      event.preventDefault();
      const voterName = nameInput.value.trim();
      if (!voterName) {
        say('Enter your name.', 'error');
        nameInput.focus();
        return;
      }
      const vote = input.read();
      if (vote.length === 0) {
        say('Choose at least one candidate.', 'error');
        return;
      }
      setVoterName(voterName);
      submit.disabled = true;
      try {
        await request(`${pollUrl}/ballot`, { method: 'PUT', body: { voterName, vote } });
        await showBallot('✓ Vote saved. You can change it until the vote is closed.');
      } catch (error) {
        if (error.status === 409) return showBallot().catch(fail);
        say(error.message, 'error');
        submit.disabled = false;
      }
    },
  },
  !poll.closed && h('label', { className: 'name' }, 'Your name', nameInput),
  input.element,
  !poll.closed && h('div', { className: 'submit-bar' }, message, submit));

  let badge = ballot ? 'You have voted' : 'Not voted yet';
  if (poll.closed) badge = 'Closed';

  show(
    h('div', { className: 'hero' },
      h('span', { className: ballot && !poll.closed ? 'badge done' : 'badge' }, badge),
      h('h1', {}, poll.title),
      h('p', { className: 'muted' }, SYSTEMS[poll.system].help)),
    poll.closed && h('p', { className: 'notice' },
      ballot ? 'This vote is closed. Your ballot is shown below.' : 'This vote is closed. You did not vote.'),
    form,
  );
}

function fail(error) {
  show(h('h1', {}, 'Cannot vote'), h('p', { className: 'notice error' }, error.message));
}

async function start() {
  if (!pollId || !token) throw new Error('You need an invite link to vote.');
  await showBallot();
}

window.addEventListener('hashchange', () => location.reload());
start().catch(fail);
