const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const dgram = require('node:dgram');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const { loadProtocol } = require('../bedrock-runtime');
const { loadChatConfig, createChat } = require('../bedrock-ai');

const host = '127.0.0.1';
const root = path.resolve(__dirname, '..');
const run = promisify(execFile);

async function freePort(udp = false) {
  const socket = udp ? dgram.createSocket('udp4') : net.createServer();
  await new Promise((resolve, reject) => {
    socket.once('error', reject);
    if (udp) socket.bind(0, host, resolve);
    else socket.listen(0, host, resolve);
  });
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port;
}

async function fixture(t, values, extraEnv, fetchMock) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'afk-test-'));
  const port = await freePort();
  const token = randomBytes(32).toString('hex');
  const env = { ...process.env, PORT: '8080', USERNAME: 'ambient', AFK_HOME: home, AFK_AUTOSTART: 'true', ...extraEnv };
  if (fetchMock) {
    const preload = path.join(home, 'mock-fetch.cjs');
    await fs.writeFile(preload, `globalThis.fetch = ${fetchMock};\n`);
    env.NODE_OPTIONS = `--require=${preload}`;
  }
  const afk = async (...args) => (await run('bash', [path.join(root, 'afk.sh'), ...args], { env, timeout: 20_000 })).stdout;
  t.after(async () => {
    try { await afk('stop'); }
    finally { await fs.rm(home, { recursive: true, force: true }); }
  });
  const config = { HOST: host, HTTP_PORT: port, AFK_TOKEN: token, RECONNECT_BASE_DELAY_MS: 200, ...values };
  await fs.writeFile(path.join(home, '.env'), Object.entries(config).map(([k, v]) => `${k}=${v}`).join('\n'), { mode: 0o600 });
  const headers = { 'X-AFK-Request': '1', 'Content-Type': 'application/json', Connection: 'close' };
  let cookie;
  async function request(endpoint, body) {
    const response = await fetch(`http://${host}:${port}/api/${endpoint}`, {
      headers: { ...headers, ...(cookie && { Cookie: cookie }) },
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(3000),
    });
    assert.equal(response.status, 200);
    if (endpoint === 'auth/login') cookie = response.headers.get('set-cookie').split(';')[0];
    return response.json();
  }
  const login = () => request('auth/login', { token });
  async function waitState(wanted, ready = () => true) {
    let status;
    for (let i = 0; i < 100; i++) {
      status = await request('status');
      if (status.state === wanted && ready()) return status;
      await delay(100);
    }
    assert.fail(`État attendu : ${wanted} ; obtenu : ${status.state} (${status.lastError || 'sans détail'})`);
  }
  return { afk, home, request, login, waitState };
}

test('Java reste le défaut ; PORT et USERNAME ambiants sont ignorés', async t => {
  const app = await fixture(t, { BEDROCK_AI_ENABLED: 'true', BEDROCK_AI_ALLOW_ALL: 'true', GEMINI_API_KEY: 'synthetic-java-key' }, { AFK_AUTOSTART: 'false' });
  await app.afk('start');
  await app.login();
  const { config } = await app.waitState('stopped');
  assert.equal(config.edition, 'java');
  assert.equal(config.port, 25565);
  assert.equal(config.username, 'AFK_Bot');
  assert.equal(config.aiState, 'disabled');
  assert.doesNotMatch(await app.afk('status'), /chat IA|synthetic-java-key/);
});

const bedrock = { EDITION: 'bedrock' };
const offline = { ...bedrock, BEDROCK_AUTH: 'offline' };
const nativeOnly = { skip: process.platform !== 'linux' || process.arch !== 'x64' };

test('Bedrock 1.20.80 : détection, arrêt, redémarrage et reconnexion', nativeOnly, async t => {
  const port = await freePort(true);
  const { Server } = loadProtocol();
  const server = new Server({ host, port, offline: true, version: '1.20.80' });
  await server.listen();
  t.after(() => server.close());
  let joins = 0;
  let player;
  server.on('connect', client => client.once('join', () => {
    player = client;
    joins++;
    client.write('play_status', { status: 'player_spawn' });
  }));
  const app = await fixture(t, { ...offline, PORT: port });
  await app.afk('start');
  await app.login();
  const { config } = await app.waitState('connected', () => joins === 1);
  assert.equal(config.edition, 'bedrock');
  assert.equal(config.bedrockAuth, 'offline');
  await app.request('bot/stop', {});
  await app.waitState('stopped');
  await app.request('bot/start', {});
  await app.waitState('connected', () => joins === 2);
  await app.request('bot/restart', {});
  await app.waitState('connected', () => joins === 3);
  player.disconnect('Redémarrage serveur');
  await app.waitState('connected', () => joins === 4);
  await app.afk('env', 'set', 'VERSION', '1.20.80.02');
  await app.afk('restart');
  await app.login();
  await app.waitState('connected', () => joins === 5);
});

test('Version non prise en charge : le bot ne planifie aucune reconnexion', nativeOnly, async t => {
  const app = await fixture(t, { ...offline, VERSION: '9.99.99' });
  await app.afk('start');
  await app.login();
  const status = await app.waitState('disconnected');
  assert.match(status.lastError, /Version Bedrock non prise en charge/);
  assert.equal(status.reconnectAttempts, 0);
});

test('Ping sans réponse : erreur de détection sans boucle de reconnexion', nativeOnly, async t => {
  const app = await fixture(t, { ...offline, PORT: await freePort(true) });
  await app.afk('start');
  await app.login();
  const status = await app.waitState('disconnected');
  assert.match(status.lastError, /Version Bedrock indétectable/);
  assert.equal(status.reconnectAttempts, 0);
});

test('Sans session Microsoft : invitation à afk auth, sans code ni fallback', nativeOnly, async t => {
  const app = await fixture(t, { ...bedrock, VERSION: '1.20.80' });
  await app.afk('start');
  await app.login();
  const status = await app.waitState('disconnected');
  assert.equal(status.config.port, 19132);
  assert.equal(status.config.bedrockAuth, 'microsoft');
  assert.equal(status.reconnectAttempts, 0);
  assert.match(status.lastError, /afk auth/);
  const logs = await app.request('logs');
  const diskLogs = await fs.readFile(path.join(app.home, 'data/afk.log'), 'utf8');
  assert.doesNotMatch(`${logs.lines.join('\n')}\n${diskLogs}`, /microsoft\.com\/link|device_code|user_code/i);
  const folder = path.join(app.home, 'data/bedrock-auth');
  assert.equal((await fs.stat(folder)).mode & 0o777, 0o700);
  for (const name of await fs.readdir(folder)) assert.equal((await fs.stat(path.join(folder, name))).mode & 0o777, 0o600);
  await assert.rejects(app.afk('auth'), /terminal interactif/);
});

async function chatServer(t, version = '1.20.80') {
  const port = await freePort(true);
  const { Server } = loadProtocol();
  const server = new Server({ host, port, offline: true, version });
  await server.listen();
  t.after(() => server.close());
  let peer;
  const replies = [];
  server.on('connect', client => client.once('join', () => {
    peer = client;
    client.on('text', packet => replies.push(packet));
    client.write('play_status', { status: 'player_spawn' });
  }));
  return {
    port,
    replies,
    send(source_name, message, type = 'chat') {
      peer.write('text', { type, source_name, message, needs_translation: false, xuid: '', platform_chat_id: '' });
    },
  };
}

async function waitFor(predicate, description) {
  for (let i = 0; i < 50; i++) {
    const result = await predicate();
    if (result) return result;
    await delay(100);
  }
  assert.fail(description);
}

const geminiConfig = {
  ...offline, VERSION: '1.20.80', BEDROCK_AI_ENABLED: 'true', BEDROCK_AI_PROVIDER: 'gemini',
  BEDROCK_AI_PLAYERS: 'Alice', BEDROCK_AI_MODEL: 'gemini-test', GEMINI_API_KEY: 'synthetic-gemini-key',
};

const geminiMock = async (url, { headers, body }) => {
  const fs = require('node:fs');
  const path = require('node:path');
  if (process.env.AFK_HOME) fs.appendFileSync(path.join(process.env.AFK_HOME, 'fetch-urls.log'), `${url}\n`);
  if (url !== 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent' ||
      headers['x-goog-api-key'] !== 'synthetic-gemini-key') throw new Error('Appel Gemini inattendu');
  const data = JSON.parse(body);
  const text = data.contents.at(-1).parts[0].text;
  return Response.json({ candidates: [{ content: { parts: [{ text: `Une réponse pour ${text}.` }] } }] });
};

test('Bedrock .ia : seul un joueur autorisé déclenche une réponse publique Gemini', nativeOnly, async t => {
  const server = await chatServer(t);
  const app = await fixture(t, { ...geminiConfig, PORT: server.port }, {}, geminiMock);
  await app.afk('start');
  await app.login();
  await app.waitState('connected');
  server.send('Alice', '!ia ancien préfixe');
  server.send('Bob', '.ia question non autorisée');
  server.send('Alice', '.ia message privé', 'whisper');
  server.send('Alice', '.ia');
  server.send('Alice', '.ia bouclier');
  await waitFor(() => server.replies.length, 'Aucune réponse Bedrock au message .ia');
  assert.deepEqual(server.replies.map(({ type, message }) => [type, message]), [['chat', 'Une réponse pour bouclier.']]);
  const fetchUrls = (await fs.readFile(path.join(app.home, 'fetch-urls.log'), 'utf8')).trim().split('\n');
  assert.deepEqual(fetchUrls, ['https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent']);
  await app.request('bot/stop', {});
  assert.equal((await app.waitState('stopped')).config.aiState, 'waiting');
  assert.match(await app.afk('status'), /chat IA\s*:\s*en attente de connexion Bedrock · Gemini/);
});

const nvidiaMock = async (url, { headers, body }) => {
  const fs = require('node:fs');
  const path = require('node:path');
  if (process.env.AFK_HOME) fs.appendFileSync(path.join(process.env.AFK_HOME, 'fetch-urls.log'), `${url}\n`);
  if (url !== 'https://integrate.api.nvidia.com/v1/chat/completions' ||
      headers.Authorization !== 'Bearer synthetic-nvidia-key') throw new Error('Appel NVIDIA inattendu');
  const data = JSON.parse(body);
  if (data.model !== 'meta/llama-3.1-8b-instruct' || data.stream !== false) throw new Error('Paramètres NVIDIA invalides');
  if (data.messages[0]?.role !== 'system') throw new Error('Prompt système manquant');
  const text = data.messages.at(-1).content;
  if (text.includes('auto-message')) throw new Error('Le bot a répondu à son propre message');
  if (text.includes('quota')) return new Response('rate limited', { status: 429 });
  if (data.messages[0].content !== 'Prompt perso secret') throw new Error('Prompt perso non transmis');
  return Response.json({ choices: [{ message: { content: `§aRéponse§\n${'é'.repeat(200)} secret-answer` } }] });
};

test('Bedrock .ia NVIDIA : accès libre, troncature 180 car., aucune fuite dans les logs ni l’API', nativeOnly, async t => {
  const server = await chatServer(t);
  const app = await fixture(t, {
    ...offline, PORT: server.port, VERSION: '1.20.80',
    BEDROCK_AI_ENABLED: 'true', BEDROCK_AI_PROVIDER: 'nvidia', BEDROCK_AI_ALLOW_ALL: 'true',
    BEDROCK_AI_PROMPT: 'Prompt perso secret', NVIDIA_API_KEY: 'synthetic-nvidia-key', GEMINI_API_KEY: 'synthetic-gemini-unused',
  }, {}, nvidiaMock);
  await app.afk('start');
  await app.login();
  const status = await app.waitState('connected');
  assert.equal(status.config.aiState, 'enabled');
  assert.equal(status.config.aiProvider, 'nvidia');
  const cliStatus = await app.afk('status');
  assert.match(cliStatus, /chat IA\s*:\s*activé · NVIDIA NIM/);
  const list = await app.afk('env', 'list');
  assert.match(list, /GEMINI_API_KEY.*synthetic-gemini-unused/);
  assert.match(list, /NVIDIA_API_KEY.*synthetic-nvidia-key/);
  assert.equal((await app.afk('env', 'get', 'NVIDIA_API_KEY')).trim(), 'synthetic-nvidia-key');
  assert.doesNotMatch(cliStatus, /synthetic-nvidia-key|synthetic-gemini-unused|[a-f0-9]{64}\b/);
  server.send('afk_bot', '.ia auto-message ignoré');
  server.send('Charlie', '.ia secret-question');
  await waitFor(() => server.replies.length, 'Aucune réponse NVIDIA');
  const [reply] = server.replies;
  assert.equal(reply.type, 'chat');
  assert.equal(Array.from(reply.message).length, 180);
  assert.doesNotMatch(reply.message, /§|\n/);
  assert.match(reply.message, /^Réponse é+$/);
  const logs = await app.request('logs');
  const diskLogs = await fs.readFile(path.join(app.home, 'data/afk.log'), 'utf8');
  const exposed = `${JSON.stringify(status)}\n${logs.lines.join('\n')}\n${diskLogs}`;
  assert.doesNotMatch(exposed, /synthetic-nvidia-key|synthetic-gemini-unused|Prompt perso secret|secret-question|secret-answer/);
});

test('Bedrock .ia erreur fournisseur : réponse neutre, aucune bascule vers l’autre fournisseur', nativeOnly, async t => {
  const server = await chatServer(t);
  const app = await fixture(t, {
    ...offline, PORT: server.port, VERSION: '1.20.80',
    BEDROCK_AI_ENABLED: 'true', BEDROCK_AI_PROVIDER: 'nvidia', BEDROCK_AI_PLAYERS: 'Alice',
    NVIDIA_API_KEY: 'synthetic-nvidia-key', GEMINI_API_KEY: 'synthetic-gemini-unused',
  }, {}, nvidiaMock);
  await app.afk('start');
  await app.login();
  await app.waitState('connected');
  server.send('Alice', '.ia quota');
  await waitFor(() => server.replies.length, 'Aucune réponse d’erreur neutre');
  assert.equal(server.replies[0].message, 'Le chat IA est temporairement indisponible.');
  const diskLogs = await fs.readFile(path.join(app.home, 'data/afk.log'), 'utf8');
  const fetchUrls = (await fs.readFile(path.join(app.home, 'fetch-urls.log'), 'utf8')).trim().split('\n');
  assert.deepEqual(fetchUrls, ['https://integrate.api.nvidia.com/v1/chat/completions']);
  assert.match(diskLogs, /Chat IA : requête échouée/);
  assert.doesNotMatch(diskLogs, /synthetic-nvidia-key|synthetic-gemini-unused|rate limited/);
});

test('Bedrock .ia version non prise en charge : état explicite, aucune réponse', nativeOnly, async t => {
  const server = await chatServer(t, '1.20.71');
  const app = await fixture(t, { ...geminiConfig, PORT: server.port, VERSION: '1.20.71' }, {}, geminiMock);
  await app.afk('start');
  await app.login();
  const status = await app.waitState('connected');
  assert.equal(status.config.aiState, 'unsupported');
  assert.equal(status.config.aiProvider, 'gemini');
  assert.match(await app.afk('status'), /chat IA\s*:\s*version non prise en charge.*Gemini/);
  server.send('Alice', '.ia question ignorée');
  await delay(1200);
  assert.equal(server.replies.length, 0);
  assert.doesNotMatch(await app.afk('status'), /synthetic-gemini-key/);
});

test('Chat IA désactivé ou incomplet : le bot AFK reste connecté et rien ne fuit', nativeOnly, async t => {
  const server = await chatServer(t);
  const app = await fixture(t, {
    ...offline, PORT: server.port, VERSION: '1.20.80', BEDROCK_AI_ENABLED: 'true',
    BEDROCK_AI_PLAYERS: 'Alice',
  }, {}, geminiMock);
  await app.afk('start');
  await app.login();
  let status = await app.waitState('connected');
  assert.equal(status.config.aiState, 'misconfigured');
  assert.equal(status.config.aiProvider, 'gemini');
  assert.match(await app.afk('status'), /chat IA\s*:\s*configuration IA incomplète/);
  assert.doesNotMatch(await app.afk('status'), /synthetic-gemini-key|Alice/);
  server.send('Alice', '.ia sans modèle ni clé valide');
  await delay(1200);
  assert.equal(server.replies.length, 0);
  await app.afk('env', 'set', 'BEDROCK_AI_ENABLED', 'false');
  await app.afk('restart');
  await app.login();
  status = await app.waitState('connected');
  assert.equal(status.config.aiState, 'disabled');
  assert.match(await app.afk('status'), /chat IA\s*:\s*désactivé/);
});

test('NVIDIA Nemotron Lightning : désactive le raisonnement, garde les autres modèles inchangés et rejette une réponse sans texte final', async t => {
  const lightning = 'nvidia/nemotron-3.5-lightning-30b-a3b';
  let clock = 1_000_000;
  const bodies = [];
  const replies = [];
  const chatFor = (model) => createChat(loadChatConfig('bedrock', {
    BEDROCK_AI_ENABLED: 'true', BEDROCK_AI_PROVIDER: 'nvidia',
    BEDROCK_AI_PLAYERS: 'Alice', BEDROCK_AI_MODEL: model, NVIDIA_API_KEY: 'synthetic-key',
  }), () => {}, () => clock, async (_url, { body }) => {
    const data = JSON.parse(body);
    bodies.push(data);
    // Réel : sans le réglage, tout le budget part en raisonnement et content vaut null.
    if (model === lightning && data.chat_template_kwargs?.enable_thinking === false) {
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Avec un bâton et du bois.', reasoning_content: 'raisonnement privé' } }] });
    }
    return Response.json({ choices: [{ finish_reason: 'length', message: { content: null, reasoning_content: 'raisonnement privé' } }] });
  });
  const signal = new AbortController().signal;
  const lightningChat = chatFor(lightning);
  const llamaChat = chatFor('meta/llama-3.1-8b-instruct');
  t.after(() => { lightningChat.close(); llamaChat.close(); });

  await lightningChat.receive('Alice', '.ia bouclier', (msg) => { replies.push(msg); return true; }, signal);
  assert.deepEqual(bodies[0].chat_template_kwargs, { enable_thinking: false });
  assert.equal(bodies[0].max_tokens, 256);
  assert.equal(replies.at(-1), 'Avec un bâton et du bois.');
  assert.doesNotMatch(replies.at(-1), /raisonnement privé/);

  clock += 60_000;
  await llamaChat.receive('Alice', '.ia bouclier', (msg) => { replies.push(msg); return true; }, signal);
  assert.equal(Object.hasOwn(bodies[1], 'chat_template_kwargs'), false);
  assert.equal(replies.at(-1), 'Le chat IA est temporairement indisponible.');
});

test('Mémoire 5 échanges / 30 min par joueur, anti-spam 15 s & 3/min, blocage / et pensées Gemini', async t => {
  const config = loadChatConfig('bedrock', {
    BEDROCK_AI_ENABLED: 'true', BEDROCK_AI_PROVIDER: 'gemini',
    BEDROCK_AI_PLAYERS: 'Alice, Bob', GEMINI_API_KEY: 'synthetic-key',
  });
  assert.equal(config.state, 'enabled');
  assert.equal(loadChatConfig('java', { BEDROCK_AI_ENABLED: 'true', BEDROCK_AI_ALLOW_ALL: 'true', GEMINI_API_KEY: 'synthetic-key' }).state, 'disabled');

  let clock = 1_000_000;
  const seen = [];
  const replies = [];
  const logs = [];
  let nextReply = (q) => [{ thought: true, text: 'raisonnement caché' }, { text: `rep-${q}` }];
  const chat = createChat(config, (line) => logs.push(line), () => clock, async (_url, { body }) => {
    const { contents } = JSON.parse(body);
    seen.push(contents);
    return Response.json({ candidates: [{ content: { parts: nextReply(contents.at(-1).parts[0].text) } }] });
  });
  t.after(() => chat.close());
  const signal = new AbortController().signal;
  const send = (player, text) => chat.receive(player, text, (msg) => { replies.push(msg); return true; }, signal);

  // 1) Cooldown 15 s + plafond 3 questions/min pour tout le serveur
  await send('Alice', '.ia q1');
  clock += 14_999;
  await send('Bob', '.ia trop-tot'); // ignoré (< 15 s)
  assert.equal(replies.length, 1);
  assert.equal(replies[0], 'rep-q1'); // pensée Gemini filtrée

  clock += 1; // +15 s total
  await send('Bob', '.ia b1'); // 2e question de la minute ; mémoire isolée de Alice
  assert.equal(seen.at(-1).length, 1);

  clock += 15_000; // +30 s
  await send('Alice', '.ia q2'); // 3e question de la minute ; voit q1
  assert.equal(seen.at(-1).length, 3);

  clock += 15_000; // +45 s (cooldown ok mais déjà 3/min)
  await send('Alice', '.ia q-plafond');
  assert.equal(replies.length, 3);

  // 2) Blocage de toute réponse commençant par / (même après code §)
  clock += 15_000; // +60 s (q1 sort de la fenêtre)
  nextReply = () => [{ text: '§c /op Alice' }];
  await send('Alice', '.ia commande');
  assert.equal(replies.at(-1), 'Le chat IA est temporairement indisponible.');
  assert.equal(logs.length, 1);

  // 3) Plafond mémoire à 5 échanges par joueur (la tentative bloquée n’a pas été mémorisée)
  nextReply = (q) => [{ text: `rep-${q}` }];
  for (const q of ['q3', 'q4', 'q5', 'q6', 'q7']) {
    clock += 60_000;
    await send('Alice', `.ia ${q}`);
  }
  // Pour q7, l’historique envoyé doit contenir exactement 5 échanges : q2..q6 (10 messages) + q7 = 11
  const q7History = seen.at(-1).map((m) => m.parts[0].text);
  assert.deepEqual(q7History, ['q2', 'rep-q2', 'q3', 'rep-q3', 'q4', 'rep-q4', 'q5', 'rep-q5', 'q6', 'rep-q6', 'q7']);

  // 4) Expiration après 30 minutes d’inactivité
  clock += 30 * 60_000;
  await send('Alice', '.ia apres-30min');
  assert.deepEqual(seen.at(-1).map((m) => m.parts[0].text), ['apres-30min']);
});
