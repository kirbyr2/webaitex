#!/usr/bin/env bash
# Manage the WebAiTeX background service of the current user.
#
#   scripts/service.sh install [--local|--auth] [--port PORT] [--no-linger]
#                                 write the service definition, enable it and (re)start it
#   scripts/service.sh start | stop | restart
#   scripts/service.sh status     service manager state and `webaitex status`
#   scripts/service.sh logs [-f]  recent log output (-f: follow)
#   scripts/service.sh uninstall  stop and remove the service (settings and data are kept)
#
# Linux and WSL 2: a systemd user unit (~/.config/systemd/user/webaitex.service).
# macOS: a launchd LaunchAgent (~/Library/LaunchAgents/io.github.kirbyr2.webaitex.plist).
#
# Without --local or --auth, `install` keeps the mode of an existing service
# (a new service uses authenticated mode); likewise for --port.
# The service gets this shell's PATH, so it finds node, TeX, claude and codex
# the way this shell does: run `install` again after installing new tools.
# Nothing is installed system-wide and no sudo is used.
#
# Environment: WEBAITEX_SERVICE_NAME (default webaitex) names a separate
# instance; WEBAITEX_CONFIG_DIR, when set at install, is passed to the service.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
name="${WEBAITEX_SERVICE_NAME:-webaitex}"
case "$name" in ""|*[!a-z0-9-]*) echo "error: WEBAITEX_SERVICE_NAME may contain only a-z, 0-9 and -" >&2; exit 2 ;; esac
label="io.github.kirbyr2.$name"
unit_name="$name.service"

die() { echo "error: $*" >&2; exit 1; }

platform() {
  case "$(uname -s)" in
    Darwin) echo macos ;;
    Linux)
      local rel
      rel="$(cat /proc/sys/kernel/osrelease 2>/dev/null || uname -r)"
      case "$rel" in
        *WSL2*|*microsoft-standard*) echo wsl2 ;;
        *[Mm]icrosoft*) echo wsl1 ;;
        *) echo linux ;;
      esac ;;
    MINGW*|MSYS*|CYGWIN*) echo windows ;;
    *) echo unknown ;;
  esac
}

plat="$(platform)"
case "$plat" in
  linux|wsl2|macos) ;;
  wsl1) die "WSL 1 is not supported. Convert the distribution in PowerShell: wsl --set-version <distro> 2" ;;
  windows) die "native Windows is not supported. Install and run WebAiTeX inside WSL 2 (see INSTALL_AGENT.md)." ;;
  *) die "unsupported operating system: $(uname -s)" ;;
esac

[ "$(id -u)" != 0 ] || die "run this as the unprivileged user that runs WebAiTeX, not as root."

unit_path="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/$unit_name"
plist_path="$HOME/Library/LaunchAgents/$label.plist"
mac_log_dir="$HOME/Library/Logs/WebAiTeX"
mac_log="$mac_log_dir/$name.log"

definition() { if [ "$plat" = macos ]; then echo "$plist_path"; else echo "$unit_path"; fi; }

# ---------------------------------------------------------------------------
# systemd (Linux, WSL 2)

need_systemd() {
  if [ -d /run/systemd/system ] && systemctl --user show-environment >/dev/null 2>&1; then return 0; fi
  if [ "$plat" = wsl2 ]; then
    cat >&2 <<'EOF'
error: systemd is not running in this WSL 2 distribution.
Enable it, then restart WSL:
  1. In WSL:        printf '[boot]\nsystemd=true\n' | sudo tee -a /etc/wsl.conf
  2. In PowerShell: wsl --shutdown
  3. Open the distribution again and rerun this command.
EOF
  else
    echo "error: no systemd user manager is available (systemctl --user failed)." >&2
    echo "Log in through a normal session (or SSH), or enable lingering: loginctl enable-linger $USER" >&2
  fi
  exit 1
}

# Quote a value for a systemd unit (double quotes; % is a specifier).
sd_quote() { local v="$1"; v="${v//\\/\\\\}"; v="${v//\"/\\\"}"; v="${v//%/%%}"; printf '"%s"' "$v"; }

# ---------------------------------------------------------------------------
# launchd (macOS)

xml_escape() { local v="$1"; v="${v//&/&amp;}"; v="${v//</&lt;}"; v="${v//>/&gt;}"; v="${v//\"/&quot;}"; printf '%s' "$v"; }

mac_domain() {
  local uid; uid="$(id -u)"
  # The GUI domain exists while the user is logged in at the console; over SSH only the user domain may exist.
  if launchctl print "gui/$uid" >/dev/null 2>&1; then echo "gui/$uid"; else echo "user/$uid"; fi
}

mac_loaded() { launchctl print "$(mac_domain)/$label" >/dev/null 2>&1; }

mac_unload() {
  local d; d="$(mac_domain)"
  launchctl bootout "$d/$label" >/dev/null 2>&1 || true
  # bootout returns before the job is fully removed.
  local i=0
  while mac_loaded && [ "$i" -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
}

mac_load() {
  local d; d="$(mac_domain)"
  launchctl bootstrap "$d" "$plist_path" || die "launchctl bootstrap $d $plist_path failed"
  launchctl enable "$d/$label" >/dev/null 2>&1 || true
}

# ---------------------------------------------------------------------------
# PATH and options for the service

service_path() {
  local p="$PATH" out="" dir
  # macOS: MacTeX's stable link directory.
  if [ "$plat" = macos ] && [ -d /Library/TeX/texbin ]; then
    case ":$p:" in *":/Library/TeX/texbin:"*) ;; *) p="$p:/Library/TeX/texbin" ;; esac
  fi
  # The directory of the node used now comes first, so the service runs the same Node.js.
  local nodedir; nodedir="$(dirname "$(command -v node)")"
  out="$nodedir"
  local IFS=:
  for dir in $p; do
    [ -n "$dir" ] || continue
    [ "$dir" = "$nodedir" ] && continue
    # WSL: Windows directories (/mnt/c/...) are slow to search and must not shadow Linux tools.
    if [ "$plat" = wsl2 ]; then case "$dir" in /mnt/[a-zA-Z]/*) continue ;; esac; fi
    case ":$out:" in *":$dir:"*) ;; *) out="$out:$dir" ;; esac
  done
  printf '%s' "$out"
}

existing_mode() {
  local f; f="$(definition)"
  [ -f "$f" ] || { echo ""; return; }
  if grep -q -- '--local' "$f"; then echo local; else echo auth; fi
}

existing_port() {
  local f; f="$(definition)"
  [ -f "$f" ] || { echo ""; return; }
  if [ "$plat" = macos ]; then
    # <string>--port</string> followed by <string>PORT</string>
    awk '/<string>--port<\/string>/ { getline; gsub(/.*<string>|<\/string>.*/, ""); print; exit }' "$f"
  else
    sed -n 's/^ExecStart=.* --port \([0-9][0-9]*\).*$/\1/p' "$f" | head -n 1
  fi
}

# ---------------------------------------------------------------------------

cmd_install() {
  local mode="" port="" linger=1
  while [ $# -gt 0 ]; do
    case "$1" in
      --local) mode=local ;;
      --auth) mode=auth ;;
      --port) [ $# -ge 2 ] || die "--port needs a value"; port="$2"; shift ;;
      --no-linger) linger=0 ;;
      *) die "unknown option for install: $1" ;;
    esac
    shift
  done
  [ -n "$mode" ] || mode="$(existing_mode)"
  [ -n "$mode" ] || mode=auth
  [ -n "$port" ] || port="$(existing_port)"
  if [ -n "$port" ]; then
    case "$port" in *[!0-9]*) die "invalid port: $port" ;; esac
    [ "$port" -ge 1 ] && [ "$port" -le 65535 ] || die "invalid port: $port"
  fi
  command -v node >/dev/null 2>&1 || die "node not found on PATH"
  local node; node="$(command -v node)"
  case "$node" in /mnt/*) die "node resolves to a Windows program ($node). Install Node.js inside WSL." ;; esac
  [ -f "$here/dist/index.html" ] || die "the web client is not built. Run scripts/install.sh first."
  local path_value; path_value="$(service_path)"

  if [ "$plat" = macos ]; then
    mkdir -p "$(dirname "$plist_path")" "$mac_log_dir"
    local args="    <string>$(xml_escape "$node")</string>
    <string>$(xml_escape "$here/bin/webaitex.js")</string>
    <string>serve</string>"
    [ "$mode" = local ] && args="$args
    <string>--local</string>"
    [ -n "$port" ] && args="$args
    <string>--port</string>
    <string>$port</string>"
    local tmp="$plist_path.tmp.$$"
    cat > "$tmp" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$label</string>
  <key>ProgramArguments</key>
  <array>
$args
  </array>
  <key>WorkingDirectory</key>
  <string>$(xml_escape "$HOME")</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>$(xml_escape "$path_value")</string>
    <key>HOME</key>
    <string>$(xml_escape "$HOME")</string>
    <key>LANG</key>
    <string>$(xml_escape "${LANG:-en_US.UTF-8}")</string>$( [ -n "${WEBAITEX_CONFIG_DIR:-}" ] && printf '\n    <key>WEBAITEX_CONFIG_DIR</key>\n    <string>%s</string>' "$(xml_escape "$WEBAITEX_CONFIG_DIR")" )
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>5</integer>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardOutPath</key>
  <string>$(xml_escape "$mac_log")</string>
  <key>StandardErrorPath</key>
  <string>$(xml_escape "$mac_log")</string>
</dict>
</plist>
EOF
    if command -v plutil >/dev/null 2>&1; then plutil -lint "$tmp" >/dev/null || { rm -f "$tmp"; die "generated plist is invalid"; }; fi
    mv "$tmp" "$plist_path"
    mac_unload
    mac_load
    launchctl kickstart -k "$(mac_domain)/$label" >/dev/null 2>&1 || true
  else
    need_systemd
    mkdir -p "$(dirname "$unit_path")"
    local exec_start
    exec_start="$(sd_quote "$node") $(sd_quote "$here/bin/webaitex.js") serve"
    [ "$mode" = local ] && exec_start="$exec_start --local"
    [ -n "$port" ] && exec_start="$exec_start --port $port"
    local tmp="$unit_path.tmp.$$"
    cat > "$tmp" <<EOF
[Unit]
Description=WebAiTeX LaTeX workbench ($mode mode)
After=network.target

[Service]
Type=simple
ExecStart=$exec_start
Environment=$(sd_quote "PATH=$path_value")$( [ -n "${WEBAITEX_CONFIG_DIR:-}" ] && printf '\nEnvironment=%s' "$(sd_quote "WEBAITEX_CONFIG_DIR=$WEBAITEX_CONFIG_DIR")" )
NoNewPrivileges=yes
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
EOF
    mv "$tmp" "$unit_path"
    systemctl --user daemon-reload
    systemctl --user enable "$unit_name" >/dev/null
    systemctl --user restart "$unit_name"  # also picks up upgrades
    if [ "$linger" = 1 ] && command -v loginctl >/dev/null 2>&1; then
      if [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null || true)" != yes ]; then
        if loginctl enable-linger "$USER" 2>/dev/null; then echo "Enabled lingering: the service keeps running when you log out and starts at boot."
        else echo "note: could not enable lingering. To keep the service running after logout: sudo loginctl enable-linger $USER"; fi
      fi
    fi
  fi
  echo "Installed the WebAiTeX service ($mode mode) from $here"
  echo "Definition: $(definition)"
  wait_running
}

# Wait until the server answers on its control socket (up to 20 seconds).
wait_running() {
  local i=0
  while [ "$i" -lt 40 ]; do
    if node "$here/bin/webaitex.js" status >/dev/null 2>&1; then node "$here/bin/webaitex.js" status; return 0; fi
    sleep 0.5; i=$((i + 1))
  done
  echo "warning: the service did not report running within 20 seconds. Inspect: scripts/service.sh logs" >&2
  return 1
}

require_installed() { [ -f "$(definition)" ] || die "no WebAiTeX service is installed (run scripts/service.sh install)."; }

cmd_start() {
  require_installed
  if [ "$plat" = macos ]; then mac_loaded || mac_load; launchctl kickstart "$(mac_domain)/$label" >/dev/null 2>&1 || true
  else need_systemd; systemctl --user start "$unit_name"; fi
  wait_running
}

cmd_stop() {
  require_installed
  if [ "$plat" = macos ]; then mac_unload; else need_systemd; systemctl --user stop "$unit_name"; fi
  echo "Stopped."
}

cmd_restart() {
  require_installed
  if [ "$plat" = macos ]; then mac_loaded || mac_load; launchctl kickstart -k "$(mac_domain)/$label" >/dev/null 2>&1 || true
  else need_systemd; systemctl --user restart "$unit_name"; fi
  wait_running
}

cmd_status() {
  if [ ! -f "$(definition)" ]; then echo "No WebAiTeX service is installed ($(definition))."
  elif [ "$plat" = macos ]; then
    echo "launchd: $(mac_domain)/$label  (mode: $(existing_mode))"
    launchctl print "$(mac_domain)/$label" 2>/dev/null | grep -E '^\s*(state|pid|last exit code) =' || echo "  not loaded"
  else
    echo "systemd: $unit_path  (mode: $(existing_mode))"
    systemctl --user --no-pager status "$unit_name" 2>/dev/null | head -n 5 || true
  fi
  node "$here/bin/webaitex.js" status || true
}

cmd_logs() {
  local follow=0
  [ "${1:-}" = -f ] && follow=1
  if [ "$plat" = macos ]; then
    [ -f "$mac_log" ] || die "no log yet: $mac_log"
    if [ "$follow" = 1 ]; then tail -n 100 -f "$mac_log"; else tail -n 200 "$mac_log"; fi
  else
    if [ "$follow" = 1 ]; then journalctl --user -u "$unit_name" -n 100 -f; else journalctl --user -u "$unit_name" -n 200 --no-pager; fi
  fi
}

cmd_uninstall() {
  if [ "$plat" = macos ]; then
    mac_unload
    rm -f "$plist_path"
  else
    if systemctl --user show-environment >/dev/null 2>&1; then systemctl --user disable --now "$unit_name" >/dev/null 2>&1 || true; fi
    rm -f "$unit_path"
    systemctl --user daemon-reload >/dev/null 2>&1 || true
  fi
  echo "Removed the WebAiTeX service $name. Settings and this checkout are kept."
}

case "${1:-}" in
  install) shift; cmd_install "$@" ;;
  start) cmd_start ;;
  stop) cmd_stop ;;
  restart) cmd_restart ;;
  status) cmd_status ;;
  logs) shift; cmd_logs "$@" ;;
  uninstall) cmd_uninstall ;;
  -h|--help|help|"") sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) die "unknown command: $1 (see scripts/service.sh --help)" ;;
esac
