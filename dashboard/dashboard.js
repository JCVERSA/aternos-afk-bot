"use strict";

const byId = (id) => document.getElementById(id);
const navLinks = document.querySelectorAll(".nav-link");
const commandButtons = document.querySelectorAll("[data-command]");
const configValues = document.querySelectorAll("[data-config]");
const pollDelay = 5000;
const views = new Map([
  ["apercu", "Vue d’ensemble"], ["configuration", "Configuration"], ["journaux", "Journaux"]
]);
const states = new Map([
  ["stopped", ["Arrêté", "neutral", "off", "Le bot ne tourne pas. Démarre-le pour rejoindre le serveur."]],
  ["connecting", ["Connexion…", "pending", "wait", "Le bot tente de rejoindre le serveur."]],
  ["connected", ["Connecté", "ok", "check", "Le bot est en jeu et maintient le serveur actif."]],
  ["reconnecting", ["Reconnexion…", "warn", "wait", "La connexion a été interrompue. Le bot réessaie automatiquement."]],
  ["stopping", ["Arrêt…", "warn", "wait", "Le bot quitte le serveur."]],
  ["disconnected", ["Déconnecté", "bad", "error", "Le bot n’est plus connecté au serveur."]]
]);
const aiStates = new Map([
  ["enabled", "Activé"], ["disabled", "Désactivé"], ["waiting", "En attente de connexion Bedrock"],
  ["misconfigured", "Configuration incomplète ou invalide"], ["unsupported", "Bedrock 1.20.80 requis"]
]);
const providers = new Map([["gemini", "Gemini"], ["nvidia", "NVIDIA NIM"]]);
const choiceLabels = new Map([
  ["java", "Java"], ["bedrock", "Bedrock"],
  ["microsoft", "Compte Microsoft"], ["offline", "Hors ligne"],
  ["gemini", "Gemini"], ["nvidia", "NVIDIA NIM"]
]);
const models = new Map([
  ["nvidia", [["nvidia/nemotron-3.5-lightning-30b-a3b", "Nemotron Lightning"], ["meta/llama-3.1-8b-instruct", "Llama 3.1 8B"]]],
  ["gemini", [["gemini-2.5-flash-lite", "Gemini Flash-Lite"]]]
]);
const groups = new Map([
  ["server", "Serveur Minecraft"], ["auth", "Authentification Bedrock"], ["ai", "Chat IA Bedrock"],
  ["afk", "Cycle AFK (Java)"], ["reconnect", "Reconnexion"], ["panel", "Panneau web"], ["keys", "Clés API et jeton d’accès"]
]);
const commands = {
  start: ["Démarrage demandé…", "Démarrage demandé."],
  stop: ["Arrêt demandé…", "Arrêt demandé."],
  restart: ["Redémarrage demandé…", "Redémarrage demandé."]
};
const numbers = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const clock = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const dash = "—";
let session = null;
let activeView = "apercu";
let pollTimer;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function request(path, body) {
  const options = {
    credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(12000)
  };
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

function handleSessionError(activeSession, error, otherwise) {
  if (session !== activeSession) return;
  if (error.status === 401) showLogin("Session expirée. Reconnecte-toi.", "bad");
  else otherwise(errorText(error));
}

function text(id, value) {
  const node = byId(id);
  const next = String(value);
  if (node.textContent !== next) node.textContent = next;
}

function message(id, value, tone = "neutral") {
  const node = byId(id);
  node.hidden = !value;
  node.dataset.tone = tone;
  text(id, value);
}

function withBusy(button, task) {
  const spinner = button.querySelector(".spinner");
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  let shownAt;
  const timer = spinner && setTimeout(() => {
    spinner.hidden = false;
    shownAt = performance.now();
  }, 300);
  return task().finally(async () => {
    clearTimeout(timer);
    if (shownAt !== undefined) {
      const remaining = 500 - (performance.now() - shownAt);
      if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
      spinner.hidden = true;
    }
    button.removeAttribute("aria-busy");
    button.disabled = false;
  });
}

function uptime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return dash;
  const units = [[86400, "j"], [3600, "h"], [60, "min"], [1, "s"]];
  const start = units.findIndex(([scale]) => seconds >= scale);
  if (start < 0) return "0 s";
  return units.slice(start, start + 2).map(([scale, unit]) => {
    const amount = Math.floor(seconds / scale);
    seconds %= scale;
    return `${amount} ${unit}`;
  }).join(" ");
}

function memory(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return dash;
  const units = ["o", "Kio", "Mio", "Gio"];
  let index = 0;
  while (bytes >= 1024 && index < units.length - 1) { bytes /= 1024; index += 1; }
  return `${numbers.format(bytes)} ${units[index]}`;
}

function configValue(key, value, hasConfig) {
  if (!hasConfig) return dash;
  if (key === "version") return value || "Détection automatique";
  if (key === "edition") return value === "bedrock" ? "Bedrock" : "Java";
  if (key === "bedrockAuth") return value === "offline" ? "Hors ligne" : "Compte Microsoft";
  if (key === "aiState") return aiStates.get(value) ?? dash;
  if (key === "aiProvider") return providers.get(value) ?? dash;
  if (key === "reconnectEnabled" && typeof value === "boolean") return value ? "Activé" : "Désactivé";
  if (key === "reconnectMaxAttempts" && value === 0) return "Illimitées";
  if (/Ms$/.test(key) && Number.isFinite(value)) return `${numbers.format(value)} ms`;
  return value === null || value === undefined || value === "" ? dash : String(value);
}

function renderStatus() {
  const status = session?.status;
  const state = status?.state;
  const config = status?.config;
  const unconfigured = status?.configured === false;
  const [label, tone, icon, summary] = unconfigured
    ? ["Non configuré", "warn", "off", "Renseigne l’adresse du serveur avant de démarrer le bot."]
    : states.get(state) ?? ["Chargement…", "neutral", "off", "En attente des données du bot."];
  byId("bot-panel").dataset.tone = tone;
  byId("state-icon").setAttribute("href", `#i-${icon}`);
  text("bot-state-label", label);
  text("bot-summary", (!unconfigured && status?.lastError) || summary);
  byId("setup-link").hidden = !unconfigured;
  const bedrock = config?.edition === "bedrock";
  byId("bedrock-auth").hidden = !bedrock;
  byId("bedrock-ai").hidden = !bedrock;
  byId("configured-player").hidden = bedrock && config.bedrockAuth === "microsoft";
  byId("bedrock-afk-note").hidden = !bedrock;
  byId("java-afk-settings").hidden = bedrock;
  text("target-edition", config ? `Serveur Minecraft ${bedrock ? "Bedrock" : "Java"}` : "Serveur Minecraft");
  const host = config?.host;
  const address = host?.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  text("target-host", unconfigured || !address ? dash : `${address}${config.port ? `:${config.port}` : ""}`);
  text("target-pid", status?.pid ? `PID ${status.pid}` : dash);
  text("metric-uptime", uptime(status?.uptimeSeconds));
  text("metric-rss", memory(status?.rssBytes));
  text("metric-heap", memory(status?.heapUsedBytes));
  text("metric-reconnect", Number.isFinite(status?.reconnectAttempts) ? numbers.format(status.reconnectAttempts) : dash);
  configValues.forEach((node) => {
    const key = node.dataset.config;
    const value = configValue(key, config?.[key], Boolean(config));
    if (node.textContent !== value) node.textContent = value;
  });
  if (session) fillAiModels(session);

  const stopped = state === "stopped" || state === "disconnected";
  const running = states.has(state) && !stopped && state !== "stopping";
  const allowed = { start: status?.configured && stopped, stop: running, restart: status?.configured && running };
  commandButtons.forEach((button) => {
    const command = button.dataset.command;
    button.hidden = command === "start" ? Boolean(state && !stopped) : !state || stopped;
    button.disabled = Boolean(session?.command) || !allowed[command];
  });
}

function checkedStatus(data) {
  if (!data || !states.has(data.state)) throw new Error("État du bot non reconnu.");
  return data;
}

function updateStatus(activeSession, data) {
  activeSession.status = checkedStatus(data);
  message("status-message", "");
  renderStatus();
  text("last-updated", `Actualisé à ${clock.format(new Date())}`);
}

function loadStatus(activeSession) {
  activeSession.statusRequest ??= request("/api/status").then((data) => {
    if (session === activeSession) updateStatus(activeSession, data);
  }).catch((error) => {
    handleSessionError(activeSession, error, (detail) => {
      message("status-message", activeSession.status ? `${detail} Les données affichées peuvent être anciennes.` : detail, "bad");
      if (!activeSession.status) text("bot-state-label", "État indisponible");
    });
  }).finally(() => { activeSession.statusRequest = null; });
  return activeSession.statusRequest;
}

function renderLogs(lines) {
  const output = byId("log-output");
  const next = lines.join("\n");
  message("log-count", `${numbers.format(lines.length)} ${lines.length === 1 ? "ligne" : "lignes"}`);
  message("log-message", lines.length ? "" : "Les messages du processus apparaîtront ici dès qu’ils seront disponibles.");
  message("log-error", "");
  const atBottom = output.scrollHeight - output.scrollTop - output.clientHeight < 40;
  output.hidden = !lines.length;
  if (next !== output.textContent) {
    output.textContent = next;
    if (atBottom) output.scrollTop = output.scrollHeight;
  }
  output.dataset.overflow = String(output.scrollTop > 0);
}

function loadLogs(activeSession) {
  activeSession.logsRequest ??= request("/api/logs").then((data) => {
    if (session !== activeSession) return;
    if (!Array.isArray(data?.lines)) throw new Error("Journaux illisibles.");
    activeSession.logs = data.lines;
    if (activeView === "journaux") renderLogs(data.lines);
  }).catch((error) => {
    handleSessionError(activeSession, error, (detail) => {
      message("log-message", "");
      message("log-error", detail, "bad");
    });
  }).finally(() => { activeSession.logsRequest = null; });
  return activeSession.logsRequest;
}

function refresh() {
  if (!session) return;
  const tasks = [loadStatus(session)];
  if (activeView === "journaux") tasks.push(loadLogs(session));
  return Promise.all(tasks);
}

function showView(focusHeading) {
  const hash = location.hash.slice(1);
  activeView = views.has(hash) ? hash : "apercu";
  for (const name of views.keys()) byId(name).hidden = name !== activeView;
  navLinks.forEach((link) => {
    if (link.hash === `#${activeView}`) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (!session) return;
  document.title = `${views.get(activeView)} — AFK Bot`;
  if (focusHeading) {
    byId(activeView).querySelector("h1").focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  if (activeView === "configuration") loadEnv(session);
  if (activeView === "journaux") {
    if (session.logs) renderLogs(session.logs);
    loadLogs(session);
  }
}

function showDashboard(status, focusHeading) {
  session = { status: null, fields: new Map() };
  byId("auth-screen").hidden = true;
  byId("dashboard").hidden = false;
  message("status-message", "");
  if (status) updateStatus(session, status);
  else { renderStatus(); loadStatus(session); }
  showView(focusHeading);
  clearInterval(pollTimer);
  pollTimer = setInterval(() => { if (!document.hidden) refresh(); }, pollDelay);
}

function showLogin(notification = "", tone) {
  session = null;
  clearInterval(pollTimer);
  byId("dashboard").hidden = true;
  byId("auth-screen").hidden = false;
  byId("session-check").hidden = true;
  byId("retry-session").hidden = true;
  byId("login-form").hidden = false;
  byId("token-input").value = "";
  text("last-updated", "En attente d’actualisation");
  byId("log-output").textContent = "";
  byId("log-output").hidden = true;
  message("log-message", "Chargement des journaux…");
  message("log-error", "");
  message("log-count", "");
  message("action-message", "");
  message("session-message", "");
  byId("env-groups").replaceChildren();
  byId("env-form").hidden = true;
  clearConnectionCue();
  message("ai-model-message", "");
  byId("aiModel").disabled = true;
  loginMessage(notification, tone);
  byId("token-input").focus();
}

function loginMessage(value, tone = "neutral") {
  const feedback = byId("login-error");
  feedback.dataset.tone = tone;
  text("login-error", value);
}

async function checkSession() {
  message("session-check", "Vérification de la session…");
  byId("retry-session").hidden = true;
  try {
    showDashboard(checkedStatus(await request("/api/status")), false);
  } catch (error) {
    if (error.status === 401) showLogin();
    else {
      message("session-check", errorText(error), "bad");
      byId("retry-session").hidden = false;
      byId("retry-session").focus();
    }
  }
}

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function option(value, label = value) {
  const node = element("option", "", label);
  node.value = value;
  return node;
}

function boolValue(value) {
  if (/^(1|true|yes|on|enabled|activé)$/i.test(value)) return "1";
  if (/^(0|false|no|off|disabled|désactivé)$/i.test(value)) return "0";
  return value;
}

function createField(spec) {
  const { key, type } = spec;
  const secret = type === "secret";
  const model = key === "BEDROCK_AI_MODEL";
  const field = element("div", `env-field${model || key === "BEDROCK_AI_PROMPT" ? " wide" : ""}`);
  const label = element("label", "", spec.label);
  const keyName = element("span", "env-key", key);
  const hint = element("p", "env-help", spec.description);
  const choices = type === "enum" ? spec.choices?.map((choice) => [choice, choiceLabels.get(choice) || choice])
    : type === "boolean" ? [["1", "Activé"], ["0", "Désactivé"]] : null;
  const input = element(choices ? "select" : "input");
  input.id = `env-${key}`;
  input.name = key;
  label.htmlFor = input.id;
  hint.id = `${input.id}-hint`;
  input.setAttribute("aria-describedby", hint.id);
  const original = secret ? "" : type === "boolean" ? boolValue(spec.value) : spec.value;
  if (choices) {
    input.append(option("", "Valeur par défaut"), ...choices.map(([value, name]) => option(value, name)));
    if (original && !choices.some(([value]) => value === original)) input.append(option(original));
  } else {
    input.type = secret ? "password" : type === "number" ? "number" : "text";
    input.autocomplete = secret ? "new-password" : "off";
    input.spellcheck = false;
    input.maxLength = 500;
    if (type === "number") input.step = "1";
    if (secret) input.placeholder = spec.set ? "Déjà renseigné" : "Non renseigné";
  }
  input.value = original;
  field.append(label, keyName, hint, input);
  if (model) {
    const list = element("datalist");
    list.id = "ai-models";
    input.setAttribute("list", list.id);
    field.append(list);
  }
  const error = element("p", "feedback");
  error.dataset.tone = "bad";
  error.id = `${input.id}-error`;
  error.setAttribute("role", "status");
  error.hidden = true;
  field.append(error);
  return { field, input, error, hint, original: input.value, secret };
}

function updateModelChoices(activeSession) {
  const list = byId("ai-models");
  if (!list) return;
  const provider = activeSession.fields.get("BEDROCK_AI_PROVIDER")?.input.value || "gemini";
  list.replaceChildren(...(models.get(provider) ?? []).map(([value, label]) => option(value, label)));
}

function fillAiModels(activeSession) {
  const select = byId("aiModel");
  const entry = activeSession.fields.get("BEDROCK_AI_MODEL");
  const provider = activeSession.fields.get("BEDROCK_AI_PROVIDER")?.original.trim() || "gemini";
  const saved = entry?.original.trim() || "";
  const known = models.get(provider) ?? [];
  const options = [["", entry ? "Valeur par défaut" : dash], ...known];
  if (saved && !known.some(([value]) => value === saved)) options.push([saved, saved]);
  const signature = JSON.stringify(options);
  if (activeSession.aiModelSignature !== signature) {
    activeSession.aiModelSignature = signature;
    select.replaceChildren(...options.map(([value, label]) => option(value, label)));
  }
  if (!activeSession.aiModelSaving) select.value = saved;
  select.disabled = !entry || Boolean(activeSession.aiModelSaving || activeSession.saving);
}

byId("aiModel").addEventListener("change", async (event) => {
  const activeSession = session;
  const entry = activeSession?.fields.get("BEDROCK_AI_MODEL");
  if (!entry || activeSession.aiModelSaving || activeSession.saving) return;
  const value = event.currentTarget.value;
  if (value === entry.original) return;
  activeSession.aiModelSaving = true;
  fillAiModels(activeSession);
  updateEnvToolbar(activeSession);
  message("ai-model-message", "Enregistrement du modèle…", "pending");
  try {
    await request("/api/env", { key: "BEDROCK_AI_MODEL", value });
    if (session !== activeSession) return;
    const clean = entry.input.value.trim() === entry.original.trim();
    entry.original = value;
    if (clean) entry.input.value = value;
    message("ai-model-message", "Modèle enregistré. Relance le panneau avec afk restart pour l’appliquer.", "ok");
  } catch (error) {
    handleSessionError(activeSession, error, (detail) => message("ai-model-message", detail, "bad"));
  } finally {
    if (session === activeSession) {
      activeSession.aiModelSaving = false;
      fillAiModels(activeSession);
      updateEnvToolbar(activeSession);
    }
  }
});

function renderEnv(activeSession, vars) {
  activeSession.fields.clear();
  const sections = [];
  for (const [group, label] of groups) {
    const specs = vars.filter((spec) => spec.group === group);
    if (!specs.length) continue;
    const section = element("details", "env-group");
    section.open = group === "server";
    const grid = element("div", "env-fields");
    for (const spec of specs) {
      const entry = createField(spec);
      activeSession.fields.set(spec.key, entry);
      grid.append(entry.field);
    }
    section.append(element("summary", "", label), grid);
    sections.push(section);
  }
  byId("env-groups").replaceChildren(...sections);
  byId("env-form").hidden = false;
  updateModelChoices(activeSession);
  fillAiModels(activeSession);
  updateEnvToolbar(activeSession);
}

function loadEnv(activeSession) {
  if (activeSession.envLoaded || activeSession.envRequest) return;
  message("env-status", "Chargement des paramètres…");
  byId("env-retry").hidden = true;
  activeSession.envRequest = request("/api/env").then((data) => {
    if (session !== activeSession) return;
    if (!Array.isArray(data?.vars)) throw new Error("Impossible de lire les paramètres.");
    renderEnv(activeSession, data.vars);
    activeSession.envLoaded = true;
    message("env-status", "");
  }).catch((error) => {
    handleSessionError(activeSession, error, (detail) => {
      message("env-status", detail, "bad");
      byId("env-retry").hidden = false;
    });
  }).finally(() => { activeSession.envRequest = null; });
}

function dirtyFields(activeSession) {
  const changes = [];
  for (const [key, entry] of activeSession.fields) {
    const value = entry.input.value.trim();
    const dirty = value !== entry.original.trim();
    entry.field.toggleAttribute("data-dirty", dirty);
    if (dirty) changes.push({ key, value, entry });
  }
  return changes;
}

function updateEnvToolbar(activeSession, feedback, tone = "neutral") {
  const count = dirtyFields(activeSession).length;
  const busy = Boolean(activeSession.saving || activeSession.aiModelSaving);
  byId("env-save").disabled = busy || !count;
  byId("env-reset").disabled = busy || !count;
  const pending = count ? `${count} ${count === 1 ? "modification à enregistrer" : "modifications à enregistrer"}` : "Aucune modification";
  message("env-message", feedback || pending, tone);
}

function fieldError(entry, error = "") {
  entry.error.hidden = !error;
  entry.error.textContent = error;
  if (error) entry.input.setAttribute("aria-invalid", "true");
  else entry.input.removeAttribute("aria-invalid");
  entry.input.setAttribute("aria-describedby", error ? `${entry.hint.id} ${entry.error.id}` : entry.hint.id);
}

byId("env-form").addEventListener("input", (event) => {
  const entry = session?.fields.get(event.target.name);
  if (!entry || session.saving) return;
  if (event.target.name === "BEDROCK_AI_PROVIDER") updateModelChoices(session);
  fieldError(entry);
  updateEnvToolbar(session);
});

byId("env-reset").addEventListener("click", () => {
  if (!session || session.saving) return;
  for (const entry of session.fields.values()) {
    entry.input.value = entry.original;
    fieldError(entry);
  }
  updateModelChoices(session);
  updateEnvToolbar(session, "Modifications annulées.");
});

byId("env-retry").addEventListener("click", () => { if (session) loadEnv(session); });
byId("env-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const activeSession = session;
  if (!activeSession || activeSession.saving || activeSession.aiModelSaving) return;
  const changes = dirtyFields(activeSession);
  if (!changes.length) return;
  activeSession.saving = true;
  fillAiModels(activeSession);
  updateEnvToolbar(activeSession, "Enregistrement en cours…");
  for (const { input } of activeSession.fields.values()) input.disabled = true;
  let saved = 0;
  let failed;
  let restartRequired = false;
  await withBusy(byId("env-save"), async () => {
    for (const { key, value, entry } of changes) {
      if (session !== activeSession) return;
      try {
        const result = await request("/api/env", { key, value });
        if (session !== activeSession) return;
        entry.original = entry.secret ? "" : value;
        entry.input.value = entry.original;
        if (entry.secret) entry.input.placeholder = "Déjà renseigné";
        fieldError(entry);
        restartRequired ||= result?.restartRequired;
        saved += 1;
      } catch (error) {
        handleSessionError(activeSession, error, (detail) => { failed = { entry, detail }; });
        break;
      }
    }
  });
  if (session !== activeSession) return;
  activeSession.saving = false;
  for (const { input } of activeSession.fields.values()) input.disabled = false;
  fillAiModels(activeSession);
  if (failed) {
    fieldError(failed.entry, failed.detail);
    const pending = changes.length - saved;
    const tally = saved ? `${saved}/${changes.length} enregistré(s). ` : "";
    updateEnvToolbar(activeSession, `${tally}Échec : ${pending} modification(s) non enregistrée(s).`, "bad");
    if (activeView === "configuration") {
      failed.entry.field.closest("details").open = true;
      failed.entry.input.focus({ preventScroll: true });
      failed.entry.field.scrollIntoView({ block: "nearest" });
    }
  } else {
    updateEnvToolbar(activeSession, restartRequired ? "Enregistré. Relance le panneau pour appliquer les changements." : "Enregistré.", "ok");
  }
});

byId("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = byId("login-button");
  if (button.disabled) return;
  const input = byId("token-input");
  const token = input.value.trim();
  if (!token) {
    loginMessage("Saisis le jeton AFK_TOKEN.", "bad");
    input.focus();
    return;
  }
  input.readOnly = true;
  // Readonly fields cannot trigger native validation issues while the request is pending.
  let authenticated = false;
  await withBusy(button, async () => {
    try {
      await request("/api/auth/login", { token });
      authenticated = true;
    } catch (error) {
      loginMessage(error.status === 401 ? "Jeton invalide. Vérifie AFK_TOKEN." : errorText(error), "bad");
    }
  });
  input.readOnly = false;
  if (authenticated) {
    input.value = "";
    loginMessage("");
    showDashboard(null, true);
  } else input.focus();
});
byId("token-input").addEventListener("input", () => loginMessage(""));

byId("logout-button").addEventListener("click", async (event) => {
  const activeSession = session;
  const button = event.currentTarget;
  await withBusy(button, async () => {
    try {
      await request("/api/auth/logout", {});
      if (session === activeSession) showLogin("Tu es déconnecté.");
    } catch (error) {
      handleSessionError(activeSession, error, (detail) => message("session-message", detail, "bad"));
    }
  });
});

const connectionSignal = document.querySelector(".connection-signal");
let connectionCueTimer;

function clearConnectionCue() {
  clearTimeout(connectionCueTimer);
  delete connectionSignal.dataset.motion;
}

function playConnectionCue(command) {
  clearConnectionCue();
  // Commit the reset so a rapid repeat can replay the same CSS animation.
  void getComputedStyle(connectionSignal).animationName;
  connectionSignal.dataset.motion = command;
  // Also clear when the browser skips the animation (reduced motion or a hidden view).
  connectionCueTimer = setTimeout(clearConnectionCue, 850);
}
connectionSignal.addEventListener("animationend", clearConnectionCue);

byId("refresh-button").addEventListener("click", (event) => withBusy(event.currentTarget, async () => refresh()));
commandButtons.forEach((button) => button.addEventListener("click", async () => {
  const activeSession = session;
  if (!activeSession || activeSession.command) return;
  const command = button.dataset.command;
  const [waiting, success] = commands[command];
  const restoreFocus = document.activeElement === button;
  activeSession.command = command;
  renderStatus();
  message("action-message", waiting, "pending");
  playConnectionCue(command);
  try {
    await request(`/api/bot/${command}`, {});
    if (session !== activeSession) return;
    await activeSession.statusRequest;
    if (session !== activeSession) return;
    await loadStatus(activeSession);
    if (session === activeSession) message("action-message", success, "ok");
  } catch (error) {
    if (session === activeSession) clearConnectionCue();
    handleSessionError(activeSession, error, (detail) => message("action-message", detail, "bad"));
  } finally {
    if (session === activeSession) {
      activeSession.command = null;
      renderStatus();
      if (restoreFocus && activeView === "apercu" && document.activeElement === document.body) {
        const next = [...commandButtons].find((item) => !item.disabled && !item.hidden);
        (next ?? byId("overview-title")).focus({ preventScroll: true });
      }
    }
  }
}));

byId("log-output").addEventListener("scroll", (event) => {
  event.currentTarget.dataset.overflow = String(event.currentTarget.scrollTop > 0);
});
window.addEventListener("hashchange", () => showView(true));
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
byId("retry-session").addEventListener("click", checkSession);
checkSession();
