import { DatabaseSync } from 'node:sqlite';

export const DEFAULT_MAX_SIZE_MB = 100;

export function openStore(path, { maxSizeMb = DEFAULT_MAX_SIZE_MB } = {}) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS polls (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      system TEXT NOT NULL,
      candidates TEXT NOT NULL,
      invite_token TEXT,
      closed INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ballots (
      poll_id TEXT NOT NULL REFERENCES polls(id),
      voter_id TEXT NOT NULL,
      voter_name TEXT NOT NULL,
      vote TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (poll_id, voter_id)
    );
  `);
  // Writes that would grow the database past this fail with SQLITE_FULL. A database that is
  // already larger stays usable but cannot grow.
  const { page_size: pageSize } = db.prepare('PRAGMA page_size').get();
  db.exec(`PRAGMA max_page_count = ${Math.max(1, Math.floor((maxSizeMb * 1024 * 1024) / pageSize))}`);

  const statements = {
    insertPoll: db.prepare('INSERT INTO polls (id, title, system, candidates, created_at) VALUES (?, ?, ?, ?, ?)'),
    getPoll: db.prepare('SELECT * FROM polls WHERE id = ?'),
    listPolls: db.prepare(`
      SELECT id, title, system, closed,
        (SELECT COUNT(*) FROM ballots WHERE poll_id = polls.id) AS ballotCount
      FROM polls ORDER BY created_at DESC, rowid DESC`),
    setInvite: db.prepare('UPDATE polls SET invite_token = ? WHERE id = ? AND invite_token IS NULL'),
    closePoll: db.prepare('UPDATE polls SET closed = 1 WHERE id = ?'),
    getBallot: db.prepare('SELECT voter_name, vote FROM ballots WHERE poll_id = ? AND voter_id = ?'),
    listBallots: db.prepare(`
      SELECT voter_id, voter_name, vote, updated_at FROM ballots
      WHERE poll_id = ? ORDER BY voter_name COLLATE NOCASE, updated_at`),
    deleteBallot: db.prepare('DELETE FROM ballots WHERE poll_id = ? AND voter_id = ?'),
    saveBallot: db.prepare(`
      INSERT INTO ballots (poll_id, voter_id, voter_name, vote, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (poll_id, voter_id) DO UPDATE SET
        voter_name = excluded.voter_name, vote = excluded.vote, updated_at = excluded.updated_at`),
  };

  const toPoll = (row) => row && {
    id: row.id,
    title: row.title,
    system: row.system,
    candidates: JSON.parse(row.candidates),
    inviteToken: row.invite_token,
    closed: Boolean(row.closed),
  };
  const toBallot = (row) => row && { voterName: row.voter_name, vote: JSON.parse(row.vote) };

  return {
    createPoll({ id, title, system, candidates }) {
      statements.insertPoll.run(id, title, system, JSON.stringify(candidates), Date.now());
    },
    getPoll: (id) => toPoll(statements.getPoll.get(id)),
    listPolls: () => statements.listPolls.all().map((row) => ({ ...row, closed: Boolean(row.closed) })),
    setInviteIfMissing: (id, token) => statements.setInvite.run(token, id),
    closePoll: (id) => statements.closePoll.run(id),
    getBallot: (pollId, voterId) => toBallot(statements.getBallot.get(pollId, voterId)),
    listBallots: (pollId) => statements.listBallots.all(pollId)
      .map((row) => ({ voterId: row.voter_id, updatedAt: row.updated_at, ...toBallot(row) })),
    deleteBallot: (pollId, voterId) => statements.deleteBallot.run(pollId, voterId),
    saveBallot(pollId, voterId, voterName, vote) {
      statements.saveBallot.run(pollId, voterId, voterName, JSON.stringify(vote), Date.now());
    },
    close: () => db.close(),
  };
}
