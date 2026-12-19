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

async function fixture(t, values, extraEnv) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'afk-test-'));
  const port = await freePort();
  const token = randomBytes(32).toString('hex');
  const env = { ...process.env, PORT: '8080', USERNAME: 'ambient', AFK_HOME: home, AFK_AUTOSTART: 'true', ...extraEnv };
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
  const app = await fixture(t, {}, { AFK_AUTOSTART: 'false' });
  await app.afk('start');
  await app.login();
  const { config } = await app.waitState('stopped');
  assert.equal(config.edition, 'java');
  assert.equal(config.port, 25565);
  assert.equal(config.username, 'AFK_Bot');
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
