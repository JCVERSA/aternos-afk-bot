"use strict";

const byId = (id) => document.getElementById(id);
const navLinks = document.querySelectorAll(".nav-link");
const commandButtons = document.querySelectorAll("[data-command]");
const configValues = document.querySelectorAll("[data-config]");
const pollDelay = 5000;
const views = new Map([
  ["apercu", "Vue d’ensemble"],
  ["configuration", "Configuration"],
  ["journaux", "Journaux"]
]);
const states = new Map([
  ["stopped", ["Arrêté", "neutral", "Le processus du bot est arrêté."]],
  ["connecting", ["Connexion…", "info", "Le bot rejoint le serveur Minecraft.", true]],
  ["connected", ["Connecté", "ok", "Le bot est en jeu et maintient le serveur actif."]],
  ["reconnecting", ["Reconnexion…", "warn", "Le bot a perdu la connexion et réessaie automatiquement.", true]],
  ["stopping", ["Arrêt…", "warn", "Le processus du bot est en cours d’arrêt.", true]],
  ["disconnected", ["Déconnecté", "bad", "Le bot n’est plus connecté au serveur."]]
]);
const aiStates = new Map([
  ["enabled", "Activé"],
  ["disabled", "Désactivé"],
  ["waiting", "En attente de connexion Bedrock"],
  ["misconfigured", "Configuration incomplète ou invalide"],
  ["unsupported", "Version non prise en charge (Bedrock 1.20.80 uniquement)"]
]);
const aiProviders = new Map([["gemini", "Gemini"], ["nvidia", "NVIDIA NIM"]]);
const aiModels = {
  nvidia: ["nvidia/nemotron-3.5-lightning-30b-a3b", "meta/llama-3.1-8b-instruct"],
  gemini: ["gemini-2.5-flash-lite"]
};
const commands = {
  start: ["Démarrage…", "Démarrage demandé."],
  stop: ["Arrêt…", "Arrêt demandé."],
  restart: ["Redémarrage…", "Redémarrage demandé."]
};

const numbers = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const clock = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const dash = "—";
let session = null;
let activeView = "apercu";
let pollTimer;
let actionTimer;
let envFormLoaded = false;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function request(path, body) {
  const options = { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(12000) };
  if (body !== undefined) {
    options.method = "POST";
    options.headers["Content-Type"] = "application/json";
    options.headers["X-AFK-Request"] = "1";
    options.body = JSON.stringify(body);
  }
  const response = await fetch(path, options);
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new RequestError(response.status, data?.error || `La requête a échoué (HTTP ${response.status}).`);
  return data;
}

function errorText(error) {
  if (error.name === "TimeoutError") return "Le tableau de bord met trop de temps à répondre.";
  if (error instanceof TypeError) return "Impossible de joindre le tableau de bord.";
  return error.message;
}

function uptime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return dash;
  const units = [[86400, "j"], [3600, "h"], [60, "min"], [1, "s"]];
  const start = units.findIndex(([scale]) => seconds >= scale);
  if (start < 0) return "0 s";
  return units.slice(start, start + 2).map(([scale, unit]) => {
    const amount = Math.floor(seconds / scale);
    seconds %= scale;
    return `${amount} ${unit}`;
  }).join(" ");
}

function memory(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return dash;
  const units = ["o", "Kio", "Mio", "Gio"];
  let index = 0;
  while (bytes >= 1024 && index < units.length - 1) { bytes /= 1024; index += 1; }
  return `${numbers.format(bytes)} ${units[index]}`;
}

function configValue(key, value, hasConfig) {
  if (!hasConfig) return dash;
  if (key === "version") return value || "Détection automatique";
  if (key === "edition") return value === "bedrock" ? "Bedrock" : "Java";
  if (key === "bedrockAuth") return value === "offline" ? "Hors ligne" : "Compte Microsoft";
  if (key === "aiState") return aiStates.get(value) ?? dash;
  if (key === "aiProvider") return aiProviders.get(value) ?? dash;
  if (key === "reconnectEnabled" && typeof value === "boolean") return value ? "Activée" : "Désactivée";
  if (key === "reconnectMaxAttempts" && value === 0) return "Illimitées";
  if (/Ms$/.test(key) && Number.isFinite(value)) return `${numbers.format(value)} ms`;
  return value === null || value === undefined || value === "" ? dash : String(value);
}

function message(id, value, tone) {
  const node = byId(id);
  node.textContent = value;
  node.hidden = !value;
  if (tone) node.dataset.tone = tone;
  else delete node.dataset.tone;
}

function actionMessage(value, tone) {
  clearTimeout(actionTimer);
  message("action-message", value, tone);
  if (tone === "ok") actionTimer = setTimeout(() => message("action-message", ""), 4500);
}

function renderStatus() {
  const status = session?.status;
  const state = status?.state;
  const config = status?.config;
  const [label, tone, summary, pulse] = states.get(state) ?? ["État inconnu", "neutral", "En attente des données du processus."];
  byId("bot-state").dataset.tone = tone;
  byId("bot-state").dataset.pulse = String(Boolean(pulse));
  byId("bot-state-label").textContent = label;
  byId("bot-summary").textContent = status?.configured === false
    ? "Configuration incomplète : lance « afk env » dans ton terminal pour renseigner le serveur."
    : status?.lastError || (state === "connected" && config?.edition === "bedrock" ? "Le bot est connecté au serveur Bedrock." : summary);
  const bedrock = config?.edition === "bedrock";
  byId("bedrock-auth").hidden = !bedrock;
  byId("bedrock-ai").hidden = !bedrock;
  byId("configured-player").hidden = bedrock && config.bedrockAuth === "microsoft";
  byId("bedrock-afk-note").hidden = !bedrock;
  byId("java-afk-settings").hidden = bedrock;
  byId("target-host").textContent = config?.host ? `${config.host}${config.port ? `:${config.port}` : ""}` : status ? "Non configuré" : dash;
  byId("metric-uptime").textContent = uptime(status?.uptimeSeconds);
  byId("metric-pid").textContent = status?.pid || dash;
  byId("metric-rss").textContent = memory(status?.rssBytes);
  byId("metric-heap").textContent = memory(status?.heapUsedBytes);
  byId("metric-reconnect").textContent = Number.isFinite(status?.reconnectAttempts) ? numbers.format(status.reconnectAttempts) : dash;
  configValues.forEach((node) => {
    const key = node.dataset.config;
    const value = configValue(key, config?.[key], Boolean(config));
    node.textContent = value;
    node.dataset.empty = String(value === dash);
  });

  // Model selection change
  const modelSelect = document.getElementById('aiModel');
  if (modelSelect) {
    modelSelect.addEventListener('change', async () => {
      const selectedValue = modelSelect.value;
      try {
        await request('/api/ai/model', { model: selectedValue });
        message('action-message', 'Modèle mis à jour', 'ok');
      } catch (error) {
        message('action-message', 'Erreur mise à jour modèle: ' + error.message, 'bad');
      }
    });
  }

  const stopped = state === "stopped" || state === "disconnected";
  const running = states.has(state) && !stopped && state !== "stopping";
  const allowed = { start: status?.configured && stopped, stop: running, restart: status?.configured && running };
  commandButtons.forEach((button) => { button.disabled = Boolean(session?.command) || !allowed[button.dataset.command]; });

  // Load env form if on configuration view (only once, not on every poll)
  if (activeView === "configuration" && !envFormLoaded) {
    loadEnvForm();
    envFormLoaded = true;
  }
}

async function loadEnvForm() {
  const grid = document.getElementById('env-grid');
  if (!grid) return;
  try {
    const data = await request('/api/env');
    if (!data || !data.vars) return;
    renderEnvForm(grid, data.vars);
  } catch (error) {
    message('env-message', 'Erreur chargement config: ' + error.message, 'bad');
  }
}

function renderEnvForm(grid, vars) {
  const groupOrder = ['server', 'auth', 'ai', 'afk', 'reconnect', 'panel', 'keys'];
  const groupLabels = {
    server: 'Serveur Minecraft',
    auth: 'Authentification Bedrock',
    ai: 'Chat IA Bedrock',
    afk: 'Cycle AFK (Java)',
    reconnect: 'Reconnexion',
    panel: 'Panneau web',
    keys: 'Clés API (écriture seule)'
  };
  const typeInputMap = {
    string: 'text',
    number: 'number',
    boolean: 'text',
    enum: 'text',
    secret: 'password',
  };
  let html = '';
  for (const group of groupOrder) {
    const groupVars = vars.filter(v => v.group === group);
    if (!groupVars.length) continue;
    html += `<fieldset class="env-group"><legend>${groupLabels[group] || group}</legend><div class="env-grid">`;
    for (const v of groupVars) {
      const inputType = typeInputMap[v.type] || 'text';
      const placeholder = v.choices ? v.choices.join(', ') : (v.default ? `défaut: ${v.default}` : '');
      const help = v.description ? `<span class="env-help">${escapeHtml(v.description)}</span>` : '';
      const valueDisplay = v.type === 'secret' ? (v.set ? '••••••••' : '') : escapeHtml(v.value);
      const restartBadge = v.restartRequired ? '<span class="restart-badge" title="Redémarrage requis">⟳</span>' : '';
      html += `<div class="env-field"><label for="env-${v.key}">${escapeHtml(v.label)} ${restartBadge}</label>${help}<input type="${inputType}" id="env-${v.key}" name="${v.key}" value="${valueDisplay}" placeholder="${escapeHtml(placeholder)}" ${v.type === 'secret' ? 'autocomplete="new-password"' : ''} data-type="${v.type}" data-set="${v.set}"></div>`;
    }
    html += '</div></fieldset>';
  }
  grid.innerHTML = html;

  const form = document.getElementById('env-form');
  if (form) {
    form.onsubmit = async (e) => {
      e.preventDefault();
      const formData = new FormData(form);
      const updates = [];
      for (const [key, value] of formData.entries()) {
        if (value !== '') updates.push({ key, value });
      }
      if (!updates.length) {
        message('env-message', 'Aucune modification.', 'warn');
        return;
      }
      let hasError = false;
      for (const { key, value } of updates) {
        try {
          await request('/api/env', { key, value });
        } catch (error) {
          message('env-message', `Erreur ${key}: ${error.message}`, 'bad');
          hasError = true;
          break;
        }
      }
      if (!hasError) {
        message('env-message', 'Configuration enregistrée. Redémarre le bot (afk restart).', 'ok');
        loadEnvForm();
      }
    };
    const resetBtn = document.getElementById('env-reset');
    if (resetBtn) {
      resetBtn.onclick = () => loadEnvForm();
    }
  }
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function renderLogs(lines) {
  const output = byId("log-output");
  const text = lines.join("\n");
  const count = numbers.format(lines.length);
  message("log-count", `${count} ${lines.length === 1 ? "ligne" : "lignes"}`);
  message("log-message", lines.length ? "" : "Aucune ligne de journal pour le moment.");
  message("log-error", "");
  output.hidden = !lines.length;
  if (text === output.textContent) return;
  const atBottom = output.scrollHeight - output.scrollTop - output.clientHeight < 40;
  output.textContent = text;
  if (atBottom) output.scrollTop = output.scrollHeight;
}

function renderUpdated() {
  byId("last-updated").textContent = `Actualisé à ${clock.format(new Date())}`;
}

function loadStatus(activeSession) {
  if (activeSession.statusRequest) return activeSession.statusRequest;
  activeSession.statusRequest = request("/api/status").then((data) => {
    if (session !== activeSession) return;
    if (!data || !states.has(data.state)) throw new Error("Le tableau de bord a renvoyé un état non reconnu.");
    activeSession.status = data;
    message("status-message", "");
    renderStatus();
    renderUpdated();
  }).catch((error) => {
    if (session !== activeSession) return;
    if (error.status === 401) showLogin("Session expirée. Reconnecte-toi.");
    else message("status-message", `${errorText(error)} Les données affichées peuvent être anciennes.`);
  }).finally(() => { activeSession.statusRequest = null; });
  return activeSession.statusRequest;
}

function loadLogs(activeSession) {
  if (activeSession.logsRequest) return activeSession.logsRequest;
  activeSession.logsRequest = request("/api/logs").then((data) => {
    if (session !== activeSession) return;
    if (!Array.isArray(data?.lines)) throw new Error("Le tableau de bord a renvoyé des journaux illisibles.");
    renderLogs(data.lines);
  }).catch((error) => {
    if (session !== activeSession) return;
    if (error.status === 401) showLogin("Session expirée. Reconnecte-toi.");
    else {
      message("log-message", "");
      message("log-error", errorText(error));
    }
  }).finally(() => { activeSession.logsRequest = null; });
  return activeSession.logsRequest;
}

async function refresh() {
  if (!session) return;
  const statusRequest = loadStatus(session);
  if (activeView === "journaux") await loadLogs(session);
  await statusRequest;
}

function showView(focusHeading) {
  const hash = location.hash.slice(1);
  const newView = views.has(hash) ? hash : "apercu";
  // Reset env form loaded flag when leaving configuration view
  if (activeView === "configuration" && newView !== "configuration") {
    envFormLoaded = false;
  }
  activeView = newView;
  for (const name of views.keys()) byId(name).hidden = name !== activeView;
  navLinks.forEach((link) => {
    if (link.hash === `#${activeView}`) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  byId("breadcrumb").textContent = views.get(activeView);
  if (!session) return;
  document.title = `${views.get(activeView)} — AFK Bot`;
  if (focusHeading) byId(activeView).querySelector("h1").focus();
  if (activeView === "journaux") loadLogs(session);
}

function showDashboard(status, focusHeading) {
  session = { status };
  byId("auth-screen").hidden = true;
  byId("dashboard").hidden = false;
  actionMessage("");
  message("status-message", "");
  renderStatus();
  showView(focusHeading);
  if (status) renderUpdated();
  else loadStatus(session);
  clearInterval(pollTimer);
  pollTimer = setInterval(() => { if (!document.hidden) refresh(); }, pollDelay);
}

function showLogin(notification) {
  session = null;
  clearInterval(pollTimer);
  actionMessage("");
  byId("dashboard").hidden = true;
  byId("auth-screen").hidden = false;
  byId("session-check").hidden = true;
  byId("retry-session").hidden = true;
  byId("login-form").hidden = false;
  byId("login-button").disabled = false;
  byId("login-button").textContent = "Se connecter";
  byId("login-error").textContent = notification;
  byId("log-output").textContent = "";
  byId("log-output").hidden = true;
  message("log-count", "");
  message("log-error", "");
  message("log-message", "Chargement des journaux…");
  byId("last-updated").textContent = "En attente d’actualisation";
  document.title = "Connexion — AFK Bot";
  byId("token-input").focus();
}

async function checkSession() {
  message("session-check", "Vérification de la session…");
  byId("retry-session").hidden = true;
  try {
    const status = await request("/api/status");
    if (!status || !states.has(status.state)) throw new Error("Le tableau de bord a renvoyé un état non reconnu.");
    showDashboard(status, false);
  } catch (error) {
    if (error.status === 401) showLogin("");
    else {
      message("session-check", errorText(error));
      byId("retry-session").hidden = false;
      byId("retry-session").focus();
    }
  }
}

byId("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = byId("login-button");
  if (button.disabled) return;
  const tokenInput = byId("token-input");
  const token = tokenInput.value.trim();
  if (!token) {
    byId("login-error").textContent = "Saisis le jeton AFK_TOKEN.";
    tokenInput.focus();
    return;
  }
  tokenInput.value = "";
  tokenInput.disabled = true;
  button.disabled = true;
  button.textContent = "Connexion…";
  byId("login-error").textContent = "";
  try {
    await request("/api/auth/login", { token });
    showDashboard(null, true);
  } catch (error) {
    byId("login-error").textContent = error.status === 401 ? "Jeton invalide." : errorText(error);
  } finally {
    tokenInput.disabled = false;
    button.disabled = false;
    button.textContent = "Se connecter";
    if (!session) tokenInput.focus();
  }
});

byId("logout-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await request("/api/auth/logout", {});
    showLogin("Tu es déconnecté.");
  } catch (error) {
    if (error.status === 401) showLogin("Session expirée. Reconnecte-toi.");
    else actionMessage(errorText(error), "bad");
  } finally {
    button.disabled = false;
  }
});

byId("refresh-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.setAttribute("aria-busy", "true");
  await refresh();
  button.removeAttribute("aria-busy");
});

commandButtons.forEach((button) => button.addEventListener("click", async () => {
  const activeSession = session;
  if (!activeSession || activeSession.command) return;
  const command = button.dataset.command;
  const [waiting, success] = commands[command];
  const label = button.querySelector("span");
  const labelBefore = label.textContent;
  activeSession.command = command;
  renderStatus();
  label.textContent = waiting;
  button.setAttribute("aria-busy", "true");
  actionMessage("");
  try {
    await request(`/api/bot/${command}`, {});
    if (session === activeSession) actionMessage(success, "ok");
  } catch (error) {
    if (session !== activeSession) return;
    if (error.status === 401) showLogin("Session expirée. Reconnecte-toi.");
    else actionMessage(errorText(error), "bad");
  } finally {
    if (session === activeSession) {
      await refresh();
      activeSession.command = null;
      renderStatus();
    }
    button.removeAttribute("aria-busy");
    label.textContent = labelBefore;
  }
}));

window.addEventListener("hashchange", () => showView(true));
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
byId("retry-session").addEventListener("click", checkSession);
checkSession();
