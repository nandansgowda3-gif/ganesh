# PESCE Assistant — server version

This is the real, shared-backend version of the PESCE Assistant. Unlike the
single-file demo, **everyone who opens this sees the same data** — if the
admin adds a knowledge base entry, a poster, or a new location, every visitor
(on any device, any browser) sees it too, immediately. Data is saved to a
file on the server's disk, so nothing is lost when the server restarts.

It has **zero npm dependencies** — just Node's own built-in `http`, `fs`,
and `crypto` modules. That means `npm install` always works instantly,
with nothing that can fail to install, go out of date, or carry
vulnerabilities.

## Running it locally

```bash
npm start
```

That's it — no `npm install` needed first (there's nothing to install).
Then open http://localhost:3000 in a browser.

Default admin login: username `admin`, password `admin123`.
**Change this before putting it anywhere public** — see below.

## Deploying it for real

### Render (recommended — easiest fit)

Render runs plain Node.js services well and gives you a persistent disk,
which this app needs (it writes to `data/store.json`).

1. Push this folder to a GitHub repo
2. On [render.com](https://render.com), create a new **Web Service** from
   that repo
3. Build command: (leave blank — nothing to build)
4. Start command: `npm start`
5. Add a **persistent disk** mounted at `/opt/render/project/src/data`
   (Render calls this a "Disk" in the service settings) — without this,
   your data resets every time Render redeploys the service
6. Add environment variables (see below) to set a real admin password

Render's free tier works for this, though free services sleep after
inactivity and take a few seconds to wake back up.

### Railway / Fly.io

Similar story to Render: both run Node.js directly and support persistent
volumes. Point the start command at `npm start` and mount a volume at the
`data/` folder.

### Hostinger

⚠️ **Worth knowing before you commit to this:** Hostinger's standard shared
hosting plans are built for PHP/MySQL sites, not Node.js — you generally
can't run a Node server there. You'd need either:
- A Hostinger **VPS** plan (full control, you install Node yourself), or
- A different host for this piece (Render, Railway, etc.) while keeping
  Hostinger for anything else you're hosting

If you do have a VPS or any plain Linux server with Node.js installed, this
app runs the same way everywhere: `npm start`, behind a reverse proxy
(nginx) if you want a real domain and HTTPS.

## Environment variables

Set these on whatever host you use (don't commit real values to a repo):

| Variable | Default | What it does |
|---|---|---|
| `ADMIN_USERNAME` | `admin` | Admin login username |
| `ADMIN_PASSWORD` | `admin123` | Admin login password — **change this** |
| `PORT` | `3000` | Port the server listens on (most hosts set this for you automatically) |

Example (Linux/Mac):
```bash
ADMIN_USERNAME=myusername ADMIN_PASSWORD=my-real-password npm start
```

## How the data works

- `data/store.json` is the single shared file holding everything: knowledge
  base entries, posters, locations, accounts, and pending account requests.
  It's created automatically from the seed files the first time the server
  runs.
- `data/seed-entries.json` and `data/seed-locations.json` are the starting
  content (117 knowledge base entries covering PESCE Mandya's departments,
  faculty, and general info). These are only used once, to create the
  initial `store.json` — after that, all changes happen through the app
  itself via the Admin panel.
- **Back up `data/store.json` periodically** if this matters to you — it's
  the only copy of everything the admin has added.

## Security notes (read this before going public)

This was built as a college project demo, not a hardened production system.
Some things worth knowing:
- Passwords are stored in plain text in `store.json`, not hashed. Anyone
  with file access to the server can read them.
- Admin sessions are simple in-memory tokens (12-hour expiry), not
  anything more sophisticated.
- There's no rate-limiting on login attempts.

For a real public deployment with real student data, consider having
someone review this before relying on it for anything sensitive. At
minimum: change the default admin password, and don't reuse passwords
students might use elsewhere.

## Project structure

```
server.js              — the whole backend (one file, no dependencies)
package.json
data/
  seed-entries.json     — starting knowledge base content
  seed-locations.json   — starting location (PESCE Mandya campus)
  store.json             — created automatically; the live shared data
public/
  index.html             — the frontend (same app you've seen, now
                            talking to the API instead of local storage)
```
