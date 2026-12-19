#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf '%s\n' 'Usage : afk uninstall' \
    'Arrête le bot et son panneau, puis retire le lien CLI. Le dossier, .env et les journaux sont conservés.'
}

if [ "$#" -ne 0 ]; then
  if [ "$#" -eq 1 ] && [[ "$1" == -h || "$1" == --help ]]; then usage; exit 0; fi
  usage >&2
  exit 2
fi

die() { printf '%s\n' "$1" >&2; exit 1; }

app_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
entry="${app_dir}/index.js"
pid_file="${AFK_HOME:-${app_dir}}/data/afk.pid"

# Match the exact Node command launched by `afk start`.
is_afk_process() {
  local -a args=()
  { mapfile -d '' -t args < "/proc/$1/cmdline"; } 2>/dev/null || return 1
  [ "${#args[@]}" -eq 2 ] && [ "${args[0]##*/}" = node ] && [ "${args[1]}" = "${entry}" ]
}

if [ -f "${pid_file}" ]; then
  [ -d /proc/self ] || die 'Impossible de vérifier le processus sans /proc : lien conservé.'
  pid="$(cat -- "${pid_file}" 2>/dev/null || true)"
  if [[ "${pid}" =~ ^[1-9][0-9]{0,9}$ ]] && [ "${pid}" -le 2147483647 ] && \
     [ -d "/proc/${pid}" ] && is_afk_process "${pid}"; then
    kill -TERM "${pid}" || die "Impossible d’arrêter le bot (PID ${pid}) : lien conservé."
    for ((i = 0; i < 24; i++)); do
      is_afk_process "${pid}" || break
      sleep 0.25
    done
    if is_afk_process "${pid}"; then
      die 'Le bot ne s’est pas arrêté : lien et fichier PID conservés.'
    fi
    printf 'Bot et panneau arrêtés (PID %s).\n' "${pid}"
  fi
  rm -- "${pid_file}"
fi

removed=0
for link in "${AFK_BIN_DIR:+${AFK_BIN_DIR}/afk}" /usr/local/bin/afk "${HOME}/.local/bin/afk" "${AFK_INVOKED_AS:-}"; do
  [ "${link##*/}" = afk ] && [ -L "${link}" ] || continue
  # The installer writes an absolute symlink to this exact checkout.
  if [ "$(readlink -- "${link}")" = "${app_dir}/afk.sh" ]; then
    rm -- "${link}" || die "Impossible de supprimer le lien ${link} (permissions insuffisantes ?)."
    printf 'Lien retiré : %s\n' "${link}"
    removed=1
  fi
done
if [ "${removed}" -eq 0 ]; then
  printf '%s\n' 'Aucun lien afk appartenant à cette installation trouvé.'
fi
printf 'Dossier conservé (dont .env et journaux) : %s\n' "${app_dir}"
