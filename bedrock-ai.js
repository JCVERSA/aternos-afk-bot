const DEFAULT_PROMPT = 'Tu es un assistant Minecraft Bedrock intelligent. Comprend le francais naturel et les argots (cmt=comment tt=tu pk=pourquoi c=ces/cest). Analyse bien la question avant de repondre. Si tu ne comprends pas, demande des precisions. Reponds en une seule ligne max 180 caracteres. Nexecute aucune commande.';
const MODELS = { gemini: 'gemini-2.5-flash-lite', nvidia: 'meta/llama-3.1-8b-instruct' };
const HISTORY_TTL = 30 * 60_000;
const ERROR_REPLY = 'Le chat IA est temporairement indisponible.';

function loadChatConfig(edition, env) {
  if (edition !== 'bedrock' || env.BEDROCK_AI_ENABLED !== 'true') return { state: 'disabled' };
  const provider = env.BEDROCK_AI_PROVIDER?.trim() || 'gemini';
  if (!Object.hasOwn(MODELS, provider)) return { state: 'misconfigured' };
  const key = (provider === 'gemini' ? env.GEMINI_API_KEY : env.NVIDIA_API_KEY)?.trim();
  const model = env.BEDROCK_AI_MODEL?.trim() || MODELS[provider];
  const validModel = provider === 'gemini' ? /^[\w.-]+$/ : /^[\w.-]+\/[\w.-]+$/;
  const players = new Set((env.BEDROCK_AI_PLAYERS || '').split(',').map(name => name.trim().toLowerCase()).filter(Boolean));
  const allowAll = env.BEDROCK_AI_ALLOW_ALL === 'true';
  if (!key || !validModel.test(model) || (!allowAll && players.size === 0)) return { state: 'misconfigured', provider };
  return { state: 'enabled', provider, key, model, players, allowAll, prompt: env.BEDROCK_AI_PROMPT?.trim() || DEFAULT_PROMPT };
}

async function ask(config, history, question, signal, fetcher = fetch) {
  const { provider, key, model, prompt } = config;
  const gemini = provider === 'gemini';
  const messages = history.flatMap(({ question, answer }) => [
    { role: 'user', content: question }, { role: gemini ? 'model' : 'assistant', content: answer },
  ]);
  messages.push({ role: 'user', content: question });
  const url = gemini
    ? `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`
    : 'https://integrate.api.nvidia.com/v1/chat/completions';
  const body = gemini ? {
    systemInstruction: { parts: [{ text: prompt }] },
    contents: messages.map(({ role, content }) => ({ role, parts: [{ text: content }] })),
    generationConfig: { maxOutputTokens: 256 },
  } : { model, messages: [{ role: 'system', content: prompt }, ...messages], max_tokens: 256, stream: false };
  // Lightning can spend the entire token budget on reasoning before emitting chat text.
  if (!gemini && model === 'nvidia/nemotron-3.5-lightning-30b-a3b') {
    body.chat_template_kwargs = { enable_thinking: false };
  }
  const response = await fetcher(url, {
    method: 'POST', redirect: 'error', signal,
    headers: { 'Content-Type': 'application/json', ...(gemini ? { 'x-goog-api-key': key } : { Authorization: `Bearer ${key}` }) },
    body: JSON.stringify(body),
  });
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error('Fournisseur indisponible');
  }
  const data = await response.json();
  const raw = gemini
    ? data.candidates?.[0]?.content?.parts?.filter(part => !part.thought && typeof part.text === 'string').map(part => part.text).join(' ')
    : data.choices?.[0]?.message?.content;
  const text = typeof raw === 'string' ? raw.replace(/§[^\r\n]?/gu, '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/gu, ' ').trim() : '';
  if (!text || text.startsWith('/')) throw new Error('Réponse inutilisable');
  return Array.from(text).slice(0, 180).join('');
}

function createChat(config, log, now = () => performance.now(), fetcher = fetch) {
  const memory = new Map();
  let attempts = [];
  let lastReply = -Infinity;
  let pending;
  const cleanup = setInterval(() => {
    for (const [player, entry] of memory) if (now() - entry.at >= HISTORY_TTL) memory.delete(player);
  }, 60_000).unref();

  async function receive(player, message, reply, signal) {
    if (config.state !== 'enabled' || signal.aborted || pending || typeof player !== 'string' || typeof message !== 'string') return;
    const name = player.trim().toLowerCase();
    if (!name || (!config.allowAll && !config.players.has(name))) return;
    const question = /^\.ia\s+(.+)/isu.exec(message)?.[1].trim();
    if (!question || question.length > 512) return;
    const at = now();
    if (at - lastReply < 15_000) return;
    attempts = attempts.filter(time => at - time < 60_000);
    if (attempts.length >= 3) return;
    attempts.push(at);
    const entry = memory.get(name);
    const history = entry && at - entry.at < HISTORY_TTL ? entry.history : [];
    const request = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
    pending = request;
    try {
      let answer;
      try {
        answer = await ask(config, history, question, request, fetcher);
      } catch {
        if (signal.aborted) return;
        log('Chat IA : requête échouée ou réponse inutilisable.');
      }
      if (signal.aborted) return;
      if (reply(answer || ERROR_REPLY)) {
        lastReply = now();
        if (answer) memory.set(name, { at: lastReply, history: [...history, { question, answer }].slice(-5) });
      }
    } finally {
      pending = null;
    }
  }
  return { receive, close: () => { clearInterval(cleanup); memory.clear(); } };
}

module.exports = { loadChatConfig, createChat };
