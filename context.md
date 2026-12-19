# Aternos AFK Bot — Contexte du projet

Le bot se connecte à un serveur Minecraft Aternos pour le maintenir actif tant que la connexion tient. `afk` pilote le processus sur un VPS Linux sans interface graphique ; le panneau web permet de consulter son état et de le piloter à distance. Le [README](README.md) sert de mode d’emploi ; [`.env.example`](.env.example) donne les variables à régler.

## Java et Bedrock

Java repose sur Mineflayer et conserve les sauts anti-AFK. Bedrock maintient la connexion sans ces sauts. Pour éviter que le VPS impose son `PORT` ou son `USERNAME` au bot, [`index.js`](index.js) privilégie les valeurs de `.env` pour Minecraft.

Bedrock utilise UDP et RakNet. [`bedrock-runtime.js`](bedrock-runtime.js) charge le binaire précompilé testé sur Linux x86-64. Le parent (`index.js`) pilote l’état et attend la sortie de [`bedrock-worker.js`](bedrock-worker.js) avant d’ouvrir une nouvelle connexion. Cela évite le chevauchement de deux connexions RakNet.

Le mode Microsoft par défaut crée la session via `afk auth` dans le terminal, et conserve le cache privé dans `data/bedrock-auth/`. Le mode `offline` doit être choisi explicitement et correspond à un serveur `online-mode=false`. Il ne vérifie pas l’identité derrière un pseudo.

## Chat IA `.ia`

Le chat est désactivé par défaut, et le paquet `text` n’est câblé pour `.ia` qu’en **Bedrock 1.20.80**. Sur les autres versions, le bot continue en mode AFK. Le worker ne transmet que le chat public et ignore son propre pseudo : utilise un pseudo distinct de celui du joueur autorisé. L’accès se fait par liste de pseudos, sauf ouverture explicite à tous.

[`bedrock-ai.js`](bedrock-ai.js) envoie une seule requête au fournisseur choisi (Gemini ou NVIDIA), sans bascule ni relance. Le chat répond au plus toutes les 15 s, accepte au plus 3 questions par minute pour le serveur et conserve 5 échanges par joueur, uniquement en RAM, pendant 30 minutes d’inactivité au maximum. Le texte public est limité à 180 caractères. Le bot refuse les réponses qui commencent par `/` ; il envoie un paquet de chat, jamais une commande.

**NVIDIA Lightning :** sur l’API hébergée, `nvidia/nemotron-3.5-lightning-30b-a3b` peut épuiser les 256 jetons en raisonnement (`finish_reason: length`, `content: null`). L’option `chat_template_kwargs: { enable_thinking: false }` a produit un texte final avec le même budget sur ce modèle exact. Vérifie la compatibilité avant d’étendre ce réglage à d’autres modèles. Ne publie que le texte final, jamais `reasoning_content`. Un modèle présent au catalogue n’est pas nécessairement accessible avec la clé du VPS.

**État IA :** « activé » signifie que la configuration et la connexion Bedrock permettent de traiter `.ia`, pas que le fournisseur répond. Le panneau et `afk status` n’affichent que l’état et le fournisseur pour cette fonctionnalité ; les erreurs restent génériques pour éviter de journaliser les requêtes ou les réponses.

## Déploiement VPS et tunnel

[`afk.sh`](afk.sh) résout le chemin du code via le lien `afk` ; `AFK_HOME` permet de séparer `.env`, le PID, les journaux et la session Microsoft. Les scripts d’installation sont dans [`scripts/`](scripts/). Si `afk` manque dans le `PATH` après une installation non-root, utilise `./afk.sh` ou ajoute `~/.local/bin` au `PATH`.

Le panneau Express écoute uniquement sur `127.0.0.1`. Le tunnel HTTP n’achemine pas le trafic Minecraft UDP. Si le panneau renvoie `403` via Cloudflare Tunnel, règle le **HTTP Host Header** sur `127.0.0.1:<HTTP_PORT>` : le panneau refuse le nom d’hôte public. Garde Cloudflare Access devant la route ; n’ouvre pas le port du panneau dans le pare-feu. Voir le [guide du tunnel](README.md#accéder-au-panneau-sur-un-vps-avec-cloudflare-tunnel).
