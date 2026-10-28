export class PubgError extends Error {
  constructor(status, code, message, retryAfter = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

const TTL = { player: 24 * 3600_000, seasons: 30 * 24 * 3600_000, stats: 5 * 60_000 };
const BASE = "https://api.pubg.com/shards";
const number = value => typeof value === "number" && Number.isFinite(value) ? value : null;
const tierName = tier => {
  if (typeof tier === "string") return tier;
  if (!tier || typeof tier !== "object") return null;
  return [tier.tier, tier.subTier].filter(value => typeof value === "string" && value).join(" ") || null;
};

export function createPubgService({ apiKey = process.env.PUBG_API_KEY, fetchImpl = fetch, now = Date.now } = {}) {
  if (!apiKey) throw Error("PUBG_API_KEY is required");
  const cache = new Map();
  const flights = new Map();
  let remaining = 10;
  let resetsAt = 0;
  let backoffUntil = 0;
  let active = 0;

  async function single(key, work) {
    if (flights.has(key)) return flights.get(key);
    const promise = Promise.resolve().then(work).finally(() => flights.delete(key));
    flights.set(key, promise);
    return promise;
  }
  async function cached(key, ttl, work, stale = false) {
    const hit = cache.get(key);
    if (hit && hit.expires > now()) return { value: hit.value, updatedAt: hit.updatedAt, stale: false };
    try {
      return await single(key, async () => {
        const again = cache.get(key);
        if (again && again.expires > now()) return { value: again.value, updatedAt: again.updatedAt, stale: false };
        const value = await work();
        const updatedAt = new Date(now()).toISOString();
        cache.set(key, { value, expires: now() + ttl, updatedAt });
        if (cache.size > 5000) for (const [name, entry] of cache) if (entry.expires < now() - 24 * 3600_000) cache.delete(name);
        return { value, updatedAt, stale: false };
      });
    } catch (error) {
      if (stale && hit && error instanceof PubgError && [429, 502, 503].includes(error.status)) {
        return { value: hit.value, updatedAt: hit.updatedAt, stale: true };
      }
      throw error;
    }
  }
  async function request(path) {
    const time = now();
    if (time >= resetsAt) { remaining = 10; resetsAt = time + 60_000; }
    if (time < backoffUntil) throw new PubgError(503, "upstream_busy", "PUBG API is temporarily unavailable", Math.max(1, Math.ceil((backoffUntil - time) / 1000)));
    if (remaining <= 0) throw new PubgError(503, "upstream_busy", "PUBG API request budget is temporarily exhausted", Math.max(1, Math.ceil((resetsAt - time) / 1000)));
    if (active >= 2) throw new PubgError(503, "upstream_busy", "PUBG API is temporarily busy", 1);
    remaining--;
    active++;
    let response;
    try {
      response = await fetchImpl(`${BASE}${path}`, {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/vnd.api+json" },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      backoffUntil = Math.max(backoffUntil, now() + 5_000);
      throw new PubgError(502, "network_error", "PUBG API is unreachable");
    } finally { active--; }
    const remainingText = response.headers?.get("x-ratelimit-remaining");
    const resetText = response.headers?.get("x-ratelimit-reset");
    const headerRemaining = Number(remainingText);
    const headerReset = Number(resetText);
    if (remainingText !== null && remainingText !== undefined && Number.isInteger(headerRemaining) && headerRemaining >= 0) remaining = Math.min(remaining, headerRemaining);
    if (resetText !== null && resetText !== undefined && Number.isFinite(headerReset) && headerReset * 1000 > time && headerReset * 1000 < time + 3600_000) resetsAt = headerReset * 1000;
    if (response.status === 429) {
      backoffUntil = Math.max(resetsAt, time + 60_000);
      throw new PubgError(503, "upstream_rate_limited", "PUBG API rate limit reached", Math.ceil((backoffUntil - time) / 1000));
    }
    if (response.status === 401 || response.status === 403) throw new PubgError(502, "upstream_auth_error", "PUBG API authorization failed");
    if (response.status === 404) throw new PubgError(404, "not_found", "PUBG data not found");
    if (!response.ok) {
      if (response.status >= 500) backoffUntil = Math.max(backoffUntil, now() + 5_000);
      throw new PubgError(502, "upstream_error", "PUBG API is unavailable");
    }
    try { return await response.json(); }
    catch { throw new PubgError(502, "upstream_error", "PUBG API returned invalid data"); }
  }
  async function stats(settings) {
    const { platform, player, gameMode, statType, period } = settings;
    const playerKey = `player:${platform}:${player.toLowerCase()}`;
    const playerData = await cached(playerKey, TTL.player, async () => {
      let data;
      try { data = await request(`/${platform}/players?filter[playerNames]=${encodeURIComponent(player)}`); }
      catch (error) { if (error instanceof PubgError && error.status === 404) throw new PubgError(404, "player_not_found", "Player not found on this platform"); throw error; }
      const id = data?.data?.[0]?.id;
      if (typeof id !== "string" || !id) throw new PubgError(404, "player_not_found", "Player not found on this platform");
      return id;
    });
    const playerId = playerData.value;
    let seasonId = "lifetime";
    if (period === "current") {
      const seasons = await cached(`seasons:${platform}`, TTL.seasons, async () => {
        try { return await request(`/${platform}/seasons`); }
        catch (error) { if (error instanceof PubgError && error.status === 404) throw new PubgError(404, "season_unavailable", "Current season is unavailable"); throw error; }
      }, true);
      seasonId = seasons.value?.data?.find(item => item?.attributes?.isCurrentSeason && !item?.attributes?.isOffseason)?.id;
      if (!seasonId) throw new PubgError(404, "season_unavailable", "Current season is unavailable");
    }
    const key = `stats:${platform}:${playerId}:${seasonId}:${statType}`;
    const result = await cached(key, TTL.stats, async () => {
      try { return await request(`/${platform}/players/${encodeURIComponent(playerId)}/seasons/${encodeURIComponent(seasonId)}${statType === "ranked" ? "/ranked" : ""}`); }
      catch (error) { if (error instanceof PubgError && error.status === 404) throw new PubgError(404, "stats_unavailable", "No statistics for this selection"); throw error; }
    }, true);
    const statsByMode = result.value?.data?.attributes?.[statType === "ranked" ? "rankedGameModeStats" : "gameModeStats"];
    if (!statsByMode || typeof statsByMode !== "object" || !Object.keys(statsByMode).length) throw new PubgError(404, "stats_unavailable", "No statistics for this selection");
    const mode = statsByMode[gameMode];
    if (!mode || typeof mode !== "object" || !Object.keys(mode).length) throw new PubgError(404, "mode_unavailable", "Statistics for this mode are unavailable");
    const common = { player, platform, statType, gameMode, period, seasonId, updatedAt: result.updatedAt, stale: result.stale };
    if (statType === "ranked") return {
      ...common,
      tier: tierName(mode.currentTier),
      rp: number(mode.currentRankPoint),
      kda: number(mode.kda),
      roundsPlayed: number(mode.roundsPlayed),
      wins: number(mode.wins),
      kills: number(mode.kills),
      top10s: number(mode.top10s),
    };
    const roundsPlayed = number(mode.roundsPlayed);
    const wins = number(mode.wins);
    return {
      ...common,
      roundsPlayed, wins,
      kills: number(mode.kills),
      top10s: number(mode.top10s),
      damageDealt: number(mode.damageDealt),
      winRate: roundsPlayed && wins !== null ? Math.round(wins / roundsPlayed * 1000) / 10 : null,
    };
  }
  return { stats };
}
