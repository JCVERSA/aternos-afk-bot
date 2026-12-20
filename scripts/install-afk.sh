#!/usr/bin/env bash
# ============================================================================
#  install-afk.sh — Installeur pour Aternos AFK Bot
#  Usage (dépôt cloné) : bash scripts/install-afk.sh [--dir CHEMIN] [--skip-install]
#  Usage (remote)      : curl -fsSL https://raw.githubusercontent.com/JCVERSA/aternos-afk-bot/main/scripts/install-afk.sh | bash
# ============================================================================
set -euo pipefail

AFK_REPO="${AFK_REPO:-JCVERSA/aternos-afk-bot}"
AFK_BRANCH="${AFK_BRANCH:-main}"
AFK_INSTALL_DIR_DEFAULT="${HOME}/aternos-afk-bot"
AFK_REPO_DIR="${AFK_INSTALL_DIR:-}"

C_BOLD=$'\033[1m'; C_CYAN=$'\033[36m'; C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'
C_RED=$'\033[31m'; C_DIM=$'\033[2m'; C_RESET=$'\033[0m'

ok()   { printf " ${C_GREEN}✔${C_RESET} %s\n" "$1"; }
ko()   { printf " ${C_RED}✖${C_RESET} %s\n" "$1" >&2; }
warn() { printf " ${C_YELLOW}!!${C_RESET} %s\n" "$1"; }
info() { printf " ${C_CYAN}ℹ${C_RESET} %s\n" "$1"; }
hdr()  { printf "\n${C_BOLD}%s${C_RESET}\n" "$1"; }
die()  { ko "$1"; exit 1; }

SKIP_INSTALL=0
UPDATE_REPO=0
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) [ $# -ge 2 ] || die "--dir attend un chemin"; AFK_REPO_DIR="$2"; shift 2 ;;
    --branch) [ $# -ge 2 ] || die "--branch attend une branche"; AFK_BRANCH="$2"; shift 2 ;;
    --skip-install|--skip-build) SKIP_INSTALL=1; shift ;;
    --update) UPDATE_REPO=1; shift ;;
    *) die "Option inconnue : $1" ;;
  esac
done

# Détecte si lancé depuis un dépôt local déjà présent (sans cloner ni écraser).
SCRIPT_PATH="${BASH_SOURCE[0]:-}"
LOCAL_CHECKOUT=""
if [ -n "${SCRIPT_PATH}" ] && [ -f "${SCRIPT_PATH}" ]; then
  CANDIDATE="$(cd "$(dirname "${SCRIPT_PATH}")/.." && pwd)"
  if [ -f "${CANDIDATE}/package.json" ] && [ -f "${CANDIDATE}/afk.sh" ]; then
    LOCAL_CHECKOUT="${CANDIDATE}"
  fi
fi

if [ -z "${AFK_REPO_DIR}" ]; then
  AFK_REPO_DIR="${LOCAL_CHECKOUT:-${AFK_INSTALL_DIR_DEFAULT}}"
fi

hdr "Installation de Aternos AFK Bot"

# 1. Prérequis système
ARCH="$(uname -m)"
case "${ARCH}" in
  x86_64|aarch64) ok "Architecture : ${ARCH}" ;;
  *) die "Architecture non supportée : ${ARCH}" ;;
esac

CHECK_PATH="${AFK_REPO_DIR}"
while [ ! -d "${CHECK_PATH}" ] && [ "${CHECK_PATH}" != "/" ]; do
  CHECK_PATH="$(dirname "${CHECK_PATH}")"
done
AVAIL_KB="$(df -Pk "${CHECK_PATH}" | awk 'NR==2 {print $4}')"
[ "${AVAIL_KB}" -ge 524288 ] || die "Espace disque insuffisant ($((AVAIL_KB / 1024)) Mo, 512 Mo requis)"
ok "Espace disque : $((AVAIL_KB / 1024)) Mo"

for cmd in curl git; do
  command -v "${cmd}" >/dev/null 2>&1 && { ok "${cmd} présent"; continue; }
  if [ "$(id -u)" -eq 0 ] && command -v apt-get >/dev/null 2>&1; then
    info "Installation de ${cmd}..."
    apt-get update -qq && apt-get install -y -qq "${cmd}" || die "Échec installation ${cmd}"
    ok "${cmd} installé"
  else
    die "${cmd} manquant — installe-le puis relance"
  fi
done

# 2. Cloudflared
if ! command -v cloudflared >/dev/null 2>&1; then
  hdr "Cloudflare Tunnel"
  info "Installation de cloudflared..."
  CLOUDFLARED_INSTALLED=0

  # Méthode 1 : APT (si root)
  if [ "$(id -u)" -eq 0 ] && command -v apt-get >/dev/null 2>&1; then
    if apt-get update -qq && apt-get install -y -qq ca-certificates gnupg 2>/dev/null; then
      mkdir -p /usr/share/keyrings
      if curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg 2>/dev/null | gpg --dearmor -o /usr/share/keyrings/cloudflare-main.gpg 2>/dev/null; then
        echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared $(lsb_release -cs 2>/dev/null || echo "any") main" > /etc/apt/sources.list.d/cloudflared.list
        if apt-get update -qq && apt-get install -y -qq cloudflared 2>/dev/null; then
          CLOUDFLARED_INSTALLED=1
          ok "cloudflared installé via APT"
        fi
      fi
    fi
  fi

  # Méthode 2 : Téléchargement direct (si non root ou méthode 1 échouée)
  if [ "${CLOUDFLARED_INSTALLED}" -eq 0 ]; then
    ARCH="$(uname -m)"
    case "${ARCH}" in
      x86_64) CF_BIN="cloudflared-linux-amd64" ;;
      aarch64) CF_BIN="cloudflared-linux-arm64" ;;
      armv7l) CF_BIN="cloudflared-linux-arm" ;;
      *) CF_BIN="" ;;
    esac

    if [ -n "${CF_BIN}" ]; then
      BIN_DIR="${HOME}/.local/bin"
      [ -n "${AFK_BIN_DIR:-}" ] && BIN_DIR="${AFK_BIN_DIR}"
      [ "$(id -u)" -eq 0 ] && BIN_DIR="/usr/local/bin"

      mkdir -p "${BIN_DIR}"
      info "Téléchargement du binaire pour ${ARCH} dans ${BIN_DIR}..."
      if curl -fsSL -o "${BIN_DIR}/cloudflared" "https://github.com/cloudflare/cloudflared/releases/latest/download/${CF_BIN}" 2>/dev/null; then
        chmod +x "${BIN_DIR}/cloudflared"
        CLOUDFLARED_INSTALLED=1
        ok "cloudflared installé (binaire direct)"
      fi
    fi
  fi

  if [ "${CLOUDFLARED_INSTALLED}" -eq 1 ]; then
    info "Version : $(cloudflared --version 2>&1 | head -n1 || echo 'inconnue')"
  else
    warn "Impossible d'installer cloudflared — installe-le manuellement si tu as besoin d'un tunnel"
  fi
else
  ok "cloudflared déjà installé"
fi

# 3. Node.js >= 22
NODE_OK=0
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  if [ "${NODE_MAJOR}" -ge 22 ]; then
    ok "Node.js $(node -v)"
    NODE_OK=1
  else
    warn "Node.js $(node -v) < 22"
  fi
fi
if [ "${NODE_OK}" -eq 0 ]; then
  if [ "$(id -u)" -eq 0 ] && command -v apt-get >/dev/null 2>&1; then
    info "Installation de Node.js 22..."
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash - || die "Échec setup NodeSource"
    apt-get install -y -qq nodejs || die "Échec installation Node.js"
    ok "Node.js $(node -v) installé"
  else
    die "Node.js ≥ 22 requis — installe Node.js 22+ ou relance en root"
  fi
fi

# 3. Code source
hdr "Code source"
if [ -f "${AFK_REPO_DIR}/package.json" ] && [ -f "${AFK_REPO_DIR}/afk.sh" ]; then
  if [ "${UPDATE_REPO}" -eq 1 ] && [ -d "${AFK_REPO_DIR}/.git" ]; then
    info "Mise à jour fast-forward de ${AFK_REPO_DIR}..."
    git -C "${AFK_REPO_DIR}" pull --ff-only origin "${AFK_BRANCH}" || die "git pull --ff-only échoué"
    ok "Dépôt mis à jour"
  else
    ok "Installation locale utilisée : ${AFK_REPO_DIR}"
  fi
else
  info "Clonage de https://github.com/${AFK_REPO}.git (${AFK_BRANCH})..."
  mkdir -p "$(dirname "${AFK_REPO_DIR}")"
  git clone --depth 1 --branch "${AFK_BRANCH}" "https://github.com/${AFK_REPO}.git" "${AFK_REPO_DIR}" || die "git clone échoué"
  ok "Cloné dans ${AFK_REPO_DIR}"
fi

AFK_REPO_DIR="$(cd "${AFK_REPO_DIR}" && pwd -P)"
[ -f "${AFK_REPO_DIR}/afk.sh" ] || die "Cette branche ne contient pas encore l'installeur complet."
command -v npm >/dev/null 2>&1 || die "npm manquant — installe-le avec Node.js."

# 4. Dépendances npm
if [ "${SKIP_INSTALL}" -eq 0 ]; then
  hdr "Dépendances"
  AFK_HOME="${AFK_REPO_DIR}" bash "${AFK_REPO_DIR}/afk.sh" setup || die "Installation npm échouée"
else
  warn "Installation npm ignorée (--skip-install)"
fi

# 6. Configuration .env + AFK_TOKEN
hdr "Configuration"
mkdir -p "${AFK_REPO_DIR}/data"
ENV_FILE="${AFK_REPO_DIR}/.env"
if [ ! -f "${ENV_FILE}" ]; then
  [ -f "${AFK_REPO_DIR}/.env.example" ] || die ".env.example introuvable"
  install -m 600 "${AFK_REPO_DIR}/.env.example" "${ENV_FILE}"
  ok ".env créé (chmod 600)"
else
  chmod 600 "${ENV_FILE}"
  ok ".env conservé"
fi

CURRENT_TOKEN="$(grep -E '^AFK_TOKEN=' "${ENV_FILE}" 2>/dev/null | tail -n 1 | cut -d= -f2- || true)"
if [ "${#CURRENT_TOKEN}" -lt 32 ]; then
  GENERATED_TOKEN="$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")"
  TMP_ENV="$(mktemp "${ENV_FILE}.XXXXXX")"
  chmod 600 "${TMP_ENV}"
  grep -vE '^AFK_TOKEN=' "${ENV_FILE}" > "${TMP_ENV}" || true
  printf 'AFK_TOKEN=%s\n' "${GENERATED_TOKEN}" >> "${TMP_ENV}"
  mv "${TMP_ENV}" "${ENV_FILE}"
  ok "AFK_TOKEN généré dans ${ENV_FILE} (ne le partage pas)"
else
  ok "AFK_TOKEN déjà configuré"
fi

hdr "Commande CLI"
chmod +x "${AFK_REPO_DIR}/afk.sh"
if [ -n "${AFK_BIN_DIR:-}" ]; then
  BIN_DIR="${AFK_BIN_DIR}"
elif [ "$(id -u)" -eq 0 ] && [[ ":${PATH}:" == *":/usr/local/bin:"* ]]; then
  BIN_DIR="/usr/local/bin"
else
  BIN_DIR="${HOME}/.local/bin"
fi
mkdir -p "${BIN_DIR}"
INSTALL_BIN="${BIN_DIR}/afk"
if [ -L "${INSTALL_BIN}" ] && [ "$(readlink "${INSTALL_BIN}")" = "${AFK_REPO_DIR}/afk.sh" ]; then
  ok "Commande afk déjà liée (${INSTALL_BIN})"
elif [ -e "${INSTALL_BIN}" ] || [ -L "${INSTALL_BIN}" ]; then
  die "${INSTALL_BIN} existe déjà — choisis un autre répertoire avec AFK_BIN_DIR."
else
  ln -sT "${AFK_REPO_DIR}/afk.sh" "${INSTALL_BIN}"
  ok "Commande afk liée dans ${INSTALL_BIN}"
fi
case ":${PATH}:" in
  *":${BIN_DIR}:"*) ;;
  *)
    warn "${BIN_DIR} n'est pas dans ton PATH actuel."
    info "Lance dans cette session : export PATH=\"${BIN_DIR}:\$PATH\""
    info "Ou utilise directement : ${AFK_REPO_DIR}/afk.sh <commande>"
    ;;
esac

hdr "Installation terminée"
cat <<EOF
Prochaines étapes :
  afk env set HOST monserveur.aternos.me
  afk start
  afk status
  afk dashboard   # jeton dans ${ENV_FILE}, clé AFK_TOKEN
EOF
