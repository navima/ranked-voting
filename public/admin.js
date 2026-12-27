import { SYSTEMS, api, h, show } from './common.js';

const REFRESH_MS = 5000;
let refreshTimer;
let renderId = 0;

const errorLine = () => h('p', { className: 'error', role: 'alert' });

function fail(error) {
  if (error.status === 401) return showLogin();
  return show(h('p', { className: 'error' }, error.message), h('a', { href: '#' }, 'Back to all votes'));
}

function showLogin() {
  clearInterval(refreshTimer);
  renderId += 1;
  const password = h('input', { type: 'password', required: true, autocomplete: 'current-password' });
  const message = errorLine();
  show(
    h('h1', {}, 'Ranked Voting'),
    h('form', {
      onsubmit: async (event) => {
        event.preventDefault();
        try {
          await api('/api/admin/login', { method: 'POST', body: { password: password.value } });
          await route();
        } catch (error) {
          message.textContent = error.message;
        }
      },
    },
    h('label', {}, 'Admin password', password),
    h('button', {}, 'Log in'),
    message),
  );
  password.focus();
}

async function showDashboard() {
  const current = renderId;
  const polls = await api('/api/admin/polls');
  if (current !== renderId) return;

  const title = h('input', { required: true, maxLength: 200 });
  const help = h('p', { className: 'muted' }, SYSTEMS.irv.help);
  const system = h('select', { onchange: () => { help.textContent = SYSTEMS[system.value].help; } },
    Object.entries(SYSTEMS).map(([value, { label }]) => h('option', { value }, label)));
  system.value = 'irv';
  help.textContent = SYSTEMS.irv.help;
  const candidates = h('textarea', { required: true, rows: 6 });
  const message = errorLine();

  const form = h('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      try {
        const { id } = await api('/api/admin/polls', {
          method: 'POST',
          body: {
            title: title.value,
            system: system.value,
            candidates: candidates.value.split('\n').map((c) => c.trim()).filter(Boolean),
          },
        });
        location.hash = `poll/${id}`;
      } catch (error) {
        if (error.status === 401) showLogin();
        else message.textContent = error.message;
      }
    },
  },
  h('label', {}, 'Title', title),
  h('label', {}, 'Voting system', system),
  help,
  h('label', {}, 'Candidates (one per line)', candidates),
  h('button', {}, 'Create vote'),
  message);

  show(
    h('header', {},
      h('h1', {}, 'Ranked Voting'),
      h('button', {
        className: 'secondary',
        onclick: async () => {
          await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
          showLogin();
        },
      }, 'Log out')),
    h('h2', {}, 'New vote'),
    form,
    h('h2', {}, 'Your votes'),
    polls.length === 0
      ? h('p', { className: 'muted' }, 'Nothing here yet.')
      : h('ul', {}, polls.map((poll) => h('li', {},
        h('a', { href: `#poll/${poll.id}` }, poll.title),
        h('span', { className: 'muted' },
          ` ${SYSTEMS[poll.system].label} · ${poll.ballotCount} ballot(s) · ${poll.closed ? 'closed' : 'open'}`)))),
  );
}

function scoreTable(poll) {
  const { scores, winners } = poll.results;
  const max = Math.max(1, ...scores);
  const order = poll.candidates.map((_, i) => i).sort((a, b) => scores[b] - scores[a]);
  return h('table', {},
    h('thead', {}, h('tr', {}, h('th', {}, 'Candidate'), h('th', {}, SYSTEMS[poll.system].unit), h('th', {}))),
    h('tbody', {}, order.map((i) => h('tr', { className: winners.includes(i) ? 'winner' : '' },
      h('td', {}, poll.candidates[i]),
      h('td', {}, String(scores[i])),
      h('td', {}, h('progress', { max, value: scores[i] }))))));
}

function roundsTable(poll) {
  const { rounds, winners } = poll.results;
  if (rounds.length === 0) return null;
  return h('div', { className: 'scroll' },
    h('table', {},
      h('thead', {}, h('tr', {},
        h('th', {}, 'Candidate'),
        rounds.map((_, r) => h('th', {}, `Round ${r + 1}`)))),
      h('tbody', {},
        poll.candidates.map((name, i) => h('tr', { className: winners.includes(i) ? 'winner' : '' },
          h('td', {}, name),
          rounds.map((round) => h('td', { className: round.eliminated.includes(i) ? 'eliminated' : '' },
            round.counts[i] === null ? '–' : String(round.counts[i]))))),
        h('tr', { className: 'muted' },
          h('td', {}, 'Exhausted'),
          rounds.map((round) => h('td', {}, String(round.exhausted)))))),
    h('p', { className: 'muted' }, 'Struck-through counts were eliminated in that round.'),
    rounds.some((round) => round.tieBreak)
      && h('p', { className: 'muted' }, 'A tie for last place could not be settled by earlier rounds, so the candidate listed last was eliminated.'));
}

function results(poll) {
  const { totalBallots, winners } = poll.results;
  const names = winners.map((i) => poll.candidates[i]).join(', ');
  let verdict = 'No ballots yet.';
  if (winners.length > 0) {
    if (winners.length > 1) verdict = `Tie: ${names}`;
    else verdict = `${poll.closed ? 'Winner' : 'Leading'}: ${names}`;
  }
  return [
    h('p', { className: 'verdict' }, verdict),
    poll.system === 'irv' ? roundsTable(poll) : scoreTable(poll),
    h('p', {}, `${totalBallots} ballot(s)`),
  ];
}

function ballotList(poll, onRemove) {
  return h('ul', {}, poll.ballots.map(({ id, voterName, updatedAt }) => h('li', {},
    h('div', { className: 'row' },
      h('span', { className: 'grow' }, voterName, ' ',
        h('span', { className: 'muted' }, new Date(updatedAt).toLocaleString())),
      h('button', {
        className: 'danger',
        'aria-label': `Remove ballot from ${voterName}`,
        onclick: () => onRemove(id, voterName),
      }, 'Remove')))));
}

async function showPoll(id) {
  const current = renderId;
  const url = `/api/admin/polls/${encodeURIComponent(id)}`;
  let poll = await api(url);
  if (current !== renderId) return;

  const status = h('p', { className: 'muted' });
  const resultsBox = h('section');
  const inviteBox = h('div');
  const closeButton = h('button', { className: 'danger' }, 'Close vote');
  const message = errorLine();

  const voteLink = (token) => `${location.origin}/vote.html#${new URLSearchParams({ poll: id, token })}`;

  async function ensureInvite() {
    const { inviteToken } = await api(`${url}/invite`, { method: 'POST' });
    poll.inviteToken = inviteToken;
    renderInvite();
    return voteLink(inviteToken);
  }

  const guard = (action) => async () => {
    message.textContent = '';
    try {
      await action();
    } catch (error) {
      if (error.status === 401) showLogin();
      else message.textContent = error.message;
    }
  };

  function renderInvite() {
    if (!poll.inviteToken) {
      inviteBox.replaceChildren(h('button', { onclick: guard(ensureInvite) }, 'Create invite link'));
      return;
    }
    const input = h('input', { readOnly: true, value: voteLink(poll.inviteToken), 'aria-label': 'Invite link' });
    const copy = h('button', {
      onclick: async () => {
        input.select();
        // The Clipboard API needs HTTPS or localhost.
        if (navigator.clipboard) await navigator.clipboard.writeText(input.value);
        else document.execCommand('copy');
        copy.textContent = 'Copied';
      },
    }, 'Copy');
    inviteBox.replaceChildren(
      h('div', { className: 'row' }, input, copy),
      h('p', { className: 'muted' }, 'Anyone with this link can vote.'));
  }

  function renderState() {
    status.textContent = `${SYSTEMS[poll.system].label} · ${poll.closed ? 'closed' : 'open'}`;
    closeButton.hidden = poll.closed;
    resultsBox.replaceChildren(...[...results(poll), ballotList(poll, removeBallot)].filter(Boolean));
  }

  function removeBallot(ballotId, voterName) {
    return guard(async () => {
      if (!confirm(`Remove the ballot from ${voterName}? This cannot be undone.`)) return;
      await api(`${url}/ballots/${ballotId}`, { method: 'DELETE' });
      await refresh();
    })();
  }

  async function refresh() {
    const latest = await api(url);
    // Re-rendering unchanged data would needlessly drop focus from the Remove buttons.
    if (current !== renderId || JSON.stringify(latest) === JSON.stringify(poll)) return;
    const inviteChanged = latest.inviteToken !== poll.inviteToken;
    poll = latest;
    if (inviteChanged) renderInvite();
    renderState();
  }

  closeButton.addEventListener('click', guard(async () => {
    if (!confirm('Close this vote? Nobody will be able to vote or change their vote afterwards.')) return;
    await api(`${url}/close`, { method: 'POST' });
    await refresh();
  }));

  renderInvite();
  renderState();
  show(
    h('a', { href: '#' }, '← All votes'),
    h('h1', {}, poll.title),
    status,
    h('h2', {}, 'Invite'),
    inviteBox,
    h('div', { className: 'row' },
      h('button', { onclick: guard(async () => { location.href = await ensureInvite(); }) },
        poll.closed ? 'View my ballot' : 'Vote'),
      closeButton),
    message,
    h('h2', {}, 'Results'),
    resultsBox,
  );

  refreshTimer = setInterval(guard(refresh), REFRESH_MS);
}

async function route() {
  clearInterval(refreshTimer);
  renderId += 1;
  const match = /^#poll\/(.+)$/.exec(location.hash);
  try {
    await (match ? showPoll(match[1]) : showDashboard());
  } catch (error) {
    fail(error);
  }
}

window.addEventListener('hashchange', route);
route();
