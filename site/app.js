const form = document.getElementById("form");
const status = document.getElementById("status");
const preview = document.getElementById("preview");
const links = document.getElementById("links");
const obsUrl = document.getElementById("obsUrl");
const editUrl = document.getElementById("editUrl");
const save = document.getElementById("save");
let id = null;
let secret = null;

function syncOptions() {
  const ranked = form.elements.statType.value === "ranked";
  form.elements.team.querySelector('option[value="solo"]').disabled = ranked;
  form.elements.period.querySelector('option[value="lifetime"]').disabled = ranked;
  if (ranked && form.elements.team.value === "solo") form.elements.team.value = "squad";
  if (ranked) form.elements.period.value = "current";
  document.getElementById("modeHint").hidden = !ranked;
}
function settings() {
  return {
    platform: form.elements.platform.value,
    player: form.elements.player.value.trim(),
    statType: form.elements.statType.value,
    gameMode: `${form.elements.team.value}${form.elements.perspective.value === "fpp" ? "-fpp" : ""}`,
    period: form.elements.period.value,
  };
}
function fill(data) {
  for (const field of ["platform", "player", "statType", "period"]) form.elements[field].value = data[field];
  form.elements.perspective.value = data.gameMode.endsWith("-fpp") ? "fpp" : "tpp";
  form.elements.team.value = data.gameMode.replace("-fpp", "");
  syncOptions();
}
function showLinks() {
  obsUrl.value = `${location.origin}/widget/${id}`;
  editUrl.value = `${location.origin}/#edit=${id}&token=${secret}`;
  links.hidden = false;
  document.getElementById("previewHint").hidden = true;
  preview.src = `/widget/${id}`;
  save.firstChild.textContent = "Save changes ";
}
async function readJson(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(data.message || `Request failed (${response.status})`);
  return data;
}
form.addEventListener("change", syncOptions);
form.addEventListener("submit", async event => {
  event.preventDefault();
  save.disabled = true;
  status.textContent = id ? "Saving…" : "Creating…";
  try {
    const response = await fetch(id ? `/api/widgets/${id}` : "/api/widgets", {
      method: id ? "PUT" : "POST",
      headers: { "Content-Type": "application/json", ...(id ? { Authorization: `Bearer ${secret}` } : {}) },
      body: JSON.stringify(settings()),
    });
    const data = await readJson(response);
    if (!id) { id = data.id; secret = data.editSecret; history.replaceState(null, "", `/#edit=${id}&token=${secret}`); }
    showLinks();
    status.textContent = "Saved. Copy the OBS URL into a Browser source.";
  } catch (error) { status.textContent = error.message; }
  finally { save.disabled = false; }
});
for (const [button, input] of [["copyObs", obsUrl], ["copyEdit", editUrl]]) {
  document.getElementById(button).addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(input.value); status.textContent = "Link copied."; }
    catch { input.select(); status.textContent = "Select and copy the link."; }
  });
}
const fragment = new URLSearchParams(location.hash.slice(1));
if (/^[a-f0-9]{32}$/.test(fragment.get("edit") || "") && /^[a-f0-9]{64}$/.test(fragment.get("token") || "")) {
  id = fragment.get("edit");
  secret = fragment.get("token");
  status.textContent = "Loading widget…";
  fetch(`/api/widgets/${id}`).then(readJson).then(data => { fill(data); showLinks(); status.textContent = "Widget ready to edit."; }).catch(error => { status.textContent = error.message; id = null; secret = null; });
}
syncOptions();
