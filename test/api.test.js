import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { openStore } from '../src/db.js';

const PASSWORD = 'test-password';
const VOTER = 'a'.repeat(32);
let server;
let store;
let base;
let cookie;

async function call(path, { method = 'GET', body, token, voterId = VOTER, session } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(session && { Cookie: session }),
      'X-Voter-Id': voterId,
    },
    body: body && JSON.stringify(body),
  });
  const data = response.status === 204 ? null : await response.json();
  return { status: response.status, data, headers: response.headers };
}

async function newPoll() {
  const { data } = await call('/api/admin/polls', {
    method: 'POST', session: cookie, body: { title: 'Lunch', system: 'irv', candidates: ['Pizza', 'Sushi'] },
  });
  const invite = await call(`/api/admin/polls/${data.id}/invite`, { method: 'POST', session: cookie });
  return { id: data.id, token: invite.data.inviteToken };
}

before(async () => {
  store = openStore(':memory:');
  server = createApp({ adminPassword: PASSWORD, store }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const login = await call('/api/admin/login', { method: 'POST', body: { password: PASSWORD } });
  cookie = login.headers.get('set-cookie').split(';')[0];
});

after(() => {
  server.close();
  store.close();
});

describe('admin access', () => {
  it('rejects a wrong password', async () => {
    const { status } = await call('/api/admin/login', { method: 'POST', body: { password: 'nope' } });
    assert.equal(status, 401);
  });

  it('requires a session to create or inspect votes', async () => {
    const body = { title: 'x', system: 'irv', candidates: ['a', 'b'] };
    assert.equal((await call('/api/admin/polls', { method: 'POST', body })).status, 401);
    const { id } = await newPoll();
    assert.equal((await call(`/api/admin/polls/${id}`)).status, 401);
    assert.equal((await call(`/api/admin/polls/${id}/close`, { method: 'POST' })).status, 401);
  });

  it('lets only the admin remove a ballot, without affecting other ballots', async () => {
    const { id, token } = await newPoll();
    const url = `/api/polls/${id}/ballot`;
    const otherVoter = 'b'.repeat(32);
    await call(url, { method: 'PUT', token, body: { voterName: 'Ann', vote: [0] } });
    await call(url, { method: 'PUT', token, voterId: otherVoter, body: { voterName: 'Bob', vote: [1] } });
    const { data } = await call(`/api/admin/polls/${id}`, { session: cookie });
    assert.ok(!JSON.stringify(data).includes(VOTER));
    const remove = `/api/admin/polls/${id}/ballots/${data.ballots[0].id}`;

    assert.equal((await call(remove, { method: 'DELETE', token })).status, 401);
    assert.equal((await call(remove, { method: 'DELETE', session: cookie })).status, 204);
    assert.equal((await call(remove, { method: 'DELETE', session: cookie })).status, 404);

    const after = await call(`/api/admin/polls/${id}`, { session: cookie });
    assert.deepEqual(after.data.ballots.map((b) => b.voterName), ['Bob']);
    assert.deepEqual(after.data.results.winners, [1]);
    assert.equal((await call(url, { token })).data.ballot, null);
  });

  it('keeps the same invite token once created', async () => {
    const { id, token } = await newPoll();
    const again = await call(`/api/admin/polls/${id}/invite`, { method: 'POST', session: cookie });
    assert.equal(again.data.inviteToken, token);
  });
});

describe('voting', () => {
  const ballot = { voterName: 'Ann', vote: [0, 1] };

  it('requires the invite token of that vote, even for the admin', async () => {
    const poll = await newPoll();
    const other = await newPoll();
    const url = `/api/polls/${poll.id}/ballot`;
    for (const options of [{}, { session: cookie }, { token: 'wrong' }, { token: other.token }]) {
      const { status } = await call(url, { method: 'PUT', body: ballot, ...options });
      assert.equal(status, 401);
    }
  });

  it('lets a voter change their ballot until the vote is closed', async () => {
    const { id, token } = await newPoll();
    const url = `/api/polls/${id}/ballot`;
    assert.equal((await call(url, { method: 'PUT', token, body: ballot })).status, 204);
    assert.equal((await call(url, { method: 'PUT', token, body: { voterName: 'Ann', vote: [1] } })).status, 204);
    assert.deepEqual((await call(url, { token })).data.ballot.vote, [1]);

    const open = await call(`/api/admin/polls/${id}`, { session: cookie });
    assert.equal(open.data.results.totalBallots, 1);
    assert.deepEqual(open.data.results.winners, [1]);

    await call(`/api/admin/polls/${id}/close`, { method: 'POST', session: cookie });
    assert.equal((await call(url, { method: 'PUT', token, body: ballot })).status, 409);
    assert.deepEqual((await call(url, { token })).data.ballot.vote, [1]);
  });

  it('rejects ballots without a name or with unknown candidates', async () => {
    const { id, token } = await newPoll();
    const url = `/api/polls/${id}/ballot`;
    assert.equal((await call(url, { method: 'PUT', token, body: { vote: [0] } })).status, 400);
    assert.equal((await call(url, { method: 'PUT', token, body: { voterName: 'Ann', vote: [2] } })).status, 400);
  });
});

describe('database size limit', () => {
  it('rejects writes once the database is full', async () => {
    const small = openStore(':memory:', { maxSizeMb: 1 });
    const app = createApp({ adminPassword: PASSWORD, store: small }).listen(0);
    await new Promise((resolve) => app.once('listening', resolve));
    const mainBase = base;
    base = `http://127.0.0.1:${app.address().port}`;
    try {
      const login = await call('/api/admin/login', { method: 'POST', body: { password: PASSWORD } });
      const session = login.headers.get('set-cookie').split(';')[0];
      const candidates = Array.from({ length: 30 }, (_, i) => `${i}`.padEnd(100, 'x'));
      const body = { title: 'Big', system: 'irv', candidates };
      let response;
      for (let i = 0; i < 1000; i += 1) {
        response = await call('/api/admin/polls', { method: 'POST', session, body });
        if (response.status !== 201) break;
      }
      assert.equal(response.status, 507);
      assert.match(response.data.error, /full/);
      assert.equal((await call('/api/admin/polls', { session })).status, 200);
    } finally {
      base = mainBase;
      app.close();
      small.close();
    }
  });
});
