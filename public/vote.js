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

function askName() {
  const input = h('input', { required: true, maxLength: 60, value: getVoterName() ?? '', autocomplete: 'name' });
  return new Promise((resolve) => {
    show(
      h('h1', {}, 'What is your name?'),
      h('form', {
        onsubmit: (event) => {
          event.preventDefault();
          const name = input.value.trim();
          if (!name) return;
          setVoterName(name);
          resolve(name);
        },
      },
      h('label', {}, 'Name', input),
      h('button', {}, 'Continue')),
    );
    input.focus();
  });
}

// Each builder returns the form control for a voting system and a function reading the ballot from it.
function choiceInput(poll, saved, multiple) {
  const inputs = poll.candidates.map((_, i) => h('input', {
    type: multiple ? 'checkbox' : 'radio',
    name: 'choice',
    checked: saved?.includes(i) ?? false,
    disabled: poll.closed,
  }));
  return {
    element: h('div', {}, poll.candidates.map((name, i) => h('label', { className: 'choice' }, inputs[i], name))),
    read: () => inputs.flatMap((input, i) => (input.checked ? [i] : [])),
  };
}

function scoreInput(poll, saved) {
  const selects = poll.candidates.map((_, i) => {
    const select = h('select', { disabled: poll.closed },
      Array.from({ length: MAX_SCORE + 1 }, (__, score) => h('option', { value: String(score) }, String(score))));
    select.value = String(saved?.[i] ?? 0);
    return select;
  });
  return {
    element: h('div', {}, poll.candidates.map((name, i) => h('label', { className: 'score' }, name, selects[i]))),
    read: () => selects.map((select) => Number(select.value)),
  };
}

function rankInput(poll, saved) {
  const ranking = [...(saved ?? [])];
  const element = h('div');

  const button = (text, label, onclick, disabled = false) => h('button', {
    type: 'button', className: 'secondary', onclick, disabled: disabled || poll.closed, 'aria-label': label,
  }, text);

  const move = (from, to) => {
    ranking.splice(to, 0, ...ranking.splice(from, 1));
    render();
  };

  function render() {
    const unranked = poll.candidates.map((_, i) => i).filter((i) => !ranking.includes(i));
    element.replaceChildren(...[
      h('h3', {}, 'Your ranking'),
      ranking.length === 0
        ? h('p', { className: 'muted' }, 'Add candidates below, best first.')
        : h('ol', {}, ranking.map((candidate, position) => {
          const name = poll.candidates[candidate];
          return h('li', {}, h('div', { className: 'row' },
            h('span', { className: 'grow' }, name),
            button('↑', `Move ${name} up`, () => move(position, position - 1), position === 0),
            button('↓', `Move ${name} down`, () => move(position, position + 1), position === ranking.length - 1),
            button('✕', `Remove ${name}`, () => { ranking.splice(position, 1); render(); })));
        })),
      unranked.length > 0 && h('h3', {}, 'Not ranked'),
      ...unranked.map((candidate) => {
        const name = poll.candidates[candidate];
        return h('div', { className: 'row' },
          h('span', { className: 'grow' }, name),
          button('Add', `Add ${name}`, () => { ranking.push(candidate); render(); }));
      }),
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
  const message = h('p', { role: 'status' }, notice);
  const submit = h('button', {}, ballot ? 'Update vote' : 'Submit vote');

  const form = h('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      const vote = input.read();
      if (vote.length === 0) {
        message.className = 'error';
        message.textContent = 'Choose at least one candidate.';
        return;
      }
      submit.disabled = true;
      try {
        await request(`${pollUrl}/ballot`, { method: 'PUT', body: { voterName: getVoterName(), vote } });
        await showBallot('Vote saved. You can change it until the vote is closed.');
      } catch (error) {
        if (error.status === 409) return showBallot().catch(fail);
        message.className = 'error';
        message.textContent = error.message;
        submit.disabled = false;
      }
    },
  }, input.element, !poll.closed && submit, message);

  let state = ballot ? 'You have voted.' : 'You have not voted yet.';
  if (poll.closed) state = ballot ? 'This vote is closed. Your ballot is shown below.' : 'This vote is closed. You did not vote.';

  show(
    h('h1', {}, poll.title),
    h('p', { className: 'muted' }, SYSTEMS[poll.system].help),
    h('p', {}, 'Voting as ', h('strong', {}, getVoterName()), ' ',
      !poll.closed && h('button', {
        className: 'link',
        onclick: async () => {
          await askName();
          await showBallot(ballot ? 'Press "Update vote" to apply your new name.' : '').catch(fail);
        },
      }, 'change name')),
    h('p', {}, state),
    form,
  );
}

function fail(error) {
  show(h('h1', {}, 'Cannot vote'), h('p', { className: 'error' }, error.message));
}

async function start() {
  if (!pollId || !token) throw new Error('You need an invite link to vote.');
  await request(pollUrl);
  if (!getVoterName()) await askName();
  await showBallot();
}

window.addEventListener('hashchange', () => location.reload());
start().catch(fail);
