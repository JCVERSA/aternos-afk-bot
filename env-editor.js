const fs = require('node:fs');
const path = require('node:path');

/**
 * Éditeur .env pour le panneau AFK Bot — inspiré de nebula-p (envRoutes.ts).
 *
 * Sécurité :
 * - Allowlist stricte des clés éditables avec validation par type
 * - Secrets masqués dans la réponse GET (écriture seule)
 * - Validation avant écriture (entiers bornés, énumérés, pas d'injection)
 * - Écriture atomique (tmp + rename), chmod 600 conservé
 * - Variables lues au boot → restartRequired indiqué
 */

const MAX_VALUE_LEN = 500;

const ENV_EDITABLE_SPECS = [
  // Serveur Minecraft
  { key: 'EDITION', label: 'Édition', description: 'java ou bedrock', type: 'enum', group: 'server', choices: ['java', 'bedrock'] },
  { key: 'HOST', label: 'Hôte serveur', description: 'Adresse du serveur Aternos (ex: monserveur.aternos.me)', type: 'string', group: 'server' },
  { key: 'PORT', label: 'Port', description: 'Vide = auto (25565 Java, 19132 Bedrock)', type: 'number', group: 'server', min: 1, max: 65535 },
  { key: 'USERNAME', label: 'Nom du bot', description: 'Pseudo du bot en jeu (différent du joueur autorisé pour Bedrock IA)', type: 'string', group: 'server' },
  { key: 'VERSION', label: 'Version', description: 'Vide = détection auto. Bedrock 1.20.80 requis pour le chat IA.', type: 'string', group: 'server' },

  // Auth Bedrock
  { key: 'BEDROCK_AUTH', label: 'Auth Bedrock', description: 'microsoft (défaut, cache session) ou offline (serveur online-mode=false)', type: 'enum', group: 'auth', choices: ['microsoft', 'offline'] },

  // Chat IA Bedrock
  { key: 'BEDROCK_AI_ENABLED', label: 'Chat IA activé', description: 'true pour activer .ia, false pour désactiver', type: 'boolean', group: 'ai' },
  { key: 'BEDROCK_AI_PROVIDER', label: 'Fournisseur IA', description: 'gemini ou nvidia', type: 'enum', group: 'ai', choices: ['gemini', 'nvidia'] },
  { key: 'BEDROCK_AI_MODEL', label: 'Modèle IA', description: 'Modèle selon le fournisseur (ex: nvidia/nemotron-3.5-lightning-30b-a3b, gemini-2.5-flash-lite)', type: 'string', group: 'ai' },
  { key: 'BEDROCK_AI_PLAYERS', label: 'Joueurs autorisés', description: 'Pseudos séparés par des virgules (insensible à la casse)', type: 'string', group: 'ai' },
  { key: 'BEDROCK_AI_ALLOW_ALL', label: 'Tous les joueurs', description: 'true pour autoriser tout le monde (défaut false)', type: 'boolean', group: 'ai' },
  { key: 'BEDROCK_AI_PROMPT', label: 'Prompt personnalisé', description: 'Instructions pour l\'IA (max 500 car., défaut: aide Minecraft FR 180 car.)', type: 'string', group: 'ai' },

  // Cycle AFK (Java seulement)
  { key: 'AFK_INTERVAL_MS', label: 'Intervalle sauts (ms)', description: 'Temps entre deux sauts anti-AFK (défaut 10000)', type: 'number', group: 'afk', min: 1, max: 2147483647 },
  { key: 'AFK_JUMP_DURATION_MS', label: 'Durée saut (ms)', description: 'Durée de l\'appui sur sauter (défaut 500)', type: 'number', group: 'afk', min: 1, max: 2147483647 },

  // Reconnexion
  { key: 'RECONNECT_ENABLED', label: 'Reconnexion auto', description: 'true/false (défaut true)', type: 'boolean', group: 'reconnect' },
  { key: 'RECONNECT_BASE_DELAY_MS', label: 'Délai initial (ms)', description: 'Délai de base avant première reconnexion (défaut 5000)', type: 'number', group: 'reconnect', min: 1, max: 2147483647 },
  { key: 'RECONNECT_MAX_DELAY_MS', label: 'Délai max (ms)', description: 'Délai maximal entre tentatives (défaut 60000)', type: 'number', group: 'reconnect', min: 1, max: 2147483647 },
  { key: 'RECONNECT_MAX_ATTEMPTS', label: 'Tentatives max', description: '0 = illimité (défaut 0)', type: 'number', group: 'reconnect', min: 0, max: 2147483647 },

  // Panneau
  { key: 'HTTP_PORT', label: 'Port panneau', description: 'Port d\'écoute du panneau web (défaut 3000)', type: 'number', group: 'panel', min: 1, max: 65535 },

  // Secrets (écriture seule, masqués à l'affichage)
  { key: 'GEMINI_API_KEY', label: 'Clé Gemini', description: 'Clé API Google Gemini (IA texte)', type: 'secret', group: 'keys' },
  { key: 'NVIDIA_API_KEY', label: 'Clé NVIDIA NIM', description: 'Clé NIM (nvapi-…) — IA de secours gratuite sur build.nvidia.com', type: 'secret', group: 'keys' },
  { key: 'AFK_TOKEN', label: 'Jeton panneau (AFK_TOKEN)', description: 'Jeton d\'accès au dashboard (32+ caractères, généré via `afk env gen-token`)', type: 'secret', group: 'keys' },
];

const SPEC_BY_KEY = new Map(ENV_EDITABLE_SPECS.map((s) => [s.key, s]));

function maskSecret(value) {
  if (!value) return '';
  if (value.length <= 8) return '••••';
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

function normalizeBoolean(value) {
  const v = value.toLowerCase();
  if (['1', 'true', 'yes', 'on', 'enabled', 'activé'].includes(v)) return '1';
  if (['0', 'false', 'no', 'off', 'disabled', 'désactivé'].includes(v)) return '0';
  return value; // inchangé = invalide (sera rejeté après)
}

function validateEnvValue(spec, value) {
  if (value.length > MAX_VALUE_LEN) return 'Valeur trop longue (500 max).';
  if (/[\r\n\0]/.test(value)) return 'Les retours ligne sont interdits.';
  if (/\"/.test(value)) return 'Les guillemets sont interdits.';
  switch (spec.type) {
    case 'number': {
      if (!/^-?\d+$/.test(value)) return 'Nombre entier attendu.';
      const n = Number(value);
      if (spec.min !== undefined && n < spec.min) return `Minimum ${spec.min}.`;
      if (spec.max !== undefined && n > spec.max) return `Maximum ${spec.max}.`;
      return null;
    }
    case 'boolean': {
      const normalized = normalizeBoolean(value);
      return normalized === '0' || normalized === '1' ? null : '0/1, true/false, yes/no, on/off attendu.';
    }
    case 'enum':
      return spec.choices?.includes(value) ? null : `Valeurs possibles : ${(spec.choices || []).join(', ')}.`;
    case 'secret':
      return /\s/.test(value) ? 'Une clé ne contient pas d\'espaces.' : null;
    default:
      return null;
  }
}

function parseEnvFile(content) {
  const out = {};
  for (const line of content.split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2].trim();
    if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

function upsertEnvKey(content, key, value) {
  const lines = content.split('\n').filter((l) => !new RegExp(`^\\s*${key}=`).test(l));
  if (value !== null) lines.push(`${key}="${value}"`);
  let out = lines.join('\n').replace(/\n{3,}/g, '\n\n');
  if (!out.endsWith('\n')) out += '\n';
  return out;
}

function createEnvEditor(envFile) {
  function readRaw() {
    try {
      return fs.readFileSync(envFile, 'utf-8');
    } catch {
      return '';
    }
  }

  function writeRaw(content) {
    fs.mkdirSync(path.dirname(envFile), { recursive: true });
    const tmp = `${envFile}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, content, 'utf-8');
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, envFile);
  }

  return {
    list() {
      const parsed = parseEnvFile(readRaw());
      return ENV_EDITABLE_SPECS.map((spec) => {
        const raw = parsed[spec.key] ?? '';
        const isSecret = spec.type === 'secret';
        return {
          key: spec.key,
          label: spec.label,
          description: spec.description,
          type: spec.type,
          group: spec.group,
          choices: spec.choices,
          set: Boolean(raw),
          value: isSecret ? maskSecret(raw) : raw,
          restartRequired: true, // toutes nos variables se lisent au démarrage
        };
      });
    },

    set(key, value) {
      const spec = SPEC_BY_KEY.get(key);
      if (!spec) return { ok: false, error: 'Variable non éditable depuis le panneau.', status: 400 };
      const trimmed = value.trim();
      if (!trimmed) {
        // Vide = supprimer (retour au défaut)
        writeRaw(upsertEnvKey(readRaw(), key, null));
        return { ok: true, restartRequired: true };
      }
      const err = validateEnvValue(spec, trimmed);
      if (err) return { ok: false, error: err, status: 400 };
      // Normaliser booléens avant écriture
      const toWrite = spec.type === 'boolean' ? normalizeBoolean(trimmed) : trimmed;
      writeRaw(upsertEnvKey(readRaw(), key, toWrite));
      return { ok: true, restartRequired: true };
    },
  };
}

module.exports = { createEnvEditor, ENV_EDITABLE_SPECS };