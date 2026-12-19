const path = require('node:path');
const fs = require('node:fs');
const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const { Worker } = require('node:worker_threads');
const express = require('express');
const { loadChatConfig, createChat } = require('./bedrock-ai');
const home = path.resolve(process.env.AFK_HOME || __dirname);
// .env edited via `afk env` is authoritative: ignore generic shell variables
// such as PORT or USERNAME that would otherwise shadow the bot's settings.
const { parsed } = require('dotenv').config({ path: path.join(home, '.env'), override: true });
const minecraftEnv = parsed || process.env;

function choice(key, fallback, allowed) {
  const value = minecraftEnv[key]?.trim() || fallback;
  if (!allowed.includes(value)) throw new Error(`${key} doit être ${allowed.join(' ou ')}`);
  return value;
}
const edition = choice('EDITION', 'java', ['java', 'bedrock']);

function integer(key, fallback, min, max, env = process.env) {
  const value = env[key] || String(fallback);
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min || n > max) {
    throw new Error(`${key} doit être un entier entre ${min} et ${max}`);
  }
  return n;
}

const bedrockAuth = choice('BEDROCK_AUTH', 'microsoft', ['microsoft', 'offline']);
const chatConfig = loadChatConfig(edition, minecraftEnv);
const defaultPort = edition === 'bedrock' ? 19132 : 25565;
if (edition === 'bedrock' && bedrockAuth === 'microsoft') process.umask(process.umask() | 0o077);

const config = {
  edition,
  bedrockAuth,
  host: minecraftEnv.HOST?.trim() || '',
  port: integer('PORT', defaultPort, 1, 65535, minecraftEnv),
  username: minecraftEnv.USERNAME || 'AFK_Bot',
  version: minecraftEnv.VERSION?.trim() || false,
  afkIntervalMs: integer('AFK_INTERVAL_MS', 10000, 1, 2147483647, minecraftEnv),
  afkJumpDurationMs: integer('AFK_JUMP_DURATION_MS', 500, 1, 2147483647, minecraftEnv),
  reconnectEnabled: minecraftEnv.RECONNECT_ENABLED !== 'false',
  reconnectBaseDelayMs: integer('RECONNECT_BASE_DELAY_MS', 5000, 1, 2147483647, minecraftEnv),
  reconnectMaxDelayMs: integer('RECONNECT_MAX_DELAY_MS', 60000, 1, 2147483647, minecraftEnv),
  reconnectMaxAttempts: integer('RECONNECT_MAX_ATTEMPTS', 0, 0, 2147483647, minecraftEnv),
};
const httpPort = integer('HTTP_PORT', 3000, 1, 65535);
const configured = Boolean(config.host && config.host !== 'your-server.aternos.me');
const token = process.env.AFK_TOKEN || '';
const digest = (value) => createHash('sha256').update(value).digest();
const tokenDigest = digest(token);
const lines = [];
function log(message) {
  const line = `${new Date().toISOString()} ${String(message).replace(/[\r\n\x1b]/g, ' ').slice(0, 1000)}`;
  lines.push(line);
  if (lines.length > 200) lines.shift();
  console.log(line);
}

let bot = null;
let bedrockWorker = null;
let chatAbort = null;
const bedrockChat = chatConfig.state === 'enabled' ? createChat(chatConfig, log) : null;
let aiUnsupportedVersion = false;
function currentAiState() {
  if (!bedrockChat) return chatConfig.state;
  if (state !== 'connected') return 'waiting';
  return aiUnsupportedVersion ? 'unsupported' : 'enabled';
}
let state = 'stopped';
let desired = false;
let shuttingDown = false;
let reconnectAttempts = 0;
let lastError = null;
let reconnectTimer, jumpTimer, jumpEndTimer, stopTimer;
function clearJump() {
  clearInterval(jumpTimer);
  clearTimeout(jumpEndTimer);
}
function scheduleReconnect() {
  if (!desired || !config.reconnectEnabled ||
      (config.reconnectMaxAttempts && reconnectAttempts >= config.reconnectMaxAttempts)) {
    state = 'disconnected';
    return;
  }
  const delay = Math.min(config.reconnectBaseDelayMs * 1.5 ** reconnectAttempts, config.reconnectMaxDelayMs);
  reconnectAttempts++;
  state = 'reconnecting';
  log(`Reconnexion ${reconnectAttempts} dans ${Math.round(delay)} ms`);
  reconnectTimer = setTimeout(connect, delay);
}
function connect() {
  if (!desired || bot || bedrockWorker || shuttingDown) return;
  lastError = null;
  if (config.edition === 'bedrock') connectBedrock();
  else connectJava();
}
function connectJava() {
  state = 'connecting';
  log(`Connexion de ${config.username} vers ${config.host}:${config.port}`);
  let current;
  try {
    current = require('mineflayer').createBot({
      host: config.host, port: config.port, username: config.username, version: config.version,
    });
  } catch (error) {
    log(`Connexion impossible : ${error.message}`);
    scheduleReconnect();
    return;
  }
  bot = current;
  current.on('spawn', () => {
    if (bot !== current || state === 'stopping') return;
    state = 'connected';
    reconnectAttempts = 0;
    log('Bot connecté');
    clearJump();
    jumpTimer = setInterval(() => {
      if (!current.entity) return;
      current.setControlState('jump', true);
      jumpEndTimer = setTimeout(() => current.setControlState('jump', false), config.afkJumpDurationMs);
    }, config.afkIntervalMs);
  });
  current.on('error', (error) => { if (bot === current) log(`Erreur Minecraft : ${error.message}`); });
  current.on('kicked', (reason) => { if (bot === current) log(`Expulsé : ${reason}`); });
  current.once('end', (reason) => {
    if (bot !== current) return;
    const wasStopping = state === 'stopping';
    clearJump();
    clearTimeout(stopTimer);
    bot = null;
    log(`Déconnecté : ${reason}`);
    if (wasStopping) {
      state = 'stopped';
      if (desired) setImmediate(connect);
    } else {
      scheduleReconnect();
    }
  });
}
function connectBedrock() {
  state = 'connecting';
  log(`Connexion Bedrock de ${config.username} vers ${config.host}:${config.port} (UDP)`);
  let worker;
  try {
    const workerEnv = { ...process.env };
    for (const secret of ['AFK_TOKEN', 'GEMINI_API_KEY', 'NVIDIA_API_KEY', 'BEDROCK_AI_PROMPT']) delete workerEnv[secret];
    worker = new Worker(path.join(__dirname, 'bedrock-worker.js'), {
      workerData: { config, home, chat: Boolean(bedrockChat) },
      env: workerEnv,
      stdout: true,
      stderr: true,
    });
  } catch (error) {
    log(`Connexion Bedrock impossible : ${error.message}`);
    scheduleReconnect();
    return;
  }
  bedrockWorker = worker;
  const sessionAbort = new AbortController();
  chatAbort = sessionAbort;
  // Keep Bedrock dependency output out of the daemon log and dashboard.
  worker.stdout.on('data', () => {});
  worker.stderr.on('data', () => {});
  let outcome;
  worker.on('message', (message) => {
    if (bedrockWorker !== worker) return;
    if (message?.type === 'spawn') {
      if (state === 'stopping') return;
      state = 'connected';
      reconnectAttempts = 0;
      lastError = null;
      log(`Bot Bedrock connecté (version ${message.version})`);
      aiUnsupportedVersion = Boolean(message.chatUnsupported);
      if (aiUnsupportedVersion) log('Chat IA inactif : seule la version Bedrock 1.20.80 est prise en charge pour le moment.');
    } else if (message?.type === 'chat') {
      if (!bedrockChat || state !== 'connected') return;
      bedrockChat.receive(message.player, message.message, (reply) => {
        if (bedrockWorker !== worker || state !== 'connected') return false;
        try {
          worker.postMessage({ type: 'say', message: reply });
          return true;
        } catch {
          return false;
        }
      }, sessionAbort.signal);
    } else if (message?.type === 'end') {
      outcome = message;
    }
  });
  worker.on('error', () => {
    outcome ??= { message: 'Erreur du client Bedrock.', permanent: true };
  });
  // Wait for RakNet cleanup before starting another connection.
  worker.once('exit', () => finishBedrock(worker, outcome?.message || 'Connexion Bedrock fermée.', outcome?.permanent));
}
function finishBedrock(worker, message, permanent) {
  if (bedrockWorker !== worker) return;
  const wasStopping = state === 'stopping';
  clearTimeout(stopTimer);
  chatAbort?.abort();
  chatAbort = null;
  aiUnsupportedVersion = false;
  bedrockWorker = null;
  if (message) log(message);
  if (permanent && !wasStopping) lastError = message || 'Erreur Bedrock';
  if (wasStopping) {
    state = 'stopped';
    if (desired) setImmediate(connect);
  } else if (permanent) {
    desired = false;
    state = 'disconnected';
  } else {
    scheduleReconnect();
  }
}
function stop(restart = false) {
  desired = restart;
  clearTimeout(reconnectTimer);
  clearJump();
  reconnectAttempts = 0;
  if (state === 'stopping') return;
  if (!bot && !bedrockWorker) {
    state = 'stopped';
    if (restart) setImmediate(connect);
    return;
  }
  state = 'stopping';
  const currentBot = bot;
  const currentWorker = bedrockWorker;
  stopTimer = setTimeout(() => {
    if (currentBot ? bot !== currentBot : bedrockWorker !== currentWorker) return;
    // Do not open a second connection if the old one hasn't ended.
    desired = false;
    log('Arrêt en attente : la connexion Minecraft ne répond pas');
  }, 4000).unref();
  if (currentBot) currentBot.quit('Arrêt demandé');
  if (currentWorker) {
    chatAbort?.abort();
    try {
      currentWorker.postMessage({ type: 'stop' });
    } catch {}
  }
}

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  const authorities = [`localhost:${httpPort}`, `127.0.0.1:${httpPort}`];
  if (httpPort === 80) authorities.push('localhost', '127.0.0.1');
  if (!authorities.includes(req.get('host'))) return res.sendStatus(403);
  res.set({
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  });
  if (req.method === 'POST' && (req.get('X-AFK-Request') !== '1' || !req.is('application/json'))) {
    return res.status(403).json({ error: 'Requête refusée' });
  }
  next();
});
app.use(express.json({ limit: '2kb' }));
const dashboard = path.join(__dirname, 'dashboard');
app.get('/favicon.ico', (_req, res) => res.sendStatus(204));
app.use(express.static(dashboard, { maxAge: 0, cacheControl: false }));
const health = () => ({
  status: 'ok', edition: config.edition, bot: state, aiState: currentAiState(),
  aiProvider: chatConfig.provider || null,
  uptimeSeconds: Math.floor(process.uptime()), pid: process.pid,
});
app.get('/health', (_req, res) => res.json(health()));

const sessions = new Map();
const sessionDuration = 8 * 60 * 60 * 1000;
const cookieOptions = { httpOnly: true, sameSite: 'strict', path: '/' };
let failedLogins = [];
app.post('/api/auth/login', (req, res) => {
  if (token.length < 32) return res.status(503).json({ error: 'Configure AFK_TOKEN (32 caractères minimum), puis relance le panneau.' });
  const now = Date.now();
  failedLogins = failedLogins.filter((ts) => now - ts < 60_000);
  if (failedLogins.length >= 8) return res.status(429).json({ error: 'Trop de tentatives. Réessaie dans une minute.' });
  if (typeof req.body?.token !== 'string' || !timingSafeEqual(digest(req.body.token), tokenDigest)) {
    failedLogins.push(now);
    return res.status(401).json({ error: 'Jeton invalide' });
  }
  for (const [id, expiry] of sessions) if (expiry <= now) sessions.delete(id);
  if (sessions.size >= 64) sessions.delete(sessions.keys().next().value);
  const id = randomBytes(32).toString('hex');
  sessions.set(id, now + sessionDuration);
  res.cookie('afk_session', id, { ...cookieOptions, maxAge: sessionDuration }).json({ ok: true });
});
app.use('/api', (req, res, next) => {
  const id = /(?:^|;\s*)afk_session=([a-f0-9]{64})(?:;|$)/.exec(req.get('cookie') || '')?.[1];
  if (!id || !(sessions.get(id) > Date.now())) return res.status(401).json({ error: 'Connexion requise' });
  req.afkSession = id;
  next();
});
app.post('/api/auth/logout', (req, res) => {
  sessions.delete(req.afkSession);
  res.clearCookie('afk_session', cookieOptions).json({ ok: true });
});
app.get('/api/status', (_req, res) => {
  const { rss, heapUsed } = process.memoryUsage();
  res.json({
    ...health(), state, rssBytes: rss, heapUsedBytes: heapUsed, reconnectAttempts, configured,
    config: { ...config, aiState: currentAiState(), aiProvider: chatConfig.provider || null }, lastError,
  });
});
app.get('/api/logs', (_req, res) => res.json({ lines }));

app.get('/api/env', (_req, res) => {
  const envFile = path.join(__dirname, '.env');
  let envContent = '';
  try {
    envContent = fs.readFileSync(envFile, 'utf8');
  } catch {
    return res.status(500).json({ error: 'Impossible de lire .env' });
  }
  const env = {};
  for (const line of envContent.split('\n')) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m) env[m[1]] = m[2];
  }
  res.json({ env });
});

app.post('/api/env', (req, res) => {
  const updates = req.body || {};
  const envFile = path.join(__dirname, '.env');
  let envContent = '';
  try {
    envContent = fs.readFileSync(envFile, 'utf8');
  } catch {
    return res.status(500).json({ error: 'Impossible de lire .env' });
  }
  let updated = envContent;
  for (const [key, value] of Object.entries(updates)) {
    const escaped = String(value).replace(/\\/g, '\\\\').replace(/\n/g, '\\n');
    if (new RegExp(`^${key}=`, 'm').test(updated)) {
      updated = updated.replace(new RegExp(`^${key}=.*$`, 'm'), `${key}=${escaped}`);
    } else {
      updated += `\n${key}=${escaped}`;
    }
  }
  try {
    fs.writeFileSync(envFile, updated, 'utf8');
    // Recharger dotenv pour les prochains démarrages
    require('dotenv').config({ path: envFile, override: true });
    res.json({ ok: true, message: 'Configuration enregistrée. Redémarre le bot (afk restart).' });
  } catch (e) {
    res.status(500).json({ error: 'Impossible d\'écrire .env' });
  }
});

app.post('/api/bot/:action', (req, res) => {
  const action = req.params.action;
  if (!['start', 'stop', 'restart'].includes(action)) return res.sendStatus(404);
  if (action !== 'stop' && !configured) return res.status(409).json({ error: 'Renseigne HOST dans .env, puis relance le panneau.' });
  if (shuttingDown || (state === 'stopping' && action !== 'stop')) return res.status(409).json({ error: 'Un arrêt est en cours.' });
  if (action === 'start') {
    if (!bot && !bedrockWorker && state !== 'reconnecting') {
      desired = true;
      reconnectAttempts = 0;
      connect();
    }
  } else stop(action === 'restart');
  res.json({ ok: true });
});
app.post('/api/ai/model', (req, res) => {
  const { model } = req.body;
  if (!model) return res.status(400).json({ error: 'Modèle requis' });
  const envFile = path.join(__dirname, '.env');
  let envContent = '';
  try {
    envContent = fs.readFileSync(envFile, 'utf8');
  } catch {
    return res.status(500).json({ error: 'Impossible de lire .env' });
  }
  // Mise à jour ou ajout de BEDROCK_AI_MODEL
  const updated = envContent.replace(/^BEDROCK_AI_MODEL=.*/m, `BEDROCK_AI_MODEL=${model.trim()}`) || envContent + `\nBEDROCK_AI_MODEL=${model.trim()}`;
  try {
    fs.writeFileSync(envFile, updated, 'utf8');
    // Mise à jour en mémoire pour que le bot prenne effet immédiatement
    process.env.BEDROCK_AI_MODEL = model.trim();
    // Note : un redémarrage complet ('afk restart') est recommandé pour que tous les workers prennent effet
    res.json({ ok: true, message: 'Modèle mis à jour. Redémarre le bot avec « afk restart » pour prendre effet.' });
  } catch (e) {
    res.status(500).json({ error: 'Impossible d’écrire .env' });
  }
});
app.use((error, _req, res, _next) => {
  const status = error.status === 413 ? 413 : error.status === 400 ? 400 : 500;
  res.status(status).json({ error: status === 500 ? 'Erreur interne' : 'Corps de requête invalide' });
});

const server = app.listen(httpPort, '127.0.0.1', () => {
  log(`Panneau : http://127.0.0.1:${httpPort}`);
  if (chatConfig.state === 'misconfigured') log('Chat IA désactivé : configuration incomplète ou invalide (le bot reste en mode AFK).');
  if (token.length < 32) log('Panneau verrouillé : AFK_TOKEN manquant ou trop court');
  if (configured && process.env.AFK_AUTOSTART !== 'false') {
    desired = true;
    connect();
  }
});
server.on('error', (err) => { log(`Impossible de démarrer le panneau : ${err.message}`); process.exitCode = 1; });
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  bedrockChat?.close();
  stop();
  server.close();
  setTimeout(() => process.exit(1), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
