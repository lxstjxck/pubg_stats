import express from "express";
import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createStore } from "./server/store.js";
import { createPubgService, PubgError } from "./server/pubg.js";
import { validateSettings, validId } from "./server/validation.js";
import { createLimiter } from "./server/limit.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const publicBaseUrl = process.env.PUBLIC_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`;
const base = new URL(publicBaseUrl);
if (!/^https?:$/.test(base.protocol) || base.pathname !== "/" || base.search || base.hash || base.username || base.password) throw Error("PUBLIC_BASE_URL must be an origin");
if (process.env.NODE_ENV === "production" && base.protocol !== "https:") throw Error("Production PUBLIC_BASE_URL must use HTTPS");

export function createApp({ store = createStore(), pubg = createPubgService(), now = Date.now } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", "loopback");
  const limit = createLimiter(now);
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "SAMEORIGIN",
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self' obs:; base-uri 'none'; form-action 'self'",
    });
    next();
  });
  app.use(express.json({ limit: "8kb", strict: true }));
  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/", (_req, res) => res.sendFile(path.join(root, "site", "index.html")));
  app.use("/assets", express.static(path.join(root, "site"), { index: false, maxAge: "1h" }));
  app.get("/widget/:id", (req, res) => validId(req.params.id) ? res.sendFile(path.join(root, "site", "overlay.html")) : res.sendStatus(404));

  // Opt-in, loopback-only compatibility for existing Node OBS URLs.
  if (process.env.ENABLE_LEGACY_NODE_ROUTES === "1" && process.env.NODE_ENV !== "production" && ["127.0.0.1", "localhost", "::1"].includes(process.env.HOST || "127.0.0.1")) {
    const legacyGuard = (req, res, next) => {
      const port = req.socket.localPort;
      const allowed = [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`];
      const origin = req.get("origin");
      if (!allowed.includes((req.get("host") || "").toLowerCase()) || (origin && !allowed.some(host => origin === `http://${host}`))) return res.sendStatus(403);
      next();
    };
    for (const name of ["overlay.html", "overlay.css", "overlay.js"]) {
      app.get(`/${name}`, legacyGuard, (_req, res) => res.sendFile(path.join(root, "public", name)));
    }
    app.get("/api/ranked", legacyGuard, async (req, res) => {
      if (limited(req, res, "read")) return;
      const aliases = { "tpp-duo": "duo", "tpp-squad": "squad", "fpp-duo": "duo-fpp", "fpp-squad": "squad-fpp" };
      const mode = req.query.mode || "fpp-squad";
      const result = validateSettings({ platform: req.query.platform || "steam", player: req.query.player, statType: "ranked", gameMode: aliases[mode], period: "current" });
      if (!result.ok) return res.status(400).json({ code: "invalid_settings", message: result.message });
      try {
        const stats = await pubg.stats(result.settings);
        res.set("Cache-Control", "no-store");
        res.json({ ...stats, mode, rp: stats.rp });
      } catch (err) { fail(res, err); }
    });
  }

  function fail(res, err) {
    if (err instanceof PubgError) return res.status(err.status).json({ code: err.code, message: err.message, retryAfter: err.retryAfter || null });
    console.error("Request failed:", err?.message || "unknown error");
    return res.status(500).json({ code: "internal_error", message: "Server error" });
  }
  function limited(req, res, type) {
    if (!limit(`${type}:${req.ip}`, type === "read" ? 120 : type === "create" ? 10 : 30, 60_000)) return false;
    res.status(429).json({ code: "rate_limited", message: "Too many requests" });
    return true;
  }
  function owner(req, widget) {
    const header = req.get("authorization") || "";
    return /^Bearer [a-f0-9]{64}$/.test(header) && store.authorized(widget, header.slice(7));
  }

  app.post("/api/widgets", (req, res) => {
    if (limited(req, res, "create")) return;
    const result = validateSettings(req.body);
    if (!result.ok) return res.status(400).json({ code: "invalid_settings", message: result.message });
    const created = store.create(result.settings);
    res.set("Cache-Control", "no-store");
    res.status(201).json({ ...created, obsUrl: new URL(`/widget/${created.id}`, base).href });
  });
  app.get("/api/widgets/:id", (req, res) => {
    if (limited(req, res, "read")) return;
    if (!validId(req.params.id)) return res.sendStatus(404);
    const widget = store.get(req.params.id);
    if (!widget) return res.sendStatus(404);
    res.json({ id: widget.id, ...widget.settings });
  });
  app.put("/api/widgets/:id", (req, res) => {
    if (limited(req, res, "write")) return;
    if (!validId(req.params.id)) return res.sendStatus(404);
    const widget = store.get(req.params.id);
    if (!widget) return res.sendStatus(404);
    if (!owner(req, widget)) return res.status(403).json({ code: "forbidden", message: "Edit secret required" });
    const result = validateSettings(req.body);
    if (!result.ok) return res.status(400).json({ code: "invalid_settings", message: result.message });
    store.update(widget.id, result.settings);
    res.set("Cache-Control", "no-store");
    res.json({ id: widget.id, ...result.settings });
  });
  app.get("/api/widgets/:id/stats", async (req, res) => {
    if (limited(req, res, "read")) return;
    if (!validId(req.params.id)) return res.sendStatus(404);
    const widget = store.get(req.params.id);
    if (!widget) return res.sendStatus(404);
    try {
      res.set("Cache-Control", "no-store");
      res.json(await pubg.stats(widget.settings));
    } catch (err) { fail(res, err); }
  });
  app.use((err, _req, res, _next) => {
    if (err?.type === "entity.too.large" || err instanceof SyntaxError) return res.status(400).json({ code: "invalid_json", message: "Invalid or oversized JSON" });
    fail(res, err);
  });
  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.env.PUBG_API_KEY) throw Error("PUBG_API_KEY is required");
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || "127.0.0.1";
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid PORT");
  createApp().listen(port, host, () => console.log(`PUBG Stats listening on ${host}:${port}`));
}
