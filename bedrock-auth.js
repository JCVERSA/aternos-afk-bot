const fs = require('node:fs');
const path = require('node:path');
const { Authflow, Titles } = require('prismarine-auth');

const AUTH_PROFILE = 'bedrock-microsoft';
const authRequired = 'Session Microsoft manquante ou expirée : lance « afk auth » dans ton terminal, puis redémarre le bot.';

function authDir(home) {
  return path.join(home, 'data', 'bedrock-auth');
}

function ensureAuthDir(home) {
  const folder = authDir(home);
  fs.mkdirSync(path.dirname(folder), { recursive: true });
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(folder).isDirectory()) throw new Error('Dossier de session invalide');
  fs.chmodSync(folder, 0o700);
  return folder;
}

function hardenAuthFiles(folder) {
  try {
    fs.chmodSync(folder, 0o700);
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (entry.isFile()) fs.chmodSync(path.join(folder, entry.name), 0o600);
    }
  } catch {}
}

function createAuth(home, options = {}) {
  const folder = ensureAuthDir(home);
  const authflow = new Authflow(AUTH_PROFILE, folder, {
    flow: 'live',
    authTitle: Titles.MinecraftNintendoSwitch,
    deviceType: 'Nintendo',
    forceRefresh: Boolean(options.forceRefresh),
  }, options.onCode);
  return { authflow, folder };
}

function hasCachedSession(home) {
  const folder = authDir(home);
  if (!fs.existsSync(folder)) return false;
  try {
    for (const name of fs.readdirSync(folder)) {
      if (!name.endsWith('_live-cache.json')) continue;
      const data = JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8'));
      if (data?.token?.refresh_token || data?.token?.access_token) return true;
    }
  } catch {}
  return false;
}

function clearCachedSession(home) {
  const folder = authDir(home);
  if (!fs.existsSync(folder)) return 0;
  let removed = 0;
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('-cache.json')) {
      fs.unlinkSync(path.join(folder, entry.name));
      removed++;
    }
  }
  return removed;
}

module.exports = {
  AUTH_PROFILE,
  authRequired,
  authDir,
  ensureAuthDir,
  hardenAuthFiles,
  createAuth,
  hasCachedSession,
  clearCachedSession,
};
