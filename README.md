# Ranked Voting

A small self-hosted voting app.

## Run with Docker

Create a `.env` file next to the Compose file:

```
ADMIN_PASSWORD=choose-a-long-password
```

Then run the published image with [docker-compose.sample.yml](docker-compose.sample.yml):

```
docker compose -f docker-compose.sample.yml up -d
```

Or build from source:

```
docker compose up --build -d
```

Open http://localhost:3000. Votes are stored in the `voting-data` volume.

The [workflow](.github/workflows/docker.yml) tests every push and pull request to `main`. Pushes to `main` publish `ghcr.io/navima/ranked-voting:latest`, and `v*` tags publish versioned images.

Serve the app from the root of a domain or subdomain; a subpath such as `/vote` is not supported.

## Run without Docker

Requires Node.js 24 or newer.

```powershell
npm ci
$env:ADMIN_PASSWORD = "choose-a-long-password"
npm start
```

Tests: `npm test`

## Usage

1. Log in with the admin password.
2. Create a vote: title, voting system and candidates (one per line).
3. Click **Create invite link** and share it. Use **Vote** to cast your own ballot.
4. Watch the results (refreshed every 5 seconds), then **Close vote** to stop voters from submitting or changing ballots.
5. **Remove** a ballot next to a voter's name to delete it, for example a duplicate. This also works after the vote is closed and cannot be undone. While the vote is open, the voter can submit again.

Voting systems: plurality, approval, score (0-5), instant-runoff and Borda count.

## Configuration

| Variable         | Default | Description                               |
|------------------|---------|-------------------------------------------|
| `ADMIN_PASSWORD` | none    | Required. Password for managing votes.    |
| `PORT`           | `3000`  | HTTP port.                                |
| `DATA_DIR`       | `data`  | Database directory (`/data` in Docker).   |
| `MAX_DB_SIZE_MB` | `100`   | Maximum database size in MiB.             |

## Access rules and limits

- Creating, inspecting and closing votes, and removing ballots, requires the admin password. Admin sessions last 12 hours and end when the server restarts.
- Voting requires the vote's invite token, including for the admin. Only the admin can see results.
- Voters are not authenticated. Each browser gets a random ID in local storage, which lets it change its own ballot. Someone who clears storage or switches devices can vote again, so share links only with people you trust and check the voter names.
- When the database reaches `MAX_DB_SIZE_MB`, writes that need more space fail with "Storage is full". Removing ballots frees space for reuse; otherwise raise the limit and restart. The limit covers `votes.db`, not the temporary `-wal` and `-shm` files next to it.
- There is no login rate limiting. If you expose the app to the internet, use a strong password and put it behind an HTTPS reverse proxy that sets `X-Forwarded-Proto`.
