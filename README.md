# Aternos AFK Bot

Bot Minecraft AFK (Mineflayer) pour garder un serveur Aternos en ligne, avec commande CLI `afk` et panneau d'administration web local.

## Installation rapide

Sur le serveur :

```bash
curl -fsSL https://raw.githubusercontent.com/JCVERSA/aternos-afk-bot/main/scripts/install-afk.sh | bash
```

Pour installer depuis un dépôt déjà cloné :

```bash
bash scripts/install-afk.sh
```

Projet d'origine : [GreenTeayn/aternos-afk-bot](https://github.com/GreenTeayn/aternos-afk-bot).

L'installeur vérifie Node.js ≥ 22 (et peut l'installer sous Debian/Ubuntu en root), installe les dépendances npm, lie la commande `afk` dans `/usr/local/bin` (en root) ou `~/.local/bin` (sinon), et crée `.env` (`chmod 600`) avec un jeton aléatoire `AFK_TOKEN`. Si `afk` est introuvable en utilisateur non-root, ajoute `~/.local/bin` à ton `PATH` (`export PATH="$HOME/.local/bin:$PATH"`) ou utilise `./afk.sh` depuis le dépôt.

## Configuration et usage

```bash
afk env set HOST monserveur.aternos.me
afk env set USERNAME AFK_Bot
afk start
afk status
afk dashboard
```

Le panneau écoute uniquement sur `http://127.0.0.1:3000` (modifiable via `HTTP_PORT`) et demande le jeton `AFK_TOKEN` présent dans `.env`. Les valeurs de `.env` sont prioritaires sur les variables d’environnement du shell (par exemple `PORT` ou `USERNAME`). Sur un VPS sans interface graphique, tu peux [ouvrir le panneau depuis ton navigateur avec Cloudflare Tunnel](#accéder-au-panneau-sur-un-vps-avec-cloudflare-tunnel).

## Accéder au panneau sur un VPS avec Cloudflare Tunnel

Lance `afk start` sur le VPS. Le panneau n’a pas besoin d’interface graphique : ton navigateur se connectera au tunnel, et `cloudflared`, lancé sur le même VPS, joindra le panneau en local. **N’ouvre pas le port `3000` dans le pare-feu.** Avant de publier la route, protège le sous-domaine entier avec **Cloudflare Access** et limite l’accès aux comptes autorisés. Garde le jeton `AFK_TOKEN` pour te connecter au panneau.

Dans Cloudflare Zero Trust, ajoute ou modifie la route du tunnel :

| Champ | Valeur |
| --- | --- |
| Nom d’hôte public | `afk.example.com` (remplace-le par ton sous-domaine) |
| URL du service | `http://127.0.0.1:3000` |
| **Additional application settings → HTTP → HTTP Host Header** | **`127.0.0.1:3000`** (sans `http://`) |

Si tu gères le tunnel par fichier YAML, ajoute cette règle sous `ingress:`, avant la règle de secours finale, puis redémarre `cloudflared` :

```yaml
  - hostname: afk.example.com
    service: http://127.0.0.1:3000
    originRequest:
      httpHostHeader: "127.0.0.1:3000"
```

Si tu as changé `HTTP_PORT`, utilise le même port dans l’URL du service et dans **HTTP Host Header**. Ouvre ensuite `https://afk.example.com` dans ton navigateur. Ne saisis jamais ton jeton sur une page en HTTP.

**Tu vois `403 Forbidden` ?** Par défaut, le tunnel transmet le nom public dans l’en-tête `Host`, mais le panneau n’accepte que l’adresse locale. Vérifie d’abord que **HTTP Host Header** est bien renseigné et ne contient ni le sous-domaine public ni `http://`. Pour vérifier que le panneau répond sur le VPS, lance `curl -fsS http://127.0.0.1:3000/health` (adapte le port au besoin). Si le panneau répond et que c’est Cloudflare Access qui affiche le refus, vérifie que ton compte est autorisé par sa règle d’accès.

Voir aussi : [paramètres d’origine de Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/origin-parameters/).

## Commandes CLI

- `afk start | stop | restart | status` — cycle de vie du processus
- `afk logs [filtre]` — suivi des journaux en direct
- `afk env [list|set|get|unset|edit]` — édition sécurisée de `.env`
- `afk dashboard` — affiche ou ouvre l'URL du panneau local
- `afk doctor` — vérifie Node.js, dépendances, `.env` et `AFK_TOKEN`
- `afk update` (alias `afk up`) — récupère les mises à jour Git et réinstalle les dépendances si nécessaire
- `afk uninstall` — arrête le bot et le panneau, puis retire le lien de cette installation

## Mise à jour

```bash
afk update   # ou : afk up
```

La commande suit la branche distante configurée (par défaut, la branche du même nom sur `origin`). Elle n’applique que les mises à jour *fast-forward* : elle refuse les historiques divergents et les modifications locales, sans écraser `.env`, les journaux ni les données. Si le code est déjà à jour, elle ne redémarre rien. Sinon, elle réinstalle les dépendances si `package.json` ou `package-lock.json` a changé, puis relance le bot seulement s’il tournait avant la mise à jour.

Si l’installation npm échoue, corrige l’erreur puis relance `afk setup --force` avant `afk start`. Si tu as démarré le bot avec un `AFK_HOME` personnalisé, utilise la même valeur pour la mise à jour.

## Désinstallation

```bash
afk uninstall
```

Le dossier d’installation, `.env`, les journaux et les dépendances sont conservés. Si `afk` n’est pas dans ton `PATH`, lance `./afk.sh uninstall` depuis le dossier d’installation. Si tu avais défini `AFK_HOME` au démarrage, utilise la même valeur pour retrouver le fichier PID. Si tu lances `./afk.sh` avec un lien installé dans un dossier personnalisé, indique aussi `AFK_BIN_DIR`.

Pour remettre la commande `afk` en place, relance `bash scripts/install-afk.sh` depuis le dossier conservé.
