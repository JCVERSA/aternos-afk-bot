const { parentPort, workerData: { config, home, chat } } = require('node:worker_threads');
const { loadProtocol } = require('./bedrock-runtime');

let client;
let timeout;
let finished = false;

function finish(message, permanent = false, graceful = false) {
  if (finished) return;
  finished = true;
  clearTimeout(timeout);
  try {
    if (graceful && client && client.status >= 3) client.disconnect('Arrêt demandé');
    else client?.close();
  } catch {
    try { client?.close(); } catch {}
  }
  client = null;
  parentPort.postMessage({ type: 'end', message, permanent });
  parentPort.close();
  // Let RakNet join its native thread cleanly; exit only if another handle stalls.
  setTimeout(() => process.exit(0), 2000).unref();
}

parentPort.on('message', (message) => {
  if (message?.type === 'say') {
    if (!finished && client && client.status >= 3 && typeof message.message === 'string') {
      try {
        client.queue('text', {
          type: 'chat', needs_translation: false, source_name: client.profile?.name || config.username || 'AFK_Bot',
          message: message.message, xuid: '', platform_chat_id: '',
        });
      } catch {}
    }
    return;
  }
  finish('Arrêt demandé', false, true);
});

function resolveVersion(Versions, minProtocol, requestedVersion, advertisedProtocol) {
  const raw = typeof requestedVersion === 'string' ? requestedVersion.trim() : '';
  const normalized = /^(\d+\.\d+\.\d+)(?:\.\d+)?$/.exec(raw)?.[1];

  if (advertisedProtocol !== undefined) {
    if (normalized && Object.hasOwn(Versions, normalized) && Versions[normalized] === advertisedProtocol && Versions[normalized] >= minProtocol) {
      return normalized;
    }
    for (const [ver, proto] of Object.entries(Versions)) {
      if (proto === advertisedProtocol && proto >= minProtocol) return ver;
    }
    return null;
  }

  if (raw && Object.hasOwn(Versions, raw) && Versions[raw] >= minProtocol) return raw;
  if (normalized && Object.hasOwn(Versions, normalized) && Versions[normalized] >= minProtocol) return normalized;
  return null;
}

async function pingWithRetry(protocol, host, port, attempts = 3) {
  for (let i = 0; i < attempts; i++) {
    if (finished) return null;
    try {
      return await protocol.ping({ host, port });
    } catch {
      if (i + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  return null;
}

function classifyError(error, authenticating, authRequired) {
  if (authenticating || error?.code === 'AFK_AUTH_REQUIRED') {
    return { message: authRequired, permanent: true };
  }
  const msg = String(error?.message || '');
  if (/Invalid connection address/i.test(msg)) {
    return { message: 'Adresse ou port Bedrock invalide.', permanent: true };
  }
  if (/Unsupported version/i.test(msg)) {
    return { message: 'Version Bedrock non prise en charge. Vérifie VERSION.', permanent: true };
  }
  if (/Connect timed out/i.test(msg)) {
    return { message: 'Délai de connexion Bedrock dépassé.', permanent: false };
  }
  return { message: 'Erreur de connexion Bedrock.', permanent: false };
}

function classifyKick(packet, offline) {
  const reason = `${packet?.reason ?? ''} ${packet?.message ?? ''}`;
  if (/not[ _]?authenticated/i.test(reason)) {
    return {
      message: offline
        ? 'Le serveur Bedrock exige un compte Microsoft (online-mode=true). Passe BEDROCK_AUTH=microsoft puis lance « afk auth ».'
        : 'Authentification Microsoft refusée par le serveur Bedrock. Relance « afk auth ».',
      permanent: true,
    };
  }
  if (/outdated[ _]?(client|server)/i.test(reason)) {
    return {
      message: 'Version Bedrock incompatible avec le serveur. Laisse VERSION vide ou mets à jour le bot.',
      permanent: true,
    };
  }
  return { message: 'Bot expulsé du serveur Bedrock.', permanent: false };
}

async function connect() {
  let protocol;
  try {
    protocol = loadProtocol();
  } catch {
    return finish('Transport Bedrock (RakNet) indisponible. Lance « afk doctor » et consulte le README.', true);
  }

  // bedrock-protocol is pinned: inspect its version table directly instead of
  // letting createClient silently substitute CURRENT_VERSION on unknown servers.
  const { Versions, MIN_VERSION } = require('bedrock-protocol/src/options');
  const minProtocol = Versions[MIN_VERSION];
  let version = config.version || '';
  let advertisedProtocol;

  if (!version) {
    const ad = await pingWithRetry(protocol, config.host, config.port);
    if (finished) return;
    // RakNet may leave the advertisement's two-byte length prefix intact.
    if (!ad || !/^(?:[\s\S]{2})?MCPE$/.test(String(ad.header || '')) || !/^\d{1,10}$/.test(String(ad.protocol || ''))) {
      return finish(
        'Version Bedrock indétectable (aucune réponse valide au ping UDP). Vérifie que le serveur est en ligne et le port UDP, ou renseigne VERSION.',
        true,
      );
    }
    version = typeof ad.version === 'string' ? ad.version : '';
    advertisedProtocol = Number(ad.protocol);
  }

  const resolvedVersion = resolveVersion(Versions, minProtocol, version, advertisedProtocol);
  if (!resolvedVersion) {
    const detail = advertisedProtocol === undefined
      ? 'VERSION'
      : `protocole ${advertisedProtocol}`;
    return finish(
      `Version Bedrock non prise en charge : ${detail}. Vérifie la version du serveur et le réglage VERSION.`,
      true,
    );
  }

  const offline = config.bedrockAuth === 'offline';
  let authenticating = !offline;
  let authRequired = '';
  let authflow;
  let authFolder = '';

  timeout = setTimeout(
    () => finish(authenticating ? authRequired : 'Délai de connexion Bedrock dépassé.', authenticating),
    30_000,
  );

  if (!offline) {
    const auth = require('./bedrock-auth');
    authRequired = auth.authRequired;
    const makeAuthError = () => {
      const err = new URIError(authRequired);
      err.code = 'AFK_AUTH_REQUIRED';
      return err;
    };
    try {
      const created = auth.createAuth(home, {
        onCode: () => { throw makeAuthError(); },
      });
      authflow = created.authflow;
      authFolder = created.folder;
      // Never start an interactive device-code flow or contact login.live.com
      // for a new code from the background worker.
      authflow.msa.authDeviceCode = async () => { throw makeAuthError(); };
      const valid = await authflow.msa.verifyTokens();
      if (finished) return;
      if (!valid) return finish(authRequired, true);
      auth.hardenAuthFiles(authFolder);
    } catch {
      return finish(authRequired, true);
    }
  }

  try {
    client = protocol.createClient({
      host: config.host,
      port: config.port,
      username: config.username,
      version: resolvedVersion,
      skipPing: true,
      followPort: false,
      offline,
      authflow,
      raknetBackend: 'raknet-native',
      conLog: null,
    });
  } catch {
    return finish('Impossible d’initialiser le client Bedrock pour cette version.', true);
  }

  client.once('session', () => {
    authenticating = false;
    if (authFolder) require('./bedrock-auth').hardenAuthFiles(authFolder);
  });

  client.once('spawn', () => {
    if (finished) return;
    clearTimeout(timeout);
    const chatActive = Boolean(chat && resolvedVersion === '1.20.80');
    if (chatActive) {
      client.on('text', (packet) => {
        if (finished || packet?.type !== 'chat' || typeof packet.source_name !== 'string' || typeof packet.message !== 'string') return;
        const self = String(client.profile?.name || config.username || '').trim().toLowerCase();
        if (packet.source_name.trim().toLowerCase() === self) return;
        parentPort.postMessage({ type: 'chat', player: packet.source_name, message: packet.message });
      });
    }
    parentPort.postMessage({
      type: 'spawn',
      version: resolvedVersion,
      chatUnsupported: Boolean(chat && !chatActive),
    });
  });

  client.on('error', (error) => {
    const { message, permanent } = classifyError(error, authenticating, authRequired);
    finish(message, permanent);
  });

  client.on('play_status', ({ status }) => {
    if (['failed_client', 'failed_spawn'].includes(status)) {
      finish('Le serveur Bedrock refuse cette version. Laisse VERSION vide ou vérifie VERSION.', true);
    }
  });

  // Upstream emits kick then immediately calls close(); capture kick context first.
  let kickOutcome = null;
  client.on('kick', (packet) => {
    kickOutcome = authenticating
      ? { message: authRequired, permanent: true }
      : classifyKick(packet, offline);
  });

  client.once('close', () => {
    if (finished) return;
    client = null;
    if (kickOutcome) finish(kickOutcome.message, kickOutcome.permanent);
    else finish('Connexion Bedrock fermée.');
  });
}

connect().catch(() => finish('Impossible de démarrer le client Bedrock.', true));
