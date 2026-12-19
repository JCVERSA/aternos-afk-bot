#!/usr/bin/env bash
# ============================================================================
#  afk — CLI du bot Aternos AFK et de son panneau web local
#    afk start | stop | restart | status | logs [filtre] | auth | setup | env | dashboard | doctor | version | update | uninstall
# ============================================================================
set -euo pipefail

AFK_SRC="${BASH_SOURCE[0]}"
AFK_INVOKED_AS=""
if [[ "${AFK_SRC}" == */* ]] && [ -L "${AFK_SRC}" ]; then
  AFK_INVOKED_AS="$(cd "$(dirname "${AFK_SRC}")" && pwd)/$(basename "${AFK_SRC}")"
fi
while [ -L "${AFK_SRC}" ]; do
  AFK_DIR="$(cd "$(dirname "${AFK_SRC}")" && pwd)"
  AFK_SRC="$(readlink "${AFK_SRC}")"
  case "${AFK_SRC}" in /*) ;; *) AFK_SRC="${AFK_DIR}/${AFK_SRC}" ;; esac
done
AFK_SCRIPT_DIR="$(cd "$(dirname "${AFK_SRC}")" && pwd -P)"

if [ -f "${AFK_SCRIPT_DIR}/package.json" ]; then
  APP_DIR="${AFK_SCRIPT_DIR}"
  AFK_ROOT="${AFK_HOME:-${APP_DIR}}"
else
  APP_DIR="$(cd "${AFK_SCRIPT_DIR}/.." && pwd)"
  AFK_ROOT="${AFK_HOME:-${APP_DIR}/${AFK_DIR_NAME:-aternos-afk-bot}}"
fi

ENV_FILE="${AFK_ROOT}/.env"
PID_FILE="${AFK_ROOT}/data/afk.pid"
LOG_FILE="${AFK_ROOT}/data/afk.log"
ENTRY_FILE="${APP_DIR}/index.js"

C_BOLD=$'\033[1m'; C_CYAN=$'\033[36m'; C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'
C_RED=$'\033[31m'; C_DIM=$'\033[2m'; C_RESET=$'\033[0m'

ok()   { printf " ${C_GREEN}✔${C_RESET} %s\n" "$1"; }
ko()   { printf " ${C_RED}✖${C_RESET} %s\n" "$1" >&2; }
warn() { printf " ${C_YELLOW}!!${C_RESET} %s\n" "$1"; }
info() { printf " ${C_CYAN}ℹ${C_RESET} %s\n" "$1"; }
hdr()  { printf "\n${C_BOLD}%s${C_RESET}\n" "$1"; }
die()  { ko "$1"; exit 1; }

ENV_KEYS=(
  "EDITION|Édition Minecraft : java (défaut) ou bedrock"
  "HOST|Adresse du serveur Aternos (ex: monserveur.aternos.me)"
  "PORT|Port Minecraft (vide = 25565 en Java, 19132 UDP en Bedrock)"
  "USERNAME|Nom du bot in-game (Java et Bedrock offline ; défaut AFK_Bot)"
  "VERSION|Version Minecraft (vide = détection auto recommandée)"
  "BEDROCK_AUTH|Auth Bedrock : microsoft (défaut) ou offline (serveur online-mode=false)"
  "BEDROCK_AI_ENABLED|Chat IA .ia (Bedrock 1.20.80, false par défaut)"
  "BEDROCK_AI_PROVIDER|Fournisseur IA : gemini (défaut) ou nvidia"
  "BEDROCK_AI_MODEL|Modèle IA (vide = modèle par défaut du fournisseur)"
  "BEDROCK_AI_PLAYERS|Joueurs autorisés, séparés par des virgules"
  "BEDROCK_AI_ALLOW_ALL|Autoriser tous les joueurs (true/false, défaut false)"
  "BEDROCK_AI_PROMPT|Consigne personnalisée (vide = consigne Minecraft en français)"
  "GEMINI_API_KEY|Clé API Gemini (saisis-la dans le menu afk env)"
  "NVIDIA_API_KEY|Clé API NVIDIA NIM (saisis-la dans le menu afk env)"
  "AFK_INTERVAL_MS|Intervalle entre sauts en ms — Java uniquement (défaut 10000)"
  "AFK_JUMP_DURATION_MS|Durée du saut en ms — Java uniquement (défaut 500)"
  "RECONNECT_ENABLED|Reconnexion auto (true/false, défaut true)"
  "RECONNECT_BASE_DELAY_MS|Délai de base reconnexion ms (défaut 5000)"
  "RECONNECT_MAX_DELAY_MS|Délai max reconnexion ms (défaut 60000)"
  "RECONNECT_MAX_ATTEMPTS|Max tentatives (0 = infini, défaut 0)"
  "HTTP_PORT|Port du panneau local 127.0.0.1 (défaut 3000)"
  "AFK_TOKEN|Jeton secret du panneau web (32 caractères min.)"
)

is_allowed_key() {
  local line
  for line in "${ENV_KEYS[@]}"; do
    [ "${line%%|*}" = "$1" ] && return 0
  done
  return 1
}

env_value() {
  [ -f "${ENV_FILE}" ] || return 0
  local v
  v="$(grep -E "^$1=" "${ENV_FILE}" 2>/dev/null | tail -n 1 | cut -d= -f2- || true)"
  v="${v#\"}"; v="${v%\"}"
  printf '%s' "${v}"
}

is_ai_api_key() {
  [[ "$1" == GEMINI_API_KEY || "$1" == NVIDIA_API_KEY ]]
}

env_masked() {
  local v; v="$(env_value "$1")"
  [ -z "${v}" ] && { printf "${C_DIM}(non réglée)${C_RESET}"; return 0; }
  if is_ai_api_key "$1"; then
    printf '••••••••'
  elif [[ "$1" == AFK_TOKEN || "$1" == PASSWORD ]]; then
    printf "••••••••${C_DIM}(%s caractères)${C_RESET}" "${#v}"
  else
    printf '%s' "${v}"
  fi
}

env_trim() {
  local v="$1"
  v="${v#"${v%%[![:space:]]*}"}"
  v="${v%"${v##*[![:space:]]}"}"
  printf '%s' "${v}"
}

env_write() {
  local key="$1" val="$2"
  is_allowed_key "${key}" || die "Clé non autorisée : ${key}"
  case "${val}" in *$'\n'*|*$'\r'*) die "Valeur multi-ligne interdite" ;; esac
  mkdir -p "$(dirname "${ENV_FILE}")"
  [ -f "${ENV_FILE}" ] || install -m 600 /dev/null "${ENV_FILE}"
  local tmp
  tmp="$(mktemp "${ENV_FILE}.XXXXXX")"
  chmod 600 "${tmp}"
  grep -vE "^${key}=" "${ENV_FILE}" > "${tmp}" || true
  if [ -n "${val}" ]; then
    printf '%s=%s\n' "${key}" "${val}" >> "${tmp}"
  fi
  mv "${tmp}" "${ENV_FILE}"
}

http_port() {
  local p; p="$(env_value HTTP_PORT)"
  printf '%s' "${p:-3000}"
}

bot_edition() {
  local ed; ed="$(env_value EDITION)"
  printf '%s' "${ed:-java}"
}

bedrock_auth_mode() {
  local mode; mode="$(env_value BEDROCK_AUTH)"
  printf '%s' "${mode:-microsoft}"
}

deps_present() {
  [ -d "${APP_DIR}/node_modules/mineflayer" ] && \
  [ -d "${APP_DIR}/node_modules/bedrock-protocol" ] && \
  [ -d "${APP_DIR}/node_modules/prismarine-auth" ] && \
  [ -d "${APP_DIR}/node_modules/express" ] && \
  [ -d "${APP_DIR}/node_modules/dotenv" ]
}

supervisor_pid() {
  [ -f "${PID_FILE}" ] || return 1
  local pid; pid="$(cat "${PID_FILE}" 2>/dev/null || true)"
  case "${pid}" in ''|*[!0-9]*) rm -f "${PID_FILE}"; return 1 ;; esac
  if ! kill -0 "${pid}" 2>/dev/null; then
    rm -f "${PID_FILE}"
    return 1
  fi
  if [ -r "/proc/${pid}/cmdline" ]; then
    if ! tr '\0' ' ' < "/proc/${pid}/cmdline" 2>/dev/null | grep -Fq "${ENTRY_FILE}"; then
      rm -f "${PID_FILE}"
      return 1
    fi
  fi
  printf '%s\n' "${pid}"
}

cmd_setup() {
  local force=0
  case "${1:-}" in
    "") ;;
    --force|-f) force=1 ;;
    *) die "Usage : ${0##*/} setup [--force]" ;;
  esac
  hdr "Setup AFK Bot"
  command -v node >/dev/null 2>&1 || die "node introuvable — installe Node.js ≥ 22"
  if [ "${force}" -eq 0 ] && deps_present; then
    ok "Dépendances déjà présentes"
  else
    local mem="${AFK_NPM_MEMORY_MB:-384}"
    info "Installation npm (heap plafonnée à ${mem} Mo)..."
    ( cd "${APP_DIR}" && NODE_OPTIONS="--max-old-space-size=${mem}" \
        npm ci --omit=dev --ignore-scripts --no-audit --no-fund --no-progress --maxsockets=3 ) || \
    ( cd "${APP_DIR}" && NODE_OPTIONS="--max-old-space-size=${mem}" \
        npm install --omit=dev --ignore-scripts --no-audit --no-fund --no-progress --maxsockets=3 ) || \
      die "npm install a échoué"
  fi
  mkdir -p "${AFK_ROOT}/data"
  ok "Setup terminé"
}

cmd_auth() {
  command -v node >/dev/null 2>&1 || die "node introuvable — installe Node.js ≥ 22"
  [ -d "${APP_DIR}/node_modules/prismarine-auth" ] || cmd_setup
  AFK_HOME="${AFK_ROOT}" node "${APP_DIR}/bedrock-auth-cli.js" "$@"
}

cmd_start() {
  local pid
  if pid="$(supervisor_pid)"; then
    ok "AFK Bot tourne déjà (PID ${pid}) — ${0##*/} restart pour relancer"
    return 0
  fi
  mkdir -p "${AFK_ROOT}/data"
  deps_present || cmd_setup
  [ -f "${ENV_FILE}" ] || die ".env manquant — lance scripts/install-afk.sh ou ${0##*/} env"
  local tok; tok="$(env_value AFK_TOKEN)"
  [ "${#tok}" -ge 32 ] || die "AFK_TOKEN manquant ou < 32 caractères — lance scripts/install-afk.sh ou ${0##*/} env set AFK_TOKEN <secret>"

  export AFK_HOME="${AFK_ROOT}"
  nohup node "${ENTRY_FILE}" >> "${LOG_FILE}" 2>&1 </dev/null &
  pid=$!
  printf '%s\n' "${pid}" > "${PID_FILE}"

  local i
  for i in 1 2 3 4 5 6; do
    if ! kill -0 "${pid}" 2>/dev/null; then
      rm -f "${PID_FILE}"
      ko "Le processus est mort au démarrage — consulte ${LOG_FILE}"
      return 1
    fi
    if curl -fsS -m 1 "http://127.0.0.1:$(http_port)/health" 2>/dev/null | grep -Eq '"pid":'"${pid}"'([,}])'; then
      ok "AFK Bot lancé (PID ${pid})"
      info "Panneau : http://127.0.0.1:$(http_port) · logs : ${0##*/} logs"
      return 0
    fi
    sleep 0.5
  done
  ko "Le panneau n'a pas répondu sur le port $(http_port) — consulte ${LOG_FILE}"
  return 1
}

cmd_stop() {
  local pid
  if ! pid="$(supervisor_pid)"; then
    ok "AFK Bot déjà arrêté"
    rm -f "${PID_FILE}"
    return 0
  fi
  hdr "Arrêt de AFK Bot…"
  kill "${pid}" 2>/dev/null || true
  local i
  for i in 1 2 3 4 5 6 7 8 9 10; do
    kill -0 "${pid}" 2>/dev/null || break
    sleep 0.5
  done
  if kill -0 "${pid}" 2>/dev/null; then
    kill -9 "${pid}" 2>/dev/null || true
  fi
  rm -f "${PID_FILE}"
  ok "AFK Bot arrêté"
}

cmd_restart() { cmd_stop; cmd_start; }

cmd_status() {
  hdr "AFK Bot — Aternos Server Keep-Alive"
  local pid port edition
  port="$(http_port)"
  edition="$(bot_edition)"
  if pid="$(supervisor_pid)"; then
    printf " processus  : ${C_GREEN}PID %s${C_RESET}\n" "${pid}"
    local health
    health="$(curl -fsS -m 3 "http://127.0.0.1:${port}/health" 2>/dev/null || true)"
    if [ -n "${health}" ]; then
      local state uptime active_edition
      state="$(printf '%s' "${health}" | sed -n 's/.*"bot":"\([^"]*\)".*/\1/p')"
      active_edition="$(printf '%s' "${health}" | sed -n 's/.*"edition":"\([^"]*\)".*/\1/p')"
      if [ -n "${active_edition}" ]; then printf ' édition active : %s\n' "${active_edition}"; fi
      uptime="$(printf '%s' "${health}" | sed -n 's/.*"uptimeSeconds":\([0-9]*\).*/\1/p')"
      printf " panneau    : ${C_GREEN}http://127.0.0.1:%s${C_RESET} — bot ${C_BOLD}%s${C_RESET} (uptime %s min)\n" \
        "${port}" "${state:-?}" "$(( ${uptime:-0} / 60 ))"
      if [ "${active_edition}" = bedrock ]; then
        local ai_state ai_provider
        case "$(printf '%s' "${health}" | sed -n 's/.*"aiState":"\([^"]*\)".*/\1/p')" in
          enabled) ai_state='activé' ;;
          disabled) ai_state='désactivé' ;;
          waiting) ai_state='en attente de connexion Bedrock' ;;
          misconfigured) ai_state='configuration IA incomplète ou invalide' ;;
          unsupported) ai_state='version non prise en charge (Bedrock 1.20.80 uniquement)' ;;
          *) ai_state='état inconnu' ;;
        esac
        case "$(printf '%s' "${health}" | sed -n 's/.*"aiProvider":"\([^"]*\)".*/\1/p')" in
          gemini) ai_provider=' · Gemini' ;;
          nvidia) ai_provider=' · NVIDIA NIM' ;;
          *) ai_provider='' ;;
        esac
        printf ' chat IA    : %s%s\n' "${ai_state}" "${ai_provider}"
      fi
    else
      printf " panneau    : ${C_RED}injoignable sur 127.0.0.1:%s${C_RESET}\n" "${port}"
    fi
  else
    printf " processus  : ${C_RED}arrêté${C_RESET}\n"
  fi
  local mc_port default_port=25565
  mc_port="$(env_value PORT)"
  printf ' édition configurée : %s\n' "${edition}"
  if [ "${edition}" = bedrock ]; then
    default_port=19132
    printf ' auth Bedrock : %s · sauts désactivés\n' "$(bedrock_auth_mode)"
  else
    printf ' intervalle : %sms (saut %sms)\n' "$(env_value AFK_INTERVAL_MS)" "$(env_value AFK_JUMP_DURATION_MS)"
  fi
  printf ' serveur    : %s:%s\n' "$(env_masked HOST)" "${mc_port:-${default_port}}"
  if [ "${edition}" != bedrock ] || [ "$(bedrock_auth_mode)" = offline ]; then
    local username; username="$(env_value USERNAME)"
    printf ' username   : %s\n' "${username:-AFK_Bot}"
  fi
  printf " jeton      : %s\n" "$(env_masked AFK_TOKEN)"
  if [ -f "${LOG_FILE}" ]; then info "log : ${LOG_FILE}"; fi
}

cmd_logs() {
  [ -f "${LOG_FILE}" ] || die "Pas de log (${LOG_FILE})"
  if [ $# -ge 1 ]; then
    info "Filtre : $1 (Ctrl+C pour quitter)"
    tail -n 200 -f "${LOG_FILE}" | grep --line-buffered -iF -- "$1"
  else
    info "Suivi de ${LOG_FILE} (Ctrl+C pour quitter)"
    tail -n 100 -f "${LOG_FILE}"
  fi
}

cmd_env() {
  local sub="${1:-menu}"
  case "${sub}" in
    list)
      hdr "Configuration (.env)"
      [ -f "${ENV_FILE}" ] || { warn "Aucun .env"; return 0; }
      local line k desc
      for line in "${ENV_KEYS[@]}"; do
        k="${line%%|*}"; desc="${line#*|}"
        printf " ${C_BOLD}%-24s${C_RESET} = %s\n    ${C_DIM}%s${C_RESET}\n" "${k}" "$(env_masked "${k}")" "${desc}"
      done
      ;;
    set)
      [ $# -ge 3 ] || die "Usage : ${0##*/} env set CLE valeur"
      local val; val="$(env_trim "$3")"
      [ -n "${val}" ] || die "Valeur vide — utilise ${0##*/} env unset $2"
      env_write "$2" "${val}"
      ok "$2 enregistrée (pense à ${0##*/} restart)"
      ;;
    get)
      [ $# -ge 2 ] || die "Usage : ${0##*/} env get CLE"
      is_allowed_key "$2" || die "Clé non autorisée : $2"
      if is_ai_api_key "$2"; then env_masked "$2"; else env_value "$2"; fi
      printf '\n'
      ;;
    unset)
      [ $# -ge 2 ] || die "Usage : ${0##*/} env unset CLE"
      env_write "$2" ""
      ok "$2 supprimée"
      ;;
    edit)
      [ -f "${ENV_FILE}" ] || install -m 600 /dev/null "${ENV_FILE}"
      "${EDITOR:-nano}" "${ENV_FILE}"
      chmod 600 "${ENV_FILE}"
      ;;
    menu|*)
      hdr "Configuration .env"
      [ -f "${ENV_FILE}" ] || install -m 600 /dev/null "${ENV_FILE}"
      while true; do
        echo
        local i=1 line k
        for line in "${ENV_KEYS[@]}"; do
          k="${line%%|*}"
          printf " ${C_BOLD}%2d)${C_RESET} %-24s %s\n" "${i}" "${k}" "$(env_masked "${k}")"
          i=$((i + 1))
        done
        echo "  0) Terminer"
        read -r -p "Numéro à modifier (0=quitter) : " choice || break
        [ "${choice:-0}" = "0" ] && break
        local chosen=""
        i=1
        for line in "${ENV_KEYS[@]}"; do
          [ "${i}" = "${choice}" ] && chosen="${line%%|*}"
          i=$((i + 1))
        done
        [ -n "${chosen}" ] || { warn "Choix invalide"; continue; }
        local val=""
        if [ "${chosen}" = "AFK_TOKEN" ] || is_ai_api_key "${chosen}"; then
          read -r -s -p "Valeur pour ${chosen} (vide = supprimer) : " val || break
          echo
        else
          read -r -p "Valeur pour ${chosen} (vide = supprimer) : " val || break
        fi
        val="$(env_trim "${val}")"
        env_write "${chosen}" "${val}"
        ok "${chosen} mise à jour"
      done
      ok "Terminé — pense à : ${0##*/} restart"
      ;;
  esac
}

cmd_dashboard() {
  local url="http://127.0.0.1:$(http_port)"
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "${url}" >/dev/null 2>&1 &
  elif command -v open >/dev/null 2>&1; then
    open "${url}" >/dev/null 2>&1 &
  fi
  info "Panneau : ${url}"
}

cmd_doctor() {
  hdr "AFK Bot — Diagnostic"
  local issues=0
  if command -v node >/dev/null 2>&1; then
    local major; major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
    [ "${major}" -ge 22 ] && ok "Node.js $(node -v)" || { ko "Node.js $(node -v) < 22"; issues=$((issues + 1)); }
  else
    ko "Node.js absent"; issues=$((issues + 1))
  fi
  [ -f "${ENTRY_FILE}" ] && ok "index.js présent" || { ko "index.js manquant"; issues=$((issues + 1)); }
  deps_present && ok "Dépendances npm présentes" || { ko "Dépendances manquantes (afk setup)"; issues=$((issues + 1)); }
  case "$(bot_edition)" in
    java) ok "Minecraft Java" ;;
    bedrock)
      if (cd "${APP_DIR}" && node -e "require('./bedrock-runtime').loadProtocol()") >/dev/null 2>&1; then
        ok "Minecraft Bedrock · transport RakNet disponible"
      else
        ko "Transport Bedrock indisponible (consulte le README)"; issues=$((issues + 1))
      fi
      case "$(bedrock_auth_mode)" in
        microsoft)
          if [ -d "${AFK_ROOT}/data/bedrock-auth" ] && [ "$(stat -c '%a' "${AFK_ROOT}/data/bedrock-auth" 2>/dev/null || true)" != 700 ]; then
            warn "Dossier de session Microsoft non privé (mode 700 attendu)"
          fi
          if ! (cd "${APP_DIR}" && node -e 'process.exitCode = require("./bedrock-auth").hasCachedSession(process.argv[1]) ? 0 : 1' "${AFK_ROOT}") >/dev/null 2>&1; then
            warn "Session Microsoft non détectée : lance afk auth"
          fi
          ;;
        offline) ok "Mode hors ligne explicite (serveur online-mode=false)" ;;
        *) ko "BEDROCK_AUTH doit être microsoft ou offline"; issues=$((issues + 1)) ;;
      esac
      ;;
    *) ko "EDITION doit être java ou bedrock"; issues=$((issues + 1)) ;;
  esac
  [ -f "${ENV_FILE}" ] && ok ".env présent (mode $(stat -c '%a' "${ENV_FILE}" 2>/dev/null || echo '?'))" || { ko ".env manquant"; issues=$((issues + 1)); }
  local host tok
  host="$(env_value HOST)"
  tok="$(env_value AFK_TOKEN)"
  [ -n "${host}" ] && [ "${host}" != "your-server.aternos.me" ] && ok "HOST configuré (${host})" || warn "HOST à configurer (afk env set HOST monserveur.aternos.me)"
  [ "${#tok}" -ge 32 ] && ok "AFK_TOKEN configuré (${#tok} caractères)" || { ko "AFK_TOKEN manquant ou < 32 caractères"; issues=$((issues + 1)); }
  if pid="$(supervisor_pid)"; then
    ok "Processus actif (PID ${pid})"
  else
    warn "Processus arrêté"
  fi
  [ "${issues}" -eq 0 ] && ok "Aucun blocage détecté" || ko "${issues} problème(s)"
  return "${issues}"
}

cmd_version() {
  hdr "Version AFK Bot"
  printf "  Commit : %s\n" "$(git -C "${APP_DIR}" log -1 --format='%h %s (%ci)' 2>/dev/null || echo 'inconnu')"
  printf "  Node   : %s\n" "$(node -v 2>/dev/null || echo '?')"
}

cmd_update() {
  if [ $# -eq 1 ] && { [ "$1" = "-h" ] || [ "$1" = "--help" ]; }; then
    printf 'Usage : %s update (ou %s up)\n' "${0##*/}" "${0##*/}"
    printf 'Met à jour depuis Git (fast-forward uniquement), réinstalle les dépendances si besoin et redémarre si le bot tournait.\n'
    return 0
  elif [ $# -gt 0 ]; then
    die "Usage : ${0##*/} update (ou ${0##*/} up)"
  fi

  hdr "Mise à jour de AFK Bot"
  command -v git >/dev/null 2>&1 || die "git introuvable — impossible de mettre à jour."
  [ -e "${APP_DIR}/.git" ] || die "Cette installation n'est pas un dépôt Git — réinstalle-la avec scripts/install-afk.sh."
  local status branch remote upstream_branch old_head new_head was_running=0 pid cli_bin changed_files
  status="$(git -C "${APP_DIR}" status --porcelain --untracked-files=normal)" || die "Impossible de vérifier l'état du dépôt."
  [ -z "${status}" ] || die "Modifications locales détectées dans ${APP_DIR} — mets-les de côté avant de mettre à jour."
  branch="$(git -C "${APP_DIR}" symbolic-ref --quiet --short HEAD 2>/dev/null || true)"
  [ -n "${branch}" ] || die "HEAD détachée dans ${APP_DIR} — bascule sur une branche (ex. git checkout main) avant de mettre à jour."
  remote="$(git -C "${APP_DIR}" config --get "branch.${branch}.remote" 2>/dev/null || true)"
  [ -n "${remote}" ] || remote="origin"
  upstream_branch="$(git -C "${APP_DIR}" config --get "branch.${branch}.merge" 2>/dev/null || true)"
  upstream_branch="${upstream_branch:-refs/heads/${branch}}"
  old_head="$(git -C "${APP_DIR}" rev-parse HEAD)"

  info "Récupération de ${remote}/${upstream_branch#refs/heads/}..."
  git -C "${APP_DIR}" fetch -- "${remote}" "${upstream_branch}" || die "Échec de la récupération depuis le dépôt distant."
  git -C "${APP_DIR}" merge --ff-only --no-autostash --no-overwrite-ignore FETCH_HEAD || die "Mise à jour refusée : le fast-forward ne peut pas être appliqué sans conflit."

  new_head="$(git -C "${APP_DIR}" rev-parse HEAD)"
  if [ "${old_head}" = "${new_head}" ]; then
    ok "Déjà à jour : $(git -C "${APP_DIR}" log -1 --format='%h %s')"
    return 0
  fi

  cli_bin="${APP_DIR}/afk.sh"
  [ -f "${cli_bin}" ] || die "CLI introuvable après la mise à jour Git."

  changed_files="$(git -C "${APP_DIR}" diff --name-only "${old_head}" "${new_head}" -- package.json package-lock.json)" || die "Impossible de vérifier les changements de dépendances."
  if pid="$(supervisor_pid)"; then
    was_running=1
    cmd_stop
  fi

  if [ -n "${changed_files}" ]; then
    info "Dépendances modifiées — mise à jour npm..."
    bash "${cli_bin}" setup --force || die "Code mis à jour, mais l’installation npm a échoué. Relance ${0##*/} setup --force avant de démarrer."
  fi

  if [ "${was_running}" -eq 1 ]; then
    bash "${cli_bin}" start || die "Code mis à jour, mais le redémarrage a échoué. Consulte ${LOG_FILE}."
  fi
  ok "Mise à jour : $(git -C "${APP_DIR}" rev-parse --short "${old_head}") -> $(git -C "${APP_DIR}" log -1 --format='%h %s')"
}

cmd_uninstall() {
  local script="${APP_DIR}/scripts/uninstall-afk.sh"
  [ -f "${script}" ] || die "Script de désinstallation introuvable : ${script}"
  export AFK_INVOKED_AS
  exec bash "${script}" "$@"
}

cmd_help() {
  cat <<EOF
${C_BOLD}afk${C_RESET} — Gestionnaire Aternos AFK Bot

  ${C_CYAN}afk start${C_RESET}              Démarre le panneau et le bot
  ${C_CYAN}afk stop${C_RESET}               Arrête le bot et le panneau
  ${C_CYAN}afk restart${C_RESET}            Redémarre
  ${C_CYAN}afk status${C_RESET}             État du processus et du panneau
  ${C_CYAN}afk logs [filtre]${C_RESET}      Logs en direct (filtre texte optionnel)
  ${C_CYAN}afk auth${C_RESET}               Connecte ton compte Microsoft pour Bedrock (terminal uniquement)
  ${C_CYAN}afk setup [--force]${C_RESET}    Installe ou réinstalle les dépendances npm
  ${C_CYAN}afk env [list|set|get|unset|edit]${C_RESET}  Gère .env
  ${C_CYAN}afk dashboard${C_RESET}          Affiche / ouvre http://127.0.0.1:$(http_port)
  ${C_CYAN}afk doctor${C_RESET}             Diagnostic complet
  ${C_CYAN}afk version${C_RESET}            Version du dépôt et de Node.js
  ${C_CYAN}afk update | afk up${C_RESET}    Met à jour depuis Git (fast-forward uniquement) et redémarre si besoin
  ${C_CYAN}afk uninstall${C_RESET}          Arrête le bot et retire le lien CLI (dossier et données conservés)
EOF
}

case "${1:-help}" in
  start)     shift || true; cmd_start "$@" ;;
  stop)      shift || true; cmd_stop "$@" ;;
  restart)   shift || true; cmd_restart "$@" ;;
  status)    shift || true; cmd_status "$@" ;;
  logs)      shift || true; cmd_logs "$@" ;;
  auth)      shift || true; cmd_auth "$@" ;;
  setup)     shift || true; cmd_setup "$@" ;;
  env)       shift || true; cmd_env "$@" ;;
  dashboard) shift || true; cmd_dashboard "$@" ;;
  doctor)    shift || true; cmd_doctor "$@" ;;
  version)   shift || true; cmd_version "$@" ;;
  update|up) shift || true; cmd_update "$@" ;;
  uninstall) shift || true; cmd_uninstall "$@" ;;
  help|*)    cmd_help ;;
esac
