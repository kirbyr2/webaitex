#!/usr/bin/env bash
# Install WebAiTeX from this checkout for the current (unprivileged) user.
#
#   scripts/install.sh            build and link the `webaitex` command
#   scripts/install.sh --service  also install and start a systemd user service
#
# Nothing is installed system-wide and no sudo is used.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
bindir="${WEBAITEX_BIN_DIR:-$HOME/.local/bin}"
service=0
for a in "$@"; do
  case "$a" in
    --service) service=1 ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    *) echo "unknown option: $a" >&2; exit 2 ;;
  esac
done

if [ "$(id -u)" = 0 ]; then
  echo "Run the installer as the unprivileged user that will run WebAiTeX, not as root." >&2
  exit 1
fi

need() { command -v "$1" >/dev/null 2>&1 || { echo "missing: $1 ($2)" >&2; missing=1; }; }
missing=0
need node "Node.js 20 or newer"
need npm "npm"
need git "Git"
[ "$missing" = 0 ] || exit 1
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' || { echo "Node.js 20 or newer is required" >&2; exit 1; }
for opt in claude codex bwrap; do command -v "$opt" >/dev/null 2>&1 || echo "note: $opt not found (optional)"; done

# A TeX distribution is needed to build papers but not to install: without
# one on PATH, the installation goes on and the TeX bin directory can be set
# later in WebAiTeX (Settings → LaTeX → LaTeX environment).
tex_missing=""
for tool in latexmk synctex; do command -v "$tool" >/dev/null 2>&1 || tex_missing="$tex_missing $tool"; done

cd "$here"
echo "Installing dependencies…"
npm ci --no-audit --no-fund
echo "Building the web client…"
npm run build

mkdir -p "$bindir"
ln -sf "$here/bin/webaitex.js" "$bindir/webaitex"
chmod +x "$here/bin/webaitex.js"
echo "Linked $bindir/webaitex"
case ":$PATH:" in *":$bindir:"*) ;; *) echo "note: add $bindir to PATH" ;; esac

if [ "$service" = 1 ]; then
  unitdir="$HOME/.config/systemd/user"
  mkdir -p "$unitdir"
  # The service inherits this shell's PATH so it finds latexmk, synctex,
  # claude and codex exactly as they are found here.
  cat > "$unitdir/webaitex.service" <<EOF
[Unit]
Description=WebAiTeX LaTeX workbench
After=network.target

[Service]
Type=simple
ExecStart=$(command -v node) $here/bin/webaitex.js serve
Environment=PATH=$PATH
NoNewPrivileges=yes
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable webaitex.service
  systemctl --user restart webaitex.service  # also picks up upgrades
  systemctl --user --no-pager status webaitex.service | head -5 || true
  echo
  echo "The service runs while you are logged in. To keep it running after logout:"
  echo "  loginctl enable-linger $USER"
fi

echo
echo "Done. Open WebAiTeX and copy its sign-in command to your SSH terminal."
if [ -n "$tex_missing" ]; then
  echo
  echo "note: no LaTeX environment found on PATH (missing:$tex_missing)."
  echo "      WebAiTeX is installed, but papers will not build until it finds TeX Live or TinyTeX."
  echo "      After signing in, open Settings → LaTeX → LaTeX environment and enter the TeX bin directory,"
  echo "      e.g. /usr/local/texlive/2026/bin/x86_64-linux or ~/.TinyTeX/bin/x86_64-linux."
fi
