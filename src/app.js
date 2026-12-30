import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { SYSTEMS, tally } from './tally.js';

const SESSION_COOKIE = 'admin_session';
const SESSION_MS = 12 * 60 * 60 * 1000;
const SQLITE_FULL = 13;
const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));

const randomToken = (bytes) => randomBytes(bytes).toString('base64url');

// The voter id lets its holder change the ballot, so the admin only gets a hash of it.
const ballotId = (voterId) => createHash('sha256').update(voterId).digest('base64url');

function safeEqual(a, b) {
  const digest = (value) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

function readCookie(req, name) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [key, value] = part.trim().split('=');
    if (key === name) return value;
  }
  return undefined;
}

const cleanText = (value, maxLength) => {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text && text.length <= maxLength ? text : null;
};

function parseNewPoll(body) {
  const title = cleanText(body.title, 200);
  if (!title) return { error: 'Title is required (max 200 characters).' };
  if (!Object.hasOwn(SYSTEMS, body.system)) return { error: 'Unknown voting system.' };
  if (!Array.isArray(body.candidates) || body.candidates.length < 2 || body.candidates.length > 30) {
    return { error: 'Provide between 2 and 30 candidates.' };
  }
  const candidates = body.candidates.map((c) => cleanText(c, 100));
  if (candidates.includes(null)) return { error: 'Candidate names must be 1-100 characters.' };
  if (new Set(candidates.map((c) => c.toLowerCase())).size !== candidates.length) {
    return { error: 'Candidate names must be unique.' };
  }
  return { poll: { title, system: body.system, candidates } };
}

const publicPoll = ({ id, title, system, candidates, closed }) => ({ id, title, system, candidates, closed });

export function createApp({ adminPassword, store }) {
  if (!adminPassword) throw new Error('adminPassword is required');

  const sessions = new Map();
  const hasSession = (req) => (sessions.get(readCookie(req, SESSION_COOKIE)) ?? 0) > Date.now();
  const cookieOptions = (req) => ({
    httpOnly: true,
    sameSite: 'strict',
    secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
    path: '/api/admin',
  });

  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    next();
  });
  // Without this, CDNs such as Cloudflare keep serving stale scripts and styles after an update.
  app.use(express.static(PUBLIC_DIR, { cacheControl: false, setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));
  app.use(express.json({ limit: '32kb' }));

  app.post('/api/admin/login', (req, res) => {
    const { password } = req.body ?? {};
    if (typeof password !== 'string' || !safeEqual(password, adminPassword)) {
      return res.status(401).json({ error: 'Wrong password.' });
    }
    for (const [token, expires] of sessions) if (expires <= Date.now()) sessions.delete(token);
    const token = randomToken(32);
    sessions.set(token, Date.now() + SESSION_MS);
    res.cookie(SESSION_COOKIE, token, { ...cookieOptions(req), maxAge: SESSION_MS });
    res.status(204).end();
  });

  const admin = express.Router();
  admin.use((req, res, next) => {
    if (!hasSession(req)) return res.status(401).json({ error: 'Login required.' });
    next();
  });

  admin.post('/logout', (req, res) => {
    sessions.delete(readCookie(req, SESSION_COOKIE));
    res.clearCookie(SESSION_COOKIE, cookieOptions(req));
    res.status(204).end();
  });

  admin.get('/polls', (req, res) => res.json(store.listPolls()));

  admin.post('/polls', (req, res) => {
    const { poll, error } = parseNewPoll(req.body ?? {});
    if (error) return res.status(400).json({ error });
    const id = randomToken(9);
    store.createPoll({ id, ...poll });
    res.status(201).json({ id });
  });

  admin.param('pollId', (req, res, next, pollId) => {
    req.poll = store.getPoll(pollId);
    if (!req.poll) return res.status(404).json({ error: 'Vote not found.' });
    next();
  });

  admin.get('/polls/:pollId', (req, res) => {
    const { poll } = req;
    const ballots = store.listBallots(poll.id);
    res.json({
      ...publicPoll(poll),
      inviteToken: poll.inviteToken,
      ballots: ballots.map((b) => ({ id: ballotId(b.voterId), voterName: b.voterName, updatedAt: b.updatedAt })),
      results: tally(poll.system, ballots.map((b) => b.vote), poll.candidates.length),
    });
  });

  admin.delete('/polls/:pollId/ballots/:ballotId', (req, res) => {
    const ballot = store.listBallots(req.poll.id).find((b) => ballotId(b.voterId) === req.params.ballotId);
    if (!ballot) return res.status(404).json({ error: 'Ballot not found.' });
    store.deleteBallot(req.poll.id, ballot.voterId);
    res.status(204).end();
  });

  admin.post('/polls/:pollId/invite', (req, res) => {
    store.setInviteIfMissing(req.poll.id, randomToken(24));
    res.json({ inviteToken: store.getPoll(req.poll.id).inviteToken });
  });

  admin.post('/polls/:pollId/close', (req, res) => {
    store.closePoll(req.poll.id);
    res.status(204).end();
  });

  app.use('/api/admin', admin);

  // Voting is authorized only by the invite token; an admin session is deliberately not enough.
  function requireInvite(req, res, next) {
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    const poll = store.getPoll(req.params.pollId);
    if (!token || !poll?.inviteToken || !safeEqual(token, poll.inviteToken)) {
      return res.status(401).json({ error: 'A valid invite link is required to vote.' });
    }
    req.poll = poll;
    next();
  }

  function requireVoterId(req, res, next) {
    req.voterId = req.headers['x-voter-id'];
    if (!/^[a-f0-9]{32}$/.test(req.voterId ?? '')) return res.status(400).json({ error: 'Invalid voter id.' });
    next();
  }

  app.get('/api/polls/:pollId', requireInvite, (req, res) => res.json(publicPoll(req.poll)));

  app.get('/api/polls/:pollId/ballot', requireInvite, requireVoterId, (req, res) => {
    res.json({ ballot: store.getBallot(req.poll.id, req.voterId) ?? null });
  });

  app.put('/api/polls/:pollId/ballot', requireInvite, requireVoterId, (req, res) => {
    const { poll } = req;
    if (poll.closed) return res.status(409).json({ error: 'This vote is closed.' });
    const voterName = cleanText(req.body?.voterName, 60);
    if (!voterName) return res.status(400).json({ error: 'Your name is required (max 60 characters).' });
    const { vote } = req.body;
    if (!SYSTEMS[poll.system].isValid(vote, poll.candidates.length)) {
      return res.status(400).json({ error: 'Invalid ballot.' });
    }
    store.saveBallot(poll.id, req.voterId, voterName, vote);
    res.status(204).end();
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use((err, req, res, next) => {
    // Also raised when the disk itself is full.
    if (err.errcode === SQLITE_FULL) {
      console.error(err);
      return res.status(507).json({ error: 'Storage is full. Nothing was saved.' });
    }
    const status = err.status ?? 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Internal server error.' : 'Bad request.' });
  });

  return app;
}
