const crypto = require('node:crypto');
const path = require('node:path');

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && ['-h', '--help'].includes(args[0])) {
    console.log('Usage : afk auth [--force | status | logout]');
    console.log('Connecte ton compte Microsoft pour Bedrock depuis le terminal uniquement.');
    return;
  }
  const sub = args[0] || '';
  if (args.length > 1 || !['', '--force', '-f', 'status', 'logout'].includes(sub)) {
    return fail('Usage : afk auth [--force | status | logout]');
  }

  const home = path.resolve(process.env.AFK_HOME || __dirname);
  const { authDir, clearCachedSession, createAuth, hardenAuthFiles, hasCachedSession } = require('./bedrock-auth');
  if (sub === 'status') {
    if (hasCachedSession(home)) {
      console.log(`Session Microsoft locale présente (${authDir(home)}).`);
      return;
    }
    return fail(`Aucune session Microsoft locale (${authDir(home)}). Lance : afk auth`);
  }
  if (sub === 'logout') {
    const removed = clearCachedSession(home);
    console.log(removed > 0
      ? `Session Microsoft supprimée (${removed} fichier(s) retiré(s)).`
      : 'Aucune session Microsoft à supprimer.');
    return;
  }

  if (!process.stdout.isTTY) {
    return fail('Lance « afk auth » dans un terminal interactif, sans rediriger la sortie.');
  }

  const { parsed } = require('dotenv').config({ path: path.join(home, '.env'), override: true });
  const env = parsed || process.env;
  if (env.EDITION?.trim() !== 'bedrock' || (env.BEDROCK_AUTH?.trim() || 'microsoft') !== 'microsoft') {
    return fail('« afk auth » est réservé à EDITION=bedrock avec BEDROCK_AUTH=microsoft (par défaut).');
  }

  process.umask(0o077);
  delete process.env.DEBUG;
  // The dependency can include raw authentication responses in warnings.
  console.warn = console.info = () => {};
  const { authflow, folder } = createAuth(home, {
    forceRefresh: sub === '--force' || sub === '-f',
    onCode: ({ user_code }) => {
      if (typeof user_code !== 'string' || !/^[A-Za-z0-9-]+$/.test(user_code)) {
        throw new URIError('Code Microsoft invalide.');
      }
      console.log('Ouvre https://www.microsoft.com/link dans le navigateur de ton PC.');
      console.log(`Saisis le code : ${user_code}`);
      console.log('Ne partage pas ce code. En attente de ta validation…');
    },
  });
  try {
    const { publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'secp384r1' });
    await authflow.getMinecraftBedrockToken(publicKey.export({ format: 'der', type: 'spki' }).toString('base64'));
  } catch {
    return fail('Connexion Microsoft impossible. Vérifie ton compte et la connexion Internet, puis réessaie.');
  } finally {
    hardenAuthFiles(folder);
  }
  console.log('Session Microsoft enregistrée. Lance « afk restart » pour rejoindre le serveur.');
}

main().catch(() => fail('Erreur inattendue lors de la connexion Microsoft.'));
