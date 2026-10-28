export const PLATFORMS = ["steam", "kakao", "psn", "xbox"];
export const MODES = ["solo", "solo-fpp", "duo", "duo-fpp", "squad", "squad-fpp"];
export const RANKED_MODES = MODES.slice(2);
export const validId = value => typeof value === "string" && /^[a-f0-9]{32}$/.test(value);

export function validateSettings(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, message: "Settings must be an object" };
  const { platform, player, statType, gameMode, period } = input;
  if (!PLATFORMS.includes(platform)) return { ok: false, message: "Invalid platform" };
  if (typeof player !== "string" || !/^[\p{L}\p{N}_\-. ]{1,32}$/u.test(player.trim())) return { ok: false, message: "Invalid nickname" };
  if (!["normal", "ranked"].includes(statType)) return { ok: false, message: "Invalid stat type" };
  if (!(statType === "ranked" ? RANKED_MODES : MODES).includes(gameMode)) return { ok: false, message: "Invalid game mode" };
  if (!(statType === "normal" ? ["current", "lifetime"] : ["current"]).includes(period)) return { ok: false, message: "Invalid period" };
  return { ok: true, settings: { platform, player: player.trim(), statType, gameMode, period } };
}
