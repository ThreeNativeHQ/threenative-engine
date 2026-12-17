#!/usr/bin/env bash
# Run one DeepSeek V4.1 Flash max builder arm in a scaffolded sandbox game.
# Usage: run-arm.sh <game-dir> <out-dir> [prompt]
# Writes <out-dir>/session/*.jsonl, <out-dir>/arm.log and <out-dir>/friction.json.
# Exit: 0 VALID run, 1 VOID run (wrong model or thinking level), 2 bad input.
set -u
GAME="$(realpath "${1:?game dir}")"; OUT="$(realpath -m "${2:?out dir}")"
PROMPT="${3:-Build the game described in brief.md so it looks like reference.png. It is done when it plays from the spawn.}"
MINUTES="${WM_ARM_MINUTES:-90}"
HERE="$(cd "$(dirname "$0")" && pwd)"
[ -f "$GAME/package.json" ] || { echo "not a scaffolded game: $GAME" >&2; exit 2; }
mkdir -p "$OUT/session"

# leanpi's Auto router can escalate to Claude Opus. Pin every role to DeepSeek flash in a private config.
XDG="${WM_XDG:-$HOME/.cache/tmp-tn/weak-model/xdg}"
if [ ! -f "$XDG/leanpi/leanpi.config.yaml" ]; then
  SRC="${LEANPI_CONFIG_DIR:-$HOME/.config/leanpi}"
  mkdir -p "$XDG/leanpi"
  for f in credentials.json permissions.json ui.json; do ln -sf "$SRC/$f" "$XDG/leanpi/$f"; done
  ln -sfn "$HOME/.config/gh" "$XDG/gh"
  YAML="$(dirname "$(readlink -f "$(command -v leanpi)")")"
  while [ ! -f "$YAML/package.json" ]; do YAML="$(dirname "$YAML")"; done
  node -e '
    const { createRequire } = require("node:module");
    const yaml = createRequire(process.argv[1] + "/package.json")("yaml");
    const fs = require("node:fs");
    const cfg = yaml.parse(fs.readFileSync(process.argv[2], "utf8"));
    if (!cfg.backends?.["opencode-go"]) throw new Error("leanpi config has no opencode-go backend");
    cfg.models = Object.fromEntries(Object.keys(cfg.models ?? { quick: 0 }).map((k) => [k, { backend: "opencode-go", model: "deepseek-v4.1-flash" }]));
    cfg.jev = { mode: "disabled" };
    cfg.capability = { roles: { strong: { pin: "deepseek-v4.1-flash" } } };
    fs.writeFileSync(process.argv[3], yaml.stringify(cfg));
  ' "$YAML" "$SRC/leanpi.config.yaml" "$XDG/leanpi/leanpi.config.yaml" || exit 2
fi

cd "$GAME" || exit 2
# A user trusts their own project once (`leanpi trust`, as Claude Code asks once). Untrusted, leanpi
# drops the project's `.mcp.json`, so the arm would see no engine tool for a reason no user hits twice.
LEANPI_ROOT="$(dirname "$(dirname "$(readlink -f "$(command -v leanpi)")")")"
XDG_CONFIG_HOME="$XDG" leanpi trust "$GAME" >/dev/null || { echo "leanpi trust failed (needs leanpi >= 0.1.23)" >&2; exit 2; }

# leanpi -p does not close its MCP children at the end, so it idles to the cap after its last
# answer. Stop the arm when the session's last message is a final `stop` and nothing was written
# for WM_IDLE_SECONDS.
UNIT="wm-arm-$$"
IDLE="${WM_IDLE_SECONDS:-300}"
# The arm builds as a developer would, on a machine that holds only its own project: round 2 read the
# sealed proof out of a repo checkout on this disk. Home and /tmp are empty inside the jail; only the
# sandbox, the toolchain a developer installs (leanpi patches its own vendor code at start, so it is
# writable), the arm's config and its session folder come back.
command -v bwrap >/dev/null || { echo "bwrap is required: an arm never runs unisolated" >&2; exit 2; }
SANDBOX="$(dirname "$GAME")"
mkdir -p "$OUT/session"
# Playwright's cache holds browsers a developer already downloaded. Inside the jail it must be
# writable (`pnpm test` runs `playwright install chromium`, which updates `.links` and clears
# stale builds) without letting the arm delete the host's browsers. Keep a private writable cache
# root in the arm's out dir and bind only the browser builds this sandbox's Playwright names,
# read-only, underneath it. A broken `.links` makes Playwright call every build stale and try to
# remove the read-only cache, which hangs the install (wm-platformer-8).
PW_CACHE="$OUT/ms-playwright"
rm -rf "$PW_CACHE"
mkdir -p "$PW_CACHE/.links"
PW_MOUNTS=()
PW_BROWSERS_JSON="$(find "$GAME/node_modules" -path '*/playwright-core/browsers.json' -print -quit 2>/dev/null || true)"
if [ -n "$PW_BROWSERS_JSON" ]; then
  printf '%s' "${PW_BROWSERS_JSON%/browsers.json}" > "$PW_CACHE/.links/threenative"
  if [ -d "$HOME/.cache/ms-playwright" ]; then
    for name in $(node -e 'const fs=require("fs");const j=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const s=new Set();for(const b of j.browsers){const n=String(b.name).replace(/-/g,"_");for(const r of [b.revision,...Object.values(b.revisionOverrides??{})])s.add(n+"-"+r);}console.log([...s].join(" "));' "$PW_BROWSERS_JSON"); do
      src="$HOME/.cache/ms-playwright/$name"
      [ -d "$src" ] && PW_MOUNTS+=(--ro-bind-try "$src" "$HOME/.cache/ms-playwright/$name")
    done
  fi
fi
# Read-only mounts must precede writable ones: a later --ro-bind over the same tree undoes a
# writable mount (e.g. pnpm's store) and can expose host files. Only paths strictly inside $HOME
# (hidden by --tmpfs $HOME) or /tmp (hidden by --tmpfs /tmp) need a bind; everything else is
# already visible through --ro-bind / /, and never bind an ancestor of the writable sandbox, out
# or config roots.
RO_BINDS=()
HOME_REAL="$(realpath -m "$HOME")"
SANDBOX_REAL="$(realpath -m "$SANDBOX")"
OUT_REAL="$(realpath -m "$OUT")"
XDG_REAL="$(realpath -m "$XDG")"
add_home_ro_bind() {
  local path="$1"
  local real
  real="$(realpath -m "$path" 2>/dev/null || printf '%s' "$path")"
  case "$real" in
    "$HOME_REAL"/*|/tmp/*) ;;
    *) return 0 ;;
  esac
  case "$real" in
    "$HOME_REAL"|"$HOME_REAL/.local"|"$HOME_REAL/.local/share"|"$HOME_REAL/.cache"|"$SANDBOX_REAL"|/tmp) return 0 ;;
  esac
  local keep
  for keep in "$SANDBOX_REAL" "$OUT_REAL" "$XDG_REAL"; do
    case "$keep/" in
      "$real"/*) return 0 ;;
    esac
  done
  RO_BINDS+=(--ro-bind-try "$path" "$path")
}
# ~/.local/bin/leanpi can be a symlink into an install tree under $HOME (a pnpm global, or
# ~/.local/opt/leanpi). `--tmpfs "$HOME"` hides the target unless the install prefix comes back;
# binding only the package leaves the .bin shim dangling. The arm also needs the host's node and
# pnpm in PATH: on a machine that keeps them under $HOME, the jail would otherwise lose them.
if [ "$(basename "$(dirname "$LEANPI_ROOT")")" = "node_modules" ]; then
  LEANPI_INSTALL="$(dirname "$(dirname "$LEANPI_ROOT")")"
  add_home_ro_bind "$LEANPI_INSTALL"
fi
# Headed WebGPU playtests need a real display: under Xvfb, Chrome's SwiftShader WebGPU GPU
# process spins forever and the arm's playtest hangs (wm-platformer-10). Use the logged-in
# Xwayland session as offload.sh's GPU jobs do, and make its socket visible inside --tmpfs /tmp.
if [ -z "${DISPLAY:-}" ]; then
  XWAYLAND="$(pgrep -a Xwayland 2>/dev/null | head -1 || true)"
  if [ -n "$XWAYLAND" ]; then
    DISPLAY="$(printf '%s\n' "$XWAYLAND" | grep -o ' :[0-9]*' | head -1 | tr -d ' ')"
    XAUTHORITY="$(printf '%s\n' "$XWAYLAND" | sed -n 's/.* -auth \([^ ]*\).*/\1/p')"
    export DISPLAY
    [ -n "$XAUTHORITY" ] && export XAUTHORITY
  fi
fi
if [ -n "${DISPLAY:-}" ]; then
  export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  export TN_PLAYTEST_HOST_DISPLAY="${TN_PLAYTEST_HOST_DISPLAY:-1}"
  DISPLAY_NUM="${DISPLAY#*:}"; DISPLAY_NUM="${DISPLAY_NUM%%.*}"
  if [ -S "/tmp/.X11-unix/X$DISPLAY_NUM" ]; then
    RO_BINDS+=(--ro-bind /tmp/.X11-unix /tmp/.X11-unix)
  else
    unset DISPLAY XAUTHORITY TN_PLAYTEST_HOST_DISPLAY
  fi
fi
if [ -n "${XAUTHORITY:-}" ] && [ -f "$XAUTHORITY" ]; then
  RO_BINDS+=(--ro-bind-try "$XAUTHORITY" "$XAUTHORITY")
fi
add_home_ro_bind "$(dirname "$(command -v leanpi)")"
RO_BINDS+=(--ro-bind-try "$HOME/.nvm" "$HOME/.nvm"
  --ro-bind-try "$HOME/.config/leanpi" "$HOME/.config/leanpi")
# The agent's own config, never its history: ~/.pi/agent also holds every past session of every project.
# Without models-store.json and model.json the model loses its `max` thinking level (VOID run).
for f in .pi/agent/settings.json .pi/agent/models-store.json .pi/agent/auth.json .pi/agent/trust.json \
  .pi/agent/extensions .leanpi/model.json .leanpi/model-ids.json; do
  RO_BINDS+=(--ro-bind-try "$HOME/$f" "$HOME/$f")
done
# Xvfb can live under a userland prefix as a symlink (~/.local/bin/Xvfb ->
# ~/.local/opt/xvfb/usr/bin/Xvfb); without its target the arm's own headed playtests refuse to
# start (wm-platformer-9 reported Xvfb not installed). Resolve each tool and bind its logical
# shim dir and real bin/prefix read-only when they lie inside $HOME.
for tool in node pnpm Xvfb; do
  tool_path="$(command -v "$tool" 2>/dev/null || true)"
  [ -n "$tool_path" ] || continue
  tool_real="$(readlink -f "$tool_path" 2>/dev/null || true)"
  [ -n "$tool_real" ] || tool_real="$tool_path"
  for candidate in "$tool_path" "$tool_real"; do
    tool_bin="$(dirname "$candidate")"
    tool_prefix="$(dirname "$tool_bin")"
    add_home_ro_bind "$tool_bin"
    add_home_ro_bind "$tool_prefix"
  done
done
JAIL=(bwrap --die-with-parent --unshare-pid --ro-bind / / --dev-bind /dev /dev --proc /proc
  --tmpfs /tmp --tmpfs "$HOME"
  "${RO_BINDS[@]}"
  --bind "$PW_CACHE" "$HOME/.cache/ms-playwright" "${PW_MOUNTS[@]}"
  --bind "$LEANPI_ROOT" "$LEANPI_ROOT"
  --bind-try "$HOME/.local/share/pnpm" "$HOME/.local/share/pnpm"
  --bind "$XDG" "$XDG" --bind "$SANDBOX" "$SANDBOX" --bind "$OUT/session" "$OUT/session"
  --chdir "$GAME")
XDG_CONFIG_HOME="$XDG" systemd-run --user --scope -q --unit "$UNIT" -p MemoryMax=6G -p MemorySwapMax=1G \
  timeout "${MINUTES}m" setsid --wait "${JAIL[@]}" leanpi -p --approve --safety low \
  --model opencode-go/deepseek-v4.1-flash:max --session-dir "$OUT/session" \
  "$PROMPT" </dev/null >"$OUT/arm.log" 2>&1 &
ARM=$!
while kill -0 "$ARM" 2>/dev/null; do
  sleep 15
  S="$(ls -t "$OUT"/session/*.jsonl 2>/dev/null | head -1)"
  [ -n "$S" ] || continue
  if [ $(( $(date +%s) - $(stat -c %Y "$S") )) -ge "$IDLE" ] && grep '"type":"message"' "$S" | tail -n 1 | grep -q '"stopReason":"stop"'; then
    echo "arm idle ${IDLE}s after a final stop; stopping $UNIT" >>"$OUT/arm.log"
    systemctl --user stop "$UNIT.scope" 2>/dev/null
  fi
done
wait "$ARM"; ARC=$?
# The cap kills only the wrapper: the agent and the servers it started (vite, Xvfb) live on in the
# scope, and a proof run beside them is void. The arm ends with its scope.
systemctl --user stop "$UNIT.scope" 2>/dev/null
echo "arm exit=$ARC (124 = hit the ${MINUTES} min cap, 143 = stopped idle after the final answer)" | tee -a "$OUT/arm.log"

SESSION="$(ls -t "$OUT"/session/*.jsonl 2>/dev/null | head -1)"
[ -n "$SESSION" ] || { echo "no session log in $OUT/session" >&2; exit 1; }
node "$HERE/friction.mjs" "$SESSION" >"$OUT/friction.json"; rc=$?
cat "$OUT/friction.json"; exit $rc
