import test from "node:test";
import assert from "node:assert/strict";
import { createPubgService, PubgError } from "../server/pubg.js";
import { createStore } from "../server/store.js";
import { createApp } from "../server.js";

const modes = ["solo", "solo-fpp", "duo", "duo-fpp", "squad", "squad-fpp"];
const modeStats = Object.fromEntries(modes.map(mode => [mode, { roundsPlayed: 10, wins: 2, kills: 19, top10s: 5, damageDealt: 1234 }]));
const rankedStats = Object.fromEntries(modes.slice(2).map(mode => [mode, { currentTier: { tier: "Gold", subTier: "III" }, currentRankPoint: 2600, kda: 3.1, roundsPlayed: 10, wins: 2 }]));
const response = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers });
const normal = (gameMode = "squad-fpp", period = "current") => ({ platform: "steam", player: "TestPlayer", statType: "normal", gameMode, period });
const ranked = gameMode => ({ ...normal(gameMode), statType: "ranked" });
function mock(handler = () => null) {
  const paths = [];
  const fetchImpl = async url => {
    const path = new URL(url).pathname;
    paths.push(path);
    const override = handler(path);
    if (override) return override;
    if (path.endsWith("/players")) return response({ data: [{ id: "account-1" }] });
    if (path.endsWith("/seasons")) return response({ data: [{ id: "season-1", attributes: { isCurrentSeason: true, isOffseason: false } }] });
    if (path.endsWith("/ranked")) return response({ data: { attributes: { rankedGameModeStats: rankedStats } } });
    return response({ data: { attributes: { gameModeStats: modeStats } } });
  };
  return { paths, fetchImpl };
}

test("all six normal and four ranked modes use their exact PUBG keys", async () => {
  const fixture = mock();
  const service = createPubgService({ apiKey: "test", fetchImpl: fixture.fetchImpl });
  for (const mode of modes) {
    const result = await service.stats(normal(mode));
    assert.equal(result.gameMode, mode);
    assert.equal(result.kills, 19);
    assert.equal(result.winRate, 20);
    assert.equal(result.rp, undefined);
  }
  for (const mode of modes.slice(2)) {
    const result = await service.stats(ranked(mode));
    assert.equal(result.gameMode, mode);
    assert.equal(result.tier, "Gold III");
    assert.equal(result.rp, 2600);
  }
  assert.equal(fixture.paths.length, 4);
});

test("lifetime uses the lifetime endpoint and reports unavailable mode", async () => {
  const fixture = mock(path => path.endsWith("/lifetime") ? response({ data: { attributes: { gameModeStats: { solo: modeStats.solo } } } }) : null);
  const service = createPubgService({ apiKey: "test", fetchImpl: fixture.fetchImpl });
  assert.equal((await service.stats(normal("solo", "lifetime"))).kills, 19);
  await assert.rejects(service.stats(normal("squad", "lifetime")), error => error.code === "mode_unavailable");
  assert.ok(fixture.paths.some(path => path.endsWith("/seasons/lifetime")));
  assert.ok(!fixture.paths.some(path => path.endsWith("/seasons")));
});

test("missing player, missing season, HTTP failures and network error are sanitized", async () => {
  const cases = [
    [path => path.endsWith("/players") ? response({ data: [] }) : null, "player_not_found"],
    [path => path.endsWith("/seasons") ? response({ data: [] }) : null, "season_unavailable"],
    [path => path.endsWith("/players") ? response({}, 401) : null, "upstream_auth_error"],
    [path => path.endsWith("/players") ? response({}, 403) : null, "upstream_auth_error"],
    [path => path.endsWith("/players") ? response({}, 404) : null, "player_not_found"],
    [path => path.endsWith("/players") ? response({}, 429) : null, "upstream_rate_limited"],
    [path => path.endsWith("/players") ? response({}, 500) : null, "upstream_error"],
  ];
  for (const [handler, code] of cases) {
    const service = createPubgService({ apiKey: "test", fetchImpl: mock(handler).fetchImpl });
    await assert.rejects(service.stats(normal()), error => error instanceof PubgError && error.code === code && !JSON.stringify(error).includes("test"));
  }
  const service = createPubgService({ apiKey: "test", fetchImpl: async () => { throw Error("private network details"); } });
  await assert.rejects(service.stats(normal()), error => error.code === "network_error" && !error.message.includes("private"));
});

test("single-flight, shared cache, last known good and upstream request budget", async () => {
  let time = 1_000_000;
  let outage = false;
  const fixture = mock(path => outage && path.endsWith("/season-1") ? response({}, 500) : null);
  const service = createPubgService({ apiKey: "test", fetchImpl: fixture.fetchImpl, now: () => time });
  const [a, b] = await Promise.all([service.stats(normal()), service.stats(normal())]);
  assert.deepEqual(a, b);
  assert.equal(fixture.paths.length, 3);
  time += 300_001;
  outage = true;
  assert.equal((await service.stats(normal())).stale, true);
  const calls = fixture.paths.length;
  for (let index = 0; index < 8; index++) {
    const value = await service.stats(normal());
    assert.equal(value.stale, true);
  }
  assert.equal(fixture.paths.length, calls);
  time += 5_001;
  assert.equal((await service.stats(normal())).stale, true);
  assert.equal(fixture.paths.length, calls + 1);
  assert.ok(fixture.paths.length <= 13);
});

test("upstream failure gives a short backoff hint", async () => {
  const fixture = mock(path => path.endsWith("/players") ? response({}, 500) : null);
  const service = createPubgService({ apiKey: "test", fetchImpl: fixture.fetchImpl, now: () => 1_000_000 });
  await assert.rejects(service.stats(normal()), error => error.code === "upstream_error");
  await assert.rejects(service.stats(normal()), error => error.code === "upstream_busy" && error.retryAfter === 5);
  assert.equal(fixture.paths.length, 1);
});

test("widget API validates settings, keeps secrets private and denies public-ID edits", async t => {
  const store = createStore(":memory:");
  const fixture = mock();
  const app = createApp({ store, pubg: createPubgService({ apiKey: "server-only-key", fetchImpl: fixture.fetchImpl }) });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => { server.close(); store.close(); });
  await new Promise(resolve => server.once("listening", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const home = await fetch(url);
  assert.equal(home.status, 200);
  assert.match(home.headers.get("content-security-policy"), /connect-src 'self'/);
  assert.equal((await fetch(`${url}/overlay.html`)).status, 404);
  const post = body => fetch(`${url}/api/widgets`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  for (const bad of [{ ...normal(), platform: "evil" }, { ...normal(), gameMode: "bad" }, { ...ranked("solo") }, { ...ranked("duo"), period: "lifetime" }]) assert.equal((await post(bad)).status, 400);
  const created = await (await post(normal())).json();
  assert.match(created.id, /^[a-f0-9]{32}$/);
  assert.match(created.editSecret, /^[a-f0-9]{64}$/);
  assert.equal((await fetch(`${url}/widget/${created.id}`)).status, 200);
  const get = await (await fetch(`${url}/api/widgets/${created.id}`)).json();
  assert.equal(get.player, "TestPlayer");
  assert.ok(!JSON.stringify(get).includes(created.editSecret));
  assert.ok(!JSON.stringify(get).includes("server-only-key"));
  const put = token => fetch(`${url}/api/widgets/${created.id}`, { method: "PUT", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ ...normal(), player: "Changed" }) });
  assert.equal((await put()).status, 403);
  assert.equal((await put("0".repeat(64))).status, 403);
  assert.equal((await put(created.editSecret)).status, 200);
  const stats = await (await fetch(`${url}/api/widgets/${created.id}/stats`)).json();
  assert.equal(stats.player, "Changed");
  assert.ok(!JSON.stringify(stats).includes("server-only-key"));
  assert.ok(!JSON.stringify(stats).includes(created.editSecret));
  for (let index = 0; index < 5; index++) assert.equal((await post(normal())).status, 201);
  assert.equal((await post(normal())).status, 429);
});

test("legacy Node routes are opt-in, local and do not expose raw PUBG data", async t => {
  const old = process.env.ENABLE_LEGACY_NODE_ROUTES;
  process.env.ENABLE_LEGACY_NODE_ROUTES = "1";
  t.after(() => { if (old === undefined) delete process.env.ENABLE_LEGACY_NODE_ROUTES; else process.env.ENABLE_LEGACY_NODE_ROUTES = old; });
  const store = createStore(":memory:");
  const app = createApp({ store, pubg: createPubgService({ apiKey: "test", fetchImpl: mock().fetchImpl }) });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => { server.close(); store.close(); });
  await new Promise(resolve => server.once("listening", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${url}/overlay.html`)).status, 200);
  assert.equal((await fetch(`${url}/overlay.html`, { headers: { Origin: "https://untrusted.example" } })).status, 403);
  const result = await (await fetch(`${url}/api/ranked?platform=steam&player=TestPlayer&mode=fpp-squad`)).json();
  assert.equal(result.tier, "Gold III");
  assert.equal(result.mode, "fpp-squad");
  assert.equal(result.raw, undefined);
  assert.equal((await fetch(`${url}/api/ranked?platform=invalid&player=TestPlayer&mode=fpp-squad`)).status, 400);
});
