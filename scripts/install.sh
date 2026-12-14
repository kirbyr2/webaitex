#!/usr/bin/env bash
# Build and install WebAiTeX from this checkout for the current (unprivileged) user.
#
#   scripts/install.sh                      install dependencies, build, link `webaitex`
#   scripts/install.sh --service            also install and (re)start the background service
#                                           (always authenticated mode: browser sign-in)
#   scripts/install.sh --service --port N   ... listening on port N
#   scripts/install.sh --check              report the platform and dependencies only
#
# Supported: Linux (x64, arm64), macOS (Intel, Apple Silicon), Windows through
# WSL 2 (run this inside the WSL distribution). The service is a systemd user
# unit on Linux and WSL 2 and a launchd LaunchAgent on macOS; see
# scripts/service.sh. Nothing is installed system-wide and no sudo is used.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
bindir="${WEBAITEX_BIN_DIR:-$HOME/.local/bin}"
service=0
check_only=0
service_args=""
while [ $# -gt 0 ]; do
  case "$1" in
    --service) service=1 ;;
    --check) check_only=1 ;;
    --no-linger) service_args="$service_args $1" ;;
    --port)
      case "${2:-}" in ""|*[!0-9]*) echo "--port needs a numeric value" >&2; exit 2 ;; esac
      service_args="$service_args --port $2"; shift ;;
    -h|--help) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done
if [ -n "$service_args" ] && [ "$service" = 0 ] && [ "$check_only" = 0 ]; then
  echo "--port and --no-linger apply to the service; add --service." >&2
  exit 2
fi

if [ "$(id -u)" = 0 ]; then
  echo "Run the installer as the unprivileged user that will run WebAiTeX, not as root." >&2
  exit 1
fi

# ---------------------------------------------------------------------------
# Platform

kernel="$(uname -s)"
machine="$(uname -m)"
case "$kernel" in
  Darwin) plat=macos ;;
  Linux)
    case "$(cat /proc/sys/kernel/osrelease 2>/dev/null || uname -r)" in
      *WSL2*|*microsoft-standard*) plat=wsl2 ;;
      *[Mm]icrosoft*) echo "WSL 1 is not supported. In PowerShell: wsl --set-version <distro> 2" >&2; exit 1 ;;
      *) plat=linux ;;
    esac ;;
  MINGW*|MSYS*|CYGWIN*) echo "Native Windows is not supported. Install WSL 2 and run this inside the Linux distribution." >&2; exit 1 ;;
  *) echo "Unsupported operating system: $kernel" >&2; exit 1 ;;
esac
case "$machine" in
  x86_64|amd64) arch=x64 ;;
  aarch64|arm64) arch=arm64 ;;
  *) arch="$machine"; echo "warning: $machine is not a supported architecture (x64, arm64); continuing" >&2 ;;
esac
# A shell under Rosetta reports x86_64 on Apple Silicon.
if [ "$plat" = macos ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then arch=arm64; fi
case "$plat" in
  linux) plat_name="Linux" ;;
  wsl2) plat_name="Windows (WSL 2)" ;;
  macos) [ "$arch" = arm64 ] && plat_name="macOS (Apple Silicon)" || plat_name="macOS (Intel)" ;;
esac
echo "Platform: $plat_name, $arch"

# ---------------------------------------------------------------------------
# Dependencies

missing=0
need() { command -v "$1" >/dev/null 2>&1 || { echo "missing: $1 ($2)" >&2; missing=1; }; }
need node "Node.js 20 or newer; 24 LTS recommended"
need npm "npm (comes with Node.js)"
need git "Git"
need python3 "Python 3.9 or newer, for the built-in terminal"
if command -v node >/dev/null 2>&1; then
  node_path="$(command -v node)"
  if [ "$plat" = wsl2 ]; then
    case "$node_path" in /mnt/*) echo "node resolves to a Windows program ($node_path). Install Node.js inside WSL." >&2; missing=1 ;; esac
    case "$(command -v npm 2>/dev/null)" in /mnt/*) echo "npm resolves to a Windows program. Install Node.js inside WSL." >&2; missing=1 ;; esac
  fi
  node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' || { echo "Node.js 20 or newer is required (found $(node -v))" >&2; missing=1; }
  node_arch="$(node -p process.arch)"
  echo "Node.js $(node -v) ($node_arch) at $node_path"
  if [ "$node_arch" != "$arch" ]; then
    if [ "$plat" = macos ] && [ "$arch" = arm64 ] && [ "$node_arch" = x64 ]; then
      echo "warning: this Node.js is an Intel build running under Rosetta. Install the native arm64 Node.js for Apple Silicon." >&2
    else
      echo "warning: Node.js is built for $node_arch but the machine is $arch." >&2
    fi
  fi
fi
if command -v python3 >/dev/null 2>&1; then
  python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)' || { echo "Python 3.9 or newer is required for the terminal (found $(python3 -V 2>&1))" >&2; missing=1; }
fi

for opt in claude codex; do
  if command -v "$opt" >/dev/null 2>&1; then echo "found: $opt ($(command -v "$opt"))"; else echo "note: $opt not found (optional AI CLI)"; fi
done
if [ "$plat" != macos ]; then
  command -v bwrap >/dev/null 2>&1 && echo "found: bwrap (Claude Code writes limited to the repository)" || echo "note: bwrap not found (optional: limits Claude Code's writes to the repository)"
fi

# A TeX distribution is needed to build papers but not to install: without
# one on PATH, the installation goes on and the TeX bin directory can be set
# later in WebAiTeX (Settings → LaTeX → LaTeX environment).
tex_missing=""
for tool in latexmk synctex kpsewhich; do command -v "$tool" >/dev/null 2>&1 || tex_missing="$tex_missing $tool"; done
if [ -z "$tex_missing" ]; then echo "found: TeX ($(command -v latexmk))"; fi

[ "$missing" = 0 ] || exit 1
if [ "$check_only" = 1 ]; then
  [ -n "$tex_missing" ] && echo "note: TeX tools not on PATH:$tex_missing"
  exit 0
fi

# ---------------------------------------------------------------------------
# Build

cd "$here"
echo "Installing dependencies…"
# npm ci recreates node_modules, so native packages always match this machine.
npm ci --no-audit --no-fund
echo "Building the web client…"
npm run build

mkdir -p "$bindir"
ln -sf "$here/bin/webaitex.js" "$bindir/webaitex"
chmod +x "$here/bin/webaitex.js" "$here/scripts/service.sh"
echo "Linked $bindir/webaitex"
case ":$PATH:" in *":$bindir:"*) ;; *) echo "note: add $bindir to PATH (e.g. in ~/.profile, or ~/.zprofile on macOS)" ;; esac

if [ "$service" = 1 ]; then
  echo
  # shellcheck disable=SC2086 # options are single words
  bash "$here/scripts/service.sh" install $service_args
fi

echo
if [ "$service" = 1 ]; then
  # The address the running service actually listens on (webaitex status).
  live="$(node "$here/bin/webaitex.js" status 2>/dev/null | sed -n 's/^Currently listening on \([^ ]*\).*$/\1/p' | head -n 1)"
  live_port="${live##*:}"
  case "$live" in
    0.0.0.0:*|"[::]:"*|"") open_addr="http://127.0.0.1:${live_port:-${WEBAITEX_PORT:-9328}}" ;;
    *) open_addr="http://$live" ;;
  esac
  echo "Done. The service runs in authenticated mode (browser sign-in) at $open_addr"
  echo "Open it in a browser, or add it to the desktop app at that address (it is used as Another server)."
  echo "Sign in by approving the command shown on the sign-in page (webaitex login <request ID>) in a terminal on this machine."
  echo "Manage the service with: scripts/service.sh status | restart | stop | logs"
else
  echo "Done. Start it in the foreground with: webaitex serve"
  echo "Or install the background service:   scripts/install.sh --service"
fi
if [ -n "$tex_missing" ]; then
  case "$plat-$arch" in
    macos-*) texdir="/Library/TeX/texbin (MacTeX) or ~/Library/TinyTeX/bin/universal-darwin" ;;
    *-arm64) texdir="/usr/local/texlive/2026/bin/aarch64-linux or ~/.TinyTeX/bin/aarch64-linux" ;;
    *) texdir="/usr/local/texlive/2026/bin/x86_64-linux or ~/.TinyTeX/bin/x86_64-linux" ;;
  esac
  echo
  echo "note: no LaTeX environment found on PATH (missing:$tex_missing)."
  echo "      WebAiTeX is installed, but papers will not build until it finds TeX Live, MacTeX or TinyTeX."
  echo "      Either put its bin directory on PATH and rerun this installer with --service,"
  echo "      or open Settings → LaTeX → LaTeX environment and enter the TeX bin directory,"
  echo "      e.g. $texdir."
fi
