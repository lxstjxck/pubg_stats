# PUBG Stats for OBS

Create a hosted PUBG stats widget in a browser, then paste its HTTPS URL into an OBS Browser source. The server holds one PUBG API key; viewers do not need Node.js, a local server, or their own key. The existing Tauri desktop version remains in `app/` and `src-tauri/` as a legacy option.

## Architecture

- `server.js`, `server/`: Express app, input validation, SQLite widget storage, PUBG API client, shared cache, request limits.
- `site/`: widget editor and OBS overlay, served with the API on one origin.
- `public/`, `app/`, `src-tauri/`: legacy local overlay and Tauri app.
- `test/`: mocked PUBG API tests; no live PUBG requests.

Each widget has a random public ID and a separate 256-bit edit secret. The server stores only its SHA-256 hash in SQLite. The OBS URL contains only the public ID. The private edit link carries the secret in a URL fragment, which the browser does not send in HTTP requests; the editor sends it in an `Authorization` header when saving. Keep this link private. Losing it means the widget cannot be edited through the UI.

## Run locally

Requires Node.js 22.13 or newer for the built-in SQLite module. Copy `.env.example` to `.env`, set `PUBG_API_KEY`, and for local development set `NODE_ENV=development` and `PUBLIC_BASE_URL=http://127.0.0.1:3000`. Then:

```bash
npm ci
npm test
npm start
```

Open `http://127.0.0.1:3000/`. Select Steam, Kakao, PSN or Xbox; Normal or Ranked; FPP or TPP; Solo, Duo or Squad where supported. Normal offers current season and lifetime. Ranked offers the current season only and Duo or Squad. Save and copy the OBS URL. Set the OBS Browser source to at least 365 × 210 pixels; its background is transparent. Editing the form does not reload the preview until you save.

The server listens on `HOST=127.0.0.1` by default. Production requires a HTTPS `PUBLIC_BASE_URL`; place Nginx in front of the loopback listener. The SQLite file is under `data/` by default and must be backed up. The API key, database, and `.env` are ignored by Git. Do not place the key in the editor, overlay URL, or a public file.

## API and behavior

- `POST /api/widgets`: create with `platform`, `player`, `statType`, `gameMode`, `period`. Returns public ID, OBS URL, and the edit secret once.
- `GET /api/widgets/:id`: public, view-only settings.
- `PUT /api/widgets/:id`: requires `Authorization: Bearer <edit secret>`.
- `GET /api/widgets/:id/stats`: public, selected stats only. No upstream response or API key is exposed.

PUBG game mode keys are `solo`, `solo-fpp`, `duo`, `duo-fpp`, `squad`, `squad-fpp`. Player IDs are cached for 24 hours; the seasons list for 30 days as recommended by PUBG; Normal and Ranked payloads are shared across widgets for five minutes by platform, player ID, season and stat type. Simultaneous identical requests share one upstream call. The service uses a conservative ten-request-per-minute budget, reads `X-RateLimit-*` headers, handles 429 and timeouts, and displays marked last known good data during temporary upstream failures. A missing player, season, selected mode or stat remains unavailable rather than silently switching modes. Cached data is in memory and clears when the process restarts.

Ranked shows tier, RP, KDA, matches and wins. Normal shows matches, wins, kills and top tens. The API also provides damage dealt and a win rate computed from wins/matches. No estimated K/D is presented. No rank artwork is bundled because usage rights have not been verified; the overlay uses a text fallback.

## Legacy Tauri

The local server is disabled by default. To run the legacy overlay, set `PUBG_LEGACY_LOCAL_SERVER=1` before starting the desktop app. It listens on loopback only, rejects unexpected Host and Origin headers, limits platforms and nicknames, and no longer returns raw PUBG payloads or upstream error details. On Windows the saved API key is protected with Windows DPAPI under the current user account; an existing plaintext key is migrated on launch. The legacy app is Windows-focused and its protected key cannot be moved to another Windows account without re-entering it. The hosted version is the primary path for new users.

The old Node `start.bat` also remains for local OBS URLs. It enables `/overlay.html` and `/api/ranked` only in development on loopback. Hosted production does not expose those routes.

## Deploying

See [docs/vps.md](docs/vps.md) for an isolated Nginx + systemd + HTTPS example for the *planned* `stats.lxst.online` subdomain. Nothing in this repository changes a VPS, DNS, Nginx, certificates or other LXST services.

PUBG API references: [request format and game modes](https://documentation.pubg.com/en/making-requests.html), [season and lifetime endpoints](https://documentation.pubg.com/en/getting-started.html), [rate limits](https://documentation.pubg.com/en/rate-limits.html).
