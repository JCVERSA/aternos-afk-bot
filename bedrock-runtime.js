const fs = require('node:fs');
const path = require('node:path');

function loadProtocol() {
  const entry = require.resolve('bedrock-protocol');
  const paths = [path.dirname(entry)];
  const bindingPath = require.resolve('raknet-native/binding.js', { paths });
  try {
    require(bindingPath);
  } catch {
    // The bundled Linux x64 N-API addon works on Linux 6.x + Node 22, but
    // raknet-native/binding.js only looks up the exact host kernel major.
    // Reuse upstream's platform/architecture fallback without touching node_modules.
    const { getFallbackPath } = require(require.resolve('raknet-native/helpers/buildPath.js', { paths }));
    const prebuild = getFallbackPath();
    if (!prebuild || !fs.existsSync(prebuild)) {
      throw new Error(`Transport Bedrock (raknet-native) indisponible sur ${process.platform}-${process.arch}.`);
    }
    const binding = require(prebuild);
    require.cache[bindingPath] = { id: bindingPath, filename: bindingPath, loaded: true, exports: binding };
  }
  return require(entry);
}

module.exports = { loadProtocol };
