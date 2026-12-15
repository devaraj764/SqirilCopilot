#!/bin/sh
# Sqiril Copilot installer for macOS and Linux.
#
#   curl -fsSL https://devaraj764.github.io/sqiril-copilot-site/install.sh | sh
#
# What it does, in order:
#   1. Looks for Node.js 24 or newer. If it is missing or too old, it downloads the official
#      Node.js build from nodejs.org, checks its SHA-256 checksum, and keeps it in
#      ~/.sqiril-copilot/node. Nothing is installed system-wide and no sudo is needed.
#   2. Downloads the latest release from GitHub (about 1 MB) and installs it.
#   3. Makes sure the `sqiril-copilot` command works in new terminals.
#   4. Starts it (unless you set SQIRIL_NO_START=1) and turns on start-at-login
#      (unless you set SQIRIL_NO_AUTOSTART=1).
#
# Run it again at any time to update. `sh install.sh --uninstall` removes it (your data stays).
#
# Settings (environment variables):
#   SQIRIL_SOURCE=<url|file>   install from this address or .tgz file instead of the latest GitHub release
#   SQIRIL_NO_START=1          install only, do not start it
#   SQIRIL_NO_AUTOSTART=1      do not start it when you log in (turn on later: sqiril-copilot autostart on)
#   SQIRIL_PRIVATE_NODE=1      always use the private Node.js, even if a good one is installed

# Everything runs inside main(), called on the last line, so a download cut short does nothing.
main() {
  set -eu

  PKG="@sqiril/copilot"
  SOURCE="${SQIRIL_SOURCE:-https://github.com/devaraj764/SqirilCopilot/releases/latest/download/sqiril-copilot.tgz}"
  NODE_MAJOR=24
  HOME_DIR="${HOME:-}"
  DATA="$HOME_DIR/.sqiril-copilot"
  NODE_DIR="$DATA/node"
  LOCAL_BIN="$HOME_DIR/.local/bin"
  MARK="# added by the Sqiril Copilot installer"

  if [ -t 1 ]; then B="$(printf '\033[1m')"; G="$(printf '\033[32m')"; Y="$(printf '\033[33m')"; R="$(printf '\033[31m')"; Z="$(printf '\033[0m')"; else B=""; G=""; Y=""; R=""; Z=""; fi
  say()  { printf '%s\n' "$*"; }
  step() { printf '\n%s==>%s %s%s%s\n' "$G" "$Z" "$B" "$*" "$Z"; }
  warn() { printf '%sNote:%s %s\n' "$Y" "$Z" "$*" >&2; }
  die()  { printf '\n%sThe install stopped:%s %s\n' "$R" "$Z" "$*" >&2; printf 'Nothing is broken. You can run the same command again.\nHelp: https://devaraj764.github.io/sqiril-copilot-site/user/troubleshooting/\n' >&2; exit 1; }
  have() { command -v "$1" >/dev/null 2>&1; }

  TMP=""
  trap '[ -z "$TMP" ] || rm -rf "$TMP"' EXIT
  trap 'exit 130' INT TERM

  [ -n "$HOME_DIR" ] && [ -d "$HOME_DIR" ] || die "Cannot find your home folder (the HOME setting is empty)."
  [ -w "$HOME_DIR" ] || die "Your home folder ($HOME_DIR) is not writable."

  # ---- uninstall -------------------------------------------------------------------------
  if [ "${1:-}" = "--uninstall" ]; then
    step "Removing Sqiril Copilot"
    if have sqiril-copilot; then sqiril-copilot autostart off >/dev/null 2>&1 || true; sqiril-copilot stop >/dev/null 2>&1 || true; fi
    if [ -x "$NODE_DIR/bin/npm" ]; then PATH="$NODE_DIR/bin:$PATH" npm uninstall -g "$PKG" >/dev/null 2>&1 || true; fi
    if have npm; then npm uninstall -g "$PKG" >/dev/null 2>&1 || npm uninstall -g --prefix "$HOME_DIR/.local" "$PKG" >/dev/null 2>&1 || true; fi
    rm -rf "$NODE_DIR"
    [ ! -f "$LOCAL_BIN/sqiril-copilot" ] || rm -f "$LOCAL_BIN/sqiril-copilot"
    say "Removed. Your data is still in $DATA. Delete that folder if you want it gone,"
    say "and remove the extension in chrome://extensions."
    return 0
  fi

  # ---- what computer is this -------------------------------------------------------------
  step "Checking your computer"
  OS="$(uname -s 2>/dev/null || echo unknown)"
  ARCH="$(uname -m 2>/dev/null || echo unknown)"
  case "$OS" in
    Linux)  PLAT=linux ;;
    Darwin) PLAT=darwin ;;
    *) die "This installer is for macOS and Linux. On Windows, use the PowerShell installer: https://devaraj764.github.io/sqiril-copilot-site/install/" ;;
  esac
  case "$ARCH" in
    x86_64|amd64)  CPU=x64 ;;
    aarch64|arm64) CPU=arm64 ;;
    *) die "Sqiril Copilot needs a 64-bit Intel/AMD or ARM computer (this one reports '$ARCH')." ;;
  esac
  # On an Apple-silicon Mac running this in a Rosetta terminal, uname says x86_64. Use the real chip.
  if [ "$PLAT" = darwin ] && [ "$CPU" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then CPU=arm64; fi
  say "$OS $ARCH"

  if have curl; then fetch() { curl -fsSL --retry 3 --retry-delay 2 --connect-timeout 20 "$1"; }; fetch_to() { curl -fsSL --retry 3 --retry-delay 2 --connect-timeout 20 -o "$2" "$1"; }
  elif have wget; then fetch() { wget -qO- --tries=3 --timeout=20 "$1"; }; fetch_to() { wget -q --tries=3 --timeout=20 -O "$2" "$1"; }
  else die "Neither curl nor wget is installed. Install one (on Ubuntu or Debian: sudo apt install curl) and run this again."; fi
  have tar || die "The tar program is missing. Install it (on Ubuntu or Debian: sudo apt install tar) and run this again."

  # ---- node ------------------------------------------------------------------------------
  node_ok() { # a node and an npm are on the PATH and node is new enough
    have node && have npm || return 1
    v="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null)" || return 1
    case "$v" in ''|*[!0-9]*) return 1 ;; esac
    [ "$v" -ge "$NODE_MAJOR" ]
  }

  USE_PRIVATE=0
  step "Looking for Node.js $NODE_MAJOR or newer"
  if [ "${SQIRIL_PRIVATE_NODE:-}" != 1 ] && node_ok; then
    say "Found Node.js $(node -v) with npm $(npm -v). Using it."
  else
    USE_PRIVATE=1
    if [ "${SQIRIL_PRIVATE_NODE:-}" = 1 ]; then say "Using a private copy of Node.js, as asked."; elif have node; then say "Found Node.js $(node -v), which is too old. Getting a private copy of Node.js $NODE_MAJOR."; else say "Node.js is not installed. Getting a private copy of Node.js $NODE_MAJOR (nothing is installed system-wide)."; fi

    if [ "$PLAT" = linux ]; then
      if [ -f /etc/alpine-release ] || { have ldd && ldd --version 2>&1 | grep -qi musl; }; then
        die "This Linux uses musl (for example Alpine), and the official Node.js builds do not run on it. Install Node.js $NODE_MAJOR with your package manager (on Alpine: apk add nodejs npm), then run this again."
      fi
    fi

    mkdir -p "$DATA"
    TMP="$(mktemp -d "$DATA/install.XXXXXX" 2>/dev/null)" || die "Cannot create a temporary folder in $DATA."
    BASE="https://nodejs.org/dist/latest-v$NODE_MAJOR.x"
    say "Asking nodejs.org for the newest Node.js $NODE_MAJOR..."
    SUMS="$(fetch "$BASE/SHASUMS256.txt")" || die "Cannot reach nodejs.org. Check your internet connection (and any proxy or VPN), then run this again."
    LINE="$(printf '%s\n' "$SUMS" | grep -E "  node-v$NODE_MAJOR\.[0-9]+\.[0-9]+-$PLAT-$CPU\.tar\.gz\$" | head -n 1 || true)"
    [ -n "$LINE" ] || die "nodejs.org has no Node.js $NODE_MAJOR build for $PLAT-$CPU."
    WANT="${LINE%% *}"
    FILE="${LINE##* }"
    say "Downloading $FILE (about 40 MB)..."
    fetch_to "$BASE/$FILE" "$TMP/$FILE" || die "The Node.js download failed. Check your internet connection and run this again."

    if have sha256sum; then GOT="$(sha256sum "$TMP/$FILE" | cut -d' ' -f1)"
    elif have shasum; then GOT="$(shasum -a 256 "$TMP/$FILE" | cut -d' ' -f1)"
    elif have openssl; then GOT="$(openssl dgst -sha256 "$TMP/$FILE" | sed 's/^.*= //')"
    else die "Cannot check the download (no sha256sum, shasum or openssl found), so it was not installed."; fi
    [ "$GOT" = "$WANT" ] || die "The Node.js download did not match its checksum, so it was thrown away. Run this again; if it keeps happening, your network may be altering downloads."
    say "Checksum matches."

    tar -xzf "$TMP/$FILE" -C "$TMP" || die "Cannot unpack the Node.js download (the disk may be full)."
    SRC="$TMP/${FILE%.tar.gz}"
    [ -x "$SRC/bin/node" ] || die "The Node.js download did not contain what was expected."
    rm -rf "$NODE_DIR"
    mv "$SRC" "$NODE_DIR" || die "Cannot move Node.js into $NODE_DIR."
    rm -rf "$TMP"; TMP=""

    PATH="$NODE_DIR/bin:$PATH"; export PATH
    node_ok || die "The private Node.js does not run on this computer."
    say "Installed Node.js $(node -v) in $NODE_DIR"
  fi

  # ---- the package -----------------------------------------------------------------------
  step "Installing Sqiril Copilot"
  NPM_FLAGS="--no-fund --no-audit --loglevel=error"
  PREFIX_ARG=""
  if [ "$USE_PRIVATE" = 0 ]; then
    GP="$(npm prefix -g 2>/dev/null || true)"
    # a global folder you cannot write to (for example /usr/local) would need sudo, so use ~/.local instead
    if [ -z "$GP" ] || { [ -d "$GP/lib" ] && [ ! -w "$GP/lib" ]; } || { [ ! -d "$GP/lib" ] && [ ! -w "$GP" ]; }; then
      say "The global install folder needs administrator rights, so installing into $HOME_DIR/.local instead."
      PREFIX_ARG="--prefix $HOME_DIR/.local"
    fi
  fi
  # shellcheck disable=SC2086
  npm install -g $NPM_FLAGS $PREFIX_ARG "$SOURCE" || die "Could not download and install Sqiril Copilot from $SOURCE. Scroll up for the message. A common cause is no internet connection, or GitHub being unreachable."

  # ---- find the command and make it work in new terminals --------------------------------
  step "Setting up the sqiril-copilot command"
  if [ -n "$PREFIX_ARG" ]; then BINDIR="$HOME_DIR/.local/bin"; else BINDIR="$(npm prefix -g)/bin"; fi
  [ -x "$BINDIR/sqiril-copilot" ] || die "The package installed, but its command is not in $BINDIR."

  mkdir -p "$LOCAL_BIN"
  if [ "$USE_PRIVATE" = 1 ]; then
    # the command starts with "node", which only the private folder has, so wrap it
    cat > "$LOCAL_BIN/sqiril-copilot" <<WRAP
#!/bin/sh
PATH="$NODE_DIR/bin:\$PATH"
export PATH
exec "$BINDIR/sqiril-copilot" "\$@"
WRAP
    chmod +x "$LOCAL_BIN/sqiril-copilot"
    CMD="$LOCAL_BIN/sqiril-copilot"
  elif [ "$BINDIR" != "$LOCAL_BIN" ]; then
    ln -sf "$BINDIR/sqiril-copilot" "$LOCAL_BIN/sqiril-copilot"
    CMD="$LOCAL_BIN/sqiril-copilot"
  else
    CMD="$BINDIR/sqiril-copilot"
  fi

  ON_PATH=0
  case ":$PATH:" in *":$LOCAL_BIN:"*) ON_PATH=1 ;; esac
  FOUND="$(command -v sqiril-copilot 2>/dev/null || true)"
  # (with the private Node.js, that folder is only on this script's PATH, so it does not count)
  if [ "$FOUND" = "$CMD" ] || { [ "$USE_PRIVATE" = 0 ] && [ "$FOUND" = "$BINDIR/sqiril-copilot" ]; }; then ON_PATH=1; fi
  if [ "$ON_PATH" = 0 ]; then
    LINE_TXT="export PATH=\"\$HOME/.local/bin:\$PATH\" $MARK"
    for rc in "$HOME_DIR/.profile" "$HOME_DIR/.zshrc" "$HOME_DIR/.bashrc"; do
      case "$rc" in
        */.profile) [ -f "$rc" ] || [ "$(basename "${SHELL:-}")" != zsh ] || [ -f "$HOME_DIR/.zshrc" ] || continue ;;
        */.zshrc)   [ -f "$rc" ] || [ "$(basename "${SHELL:-}")" = zsh ] || continue ;;
        */.bashrc)  [ -f "$rc" ] || continue ;;
      esac
      if ! grep -qF "$MARK" "$rc" 2>/dev/null; then printf '\n%s\n' "$LINE_TXT" >> "$rc" 2>/dev/null || warn "Could not edit $rc."; fi
    done
    # a login shell that finds none of those files still needs one
    [ -f "$HOME_DIR/.profile" ] || [ -f "$HOME_DIR/.zshrc" ] || [ -f "$HOME_DIR/.bashrc" ] || printf '%s\n' "$LINE_TXT" > "$HOME_DIR/.profile"
    PATH="$LOCAL_BIN:$PATH"; export PATH
    NEEDS_NEW_TERMINAL=1
  else
    NEEDS_NEW_TERMINAL=0
  fi

  VER="$("$CMD" --version 2>/dev/null || true)"
  [ -n "$VER" ] || die "The command was installed but does not run. Try: $CMD --version"
  say "sqiril-copilot $VER is ready."

  # ---- start -----------------------------------------------------------------------------
  if [ "${SQIRIL_NO_START:-}" = 1 ]; then
    step "Done"
    say "Start it with:  sqiril-copilot start"
  else
    step "Starting it"
    # a copy that was already running is the old version (and may not match the new files): restart it so the new one runs
    "$CMD" restart --no-open >/dev/null 2>&1 || true
    if "$CMD" start --guide; then
      if [ "${SQIRIL_NO_AUTOSTART:-}" != 1 ]; then
        if "$CMD" autostart on >/dev/null 2>&1; then
          say "It will start by itself when you log in (turn off: sqiril-copilot autostart off)."
        else
          warn "Could not set it to start at login. Try later:  sqiril-copilot autostart on"
        fi
      fi
      step "Done"
      say "The control panel opens in your browser and walks you through adding the Chrome extension."
    else
      step "Installed, but it did not start"
      warn "Try again with:  sqiril-copilot start    (more help: sqiril-copilot logs)"
    fi
  fi
  if [ "$NEEDS_NEW_TERMINAL" = 1 ]; then
    say ""
    say "Open a new terminal window before using the sqiril-copilot command, or run:"
    say "  export PATH=\"\$HOME/.local/bin:\$PATH\""
  fi
  say ""
  say "Next:   sqiril-copilot extension   (shows the folder to load in chrome://extensions)"
  say "Update: sqiril-copilot update   Remove: sh install.sh --uninstall"
}

main "$@"
