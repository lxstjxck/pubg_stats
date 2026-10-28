const id = location.pathname.split("/").pop();
const els = Object.fromEntries(["primary", "player", "mode", "metrics", "meta"].map(name => [name, document.getElementById(name)]));
const label = value => value === "ranked" ? "RANKED" : "NORMAL";
function metric(name, value) {
  if (value === null || value === undefined) return;
  const item = document.createElement("div");
  const number = document.createElement("strong");
  const caption = document.createElement("span");
  number.textContent = typeof value === "number" ? value.toLocaleString() : value;
  caption.textContent = name;
  item.append(number, caption);
  els.metrics.append(item);
}
async function tick() {
  try {
    const response = await fetch(`/api/widgets/${id}/stats`, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw Error(data.message || "Stats unavailable");
    els.primary.textContent = data.statType === "ranked" ? (data.tier || "Unranked") : "Season stats";
    els.player.textContent = data.player;
    els.mode.textContent = `${label(data.statType)} · ${data.gameMode.toUpperCase().replace("-", " ")} · ${data.period === "lifetime" ? "LIFETIME" : "CURRENT SEASON"}`;
    els.metrics.replaceChildren();
    if (data.statType === "ranked") { metric("RP", data.rp); metric("KDA", data.kda); metric("MATCHES", data.roundsPlayed); metric("WINS", data.wins); }
    else { metric("MATCHES", data.roundsPlayed); metric("WINS", data.wins); metric("KILLS", data.kills); metric("TOP 10", data.top10s); }
    els.meta.textContent = `${data.stale ? "Stale · " : ""}Updated ${new Date(data.updatedAt).toLocaleTimeString()}`;
    els.meta.classList.toggle("stale", data.stale);
  } catch (error) {
    els.meta.textContent = error.message;
    els.meta.classList.add("stale");
    if (!els.player.textContent) els.primary.textContent = "Stats unavailable";
  }
}
tick();
setInterval(tick, 60_000);
