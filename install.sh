#!/bin/sh
# Installs Loom Scribe from this folder on macOS or Linux.
#
# Checks for Bun, installs the dependencies, builds the web UI, puts a `loom-scribe`
# command on your PATH, then checks LM Studio and its models.
#
# Nothing outside this folder is touched except the `loom-scribe` command itself, one
# small file in Bun's bin folder (or ~/.local/bin). `./install.sh --uninstall` removes it.
#
#   --yes         Do not ask questions. Bun is not installed and no model is downloaded
#                 without an answer, so with --yes those steps are reported and skipped.
#   --no-command  Leave your PATH alone: do not create the `loom-scribe` command.
#   --uninstall   Remove the `loom-scribe` command. Your stories are left where they are.
set -eu

root=$(cd "$(dirname "$0")" && pwd)
yes=0
command=1
uninstall=0
for arg in "$@"; do
  case "$arg" in
    --yes | -y) yes=1 ;;
    --no-command) command=0 ;;
    --uninstall) uninstall=1 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

ask() {
  [ "$yes" = 1 ] && return 1
  printf '%s [y/N] ' "$1"
  read -r answer || answer=
  case "$answer" in y | Y | yes | YES) return 0 ;; *) return 1 ;; esac
}
step() { printf '\n== %s\n' "$1"; }

bun_bin="${BUN_INSTALL:-$HOME/.bun}/bin"
if [ -d "$bun_bin" ]; then bin_dir=$bun_bin; else bin_dir="$HOME/.local/bin"; fi
shim="$bin_dir/loom-scribe"

if [ "$uninstall" = 1 ]; then
  for f in "$bun_bin/loom-scribe" "$HOME/.local/bin/loom-scribe"; do
    if [ -f "$f" ]; then rm "$f" && echo "Removed $f"; fi
  done
  echo "The loom-scribe command is gone. This folder and your data in it are untouched."
  exit 0
fi

step "Bun"
if ! command -v bun >/dev/null 2>&1; then
  echo "Loom Scribe runs on Bun (https://bun.sh), and Bun is not installed."
  if ask "Install Bun now with its official installer?  (curl -fsSL https://bun.sh/install | bash)"; then
    curl -fsSL https://bun.sh/install | bash
    PATH="$bun_bin:$PATH"
    export PATH
    bin_dir=$bun_bin
    shim="$bin_dir/loom-scribe"
  fi
  if ! command -v bun >/dev/null 2>&1; then
    echo "Install Bun from https://bun.sh, open a new terminal, and run this script again."
    exit 1
  fi
fi
echo "Bun $(bun --version)"

cd "$root"

step "Dependencies"
bun install

step "Web UI"
bun run build

if [ "$command" = 1 ]; then
  step "The loom-scribe command"
  mkdir -p "$bin_dir"
  printf '#!/bin/sh\nexec bun "%s/src/cli.ts" "$@"\n' "$root" >"$shim"
  chmod +x "$shim"
  echo "Created $shim"
  case ":$PATH:" in
    *":$bin_dir:"*) ;;
    *) echo "$bin_dir is not on your PATH. Add it to your shell profile, or run Loom Scribe with: bun \"$root/src/cli.ts\" start" ;;
  esac
fi

step "LM Studio and models"
healthy=1
if [ "$yes" = 1 ]; then bun src/cli.ts setup --yes || healthy=0; else bun src/cli.ts setup || healthy=0; fi

echo
if [ "$healthy" = 1 ]; then
  echo "Loom Scribe is installed. Start it with:  loom-scribe open"
else
  echo "Loom Scribe is installed, with something left to fix (see above). Check again any time with:  loom-scribe doctor"
fi
