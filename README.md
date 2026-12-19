# Aternos AFK Bot

Bot Minecraft AFK (Mineflayer) pour garder un serveur Aternos en ligne, avec commande CLI `afk` et panneau d'administration web local.

## Installation rapide

Depuis le dépôt déjà cloné :

```bash
bash scripts/install-afk.sh
```

Pour installer depuis ton dépôt GitHub privé, authentifie-toi avec `gh auth login`, puis clone le dépôt et lance le script :

```bash
gh repo clone JCVERSA/aternos-afk-bot && bash aternos-afk-bot/scripts/install-afk.sh
```

Si tu passes le dépôt en public, l'installation distante en une ligne devient :

```bash
curl -fsSL https://raw.githubusercontent.com/JCVERSA/aternos-afk-bot/main/scripts/install-afk.sh | bash
```

Projet d'origine : [GreenTeayn/aternos-afk-bot](https://github.com/GreenTeayn/aternos-afk-bot).

L'installeur vérifie Node.js ≥ 22 (et peut l'installer sous Debian/Ubuntu en root), installe les dépendances npm et crée `.env` (`chmod 600`) avec un jeton aléatoire `AFK_TOKEN`. Si `afk` est introuvable, ajoute `~/.local/bin` à ton `PATH` ou utilise `./afk.sh` depuis le dépôt.

## Configuration et usage

```bash
afk env set HOST monserveur.aternos.me
afk env set USERNAME AFK_Bot
afk start
afk status
afk dashboard
```

Le panneau écoute uniquement sur `http://127.0.0.1:3000` (modifiable via `HTTP_PORT`) et demande le jeton `AFK_TOKEN` présent dans `.env`.

## Commandes CLI

- `afk start | stop | restart | status` — cycle de vie du processus
- `afk logs [filtre]` — suivi des journaux en direct
- `afk env [list|set|get|unset|edit]` — édition sécurisée de `.env`
- `afk dashboard` — affiche ou ouvre l'URL du panneau local
- `afk doctor` — vérifie Node.js, dépendances, `.env` et `AFK_TOKEN`
