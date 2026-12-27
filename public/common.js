export const SYSTEMS = {
  plurality: { label: 'Plurality', help: 'Pick one candidate. The most votes wins.', unit: 'Votes' },
  approval: { label: 'Approval', help: 'Pick every candidate you approve of. The most approvals wins.', unit: 'Approvals' },
  score: { label: 'Score (0-5)', help: 'Score each candidate from 0 to 5. The highest total wins.', unit: 'Points' },
  irv: {
    label: 'Instant-runoff (ranked choice)',
    help: 'Rank candidates. The last-placed is eliminated and those ballots move to their next choice until someone has a majority.',
    unit: 'Votes',
  },
  borda: {
    label: 'Borda count (ranked)',
    help: 'Rank candidates. With N candidates, 1st gets N-1 points, 2nd N-2, and so on. Unranked get 0.',
    unit: 'Points',
  },
};

export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (key in element) element[key] = value;
    else element.setAttribute(key, value);
  }
  element.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return element;
}

export const show = (...nodes) => document.getElementById('app').replaceChildren(...nodes.flat().filter(Boolean));

export async function api(path, { method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? headers : { ...headers, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.error ?? `Request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return data;
}

// Identifies this browser's ballot so it can be changed later, even if the name changes.
export function getVoterId() {
  let id = localStorage.getItem('voterId');
  if (!id) {
    // crypto.randomUUID is unavailable over plain HTTP, getRandomValues is not.
    id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem('voterId', id);
  }
  return id;
}

export const getVoterName = () => localStorage.getItem('voterName');
export const setVoterName = (name) => localStorage.setItem('voterName', name);
