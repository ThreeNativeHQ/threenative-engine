import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempDirSync } from "../../test-support/temp-dir.js";

const SCRIPT = path.resolve(".claude/skills/weak-model-benchmark/scripts/run-arm.sh");
// The arm needs a user-systemd scope and a bwrap jail. A CI container has neither working (no user
// manager, no unprivileged user namespaces), so the script refuses before the stub runs: probe both.
const canJailArm =
  spawnSync("systemd-run", ["--user", "--scope", "-q", "true"]).status === 0 &&
  spawnSync("bwrap", ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "true"]).status ===
    0;
const pidsWithMarker = (marker: string): number[] => {
  const found: number[] = [];
  for (const entry of readdirSync("/proc")) {
    if (!/^[0-9]+$/u.test(entry)) continue;
    try {
      if (readFileSync(`/proc/${entry}/cmdline`, "utf8").includes(marker)) {
        found.push(Number(entry));
      }
    } catch {
      // The process exited between listing /proc and reading its cmdline.
    }
  }
  return found;
};

describe("run-arm.sh", () => {
  let root = "";
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  // A capped or finished arm left its agent, vite and Xvfb running, and the sealed proof then ran
  // beside them (wm-platformer-2, 2026-11-13). The arm is over only when its whole scope is gone.
  it.skipIf(!canJailArm)("stops every process the arm started before it returns", () => {
    root = makeTempDirSync("run-arm-");
    // Inside --unshare-pid a recorded $! is namespace-local, not a host PID; mark the child's
    // command line and look for that marker in the host's own /proc instead. The child writes a
    // ready file so the stub exits only after a long-lived shell carrying ${marker} is running;
    // `sh -c 'sleep 300'` would tail-exec sleep and drop the marker from its cmdline.
    const marker = `tn-run-arm-child-${process.pid}-${Date.now()}`;
    const ready = path.join(root, "game", "child-ready");
    mkdirSync(path.join(root, "leanpi", "bin"), { recursive: true });
    writeFileSync(path.join(root, "leanpi", "package.json"), "{}");
    const stub = path.join(root, "leanpi", "bin", "leanpi");
    writeFileSync(
      stub,
      `#!/bin/sh\n[ "$1" = trust ] && exit 0\nsh -c 'echo ready > "${ready}"; sleep 300; exit 0' ${marker} &\nuntil [ -f "${ready}" ]; do :; done\nexit 0\n`,
    );
    chmodSync(stub, 0o755);
    mkdirSync(path.join(root, "xdg", "leanpi"), { recursive: true });
    writeFileSync(path.join(root, "xdg", "leanpi", "leanpi.config.yaml"), "{}\n");
    mkdirSync(path.join(root, "game"));
    writeFileSync(path.join(root, "game", "package.json"), "{}");

    try {
      spawnSync("bash", [SCRIPT, path.join(root, "game"), path.join(root, "out")], {
        env: {
          ...process.env,
          PATH: `${path.join(root, "leanpi", "bin")}:${process.env.PATH}`,
          ...Object.fromEntries([["WM_XDG", path.join(root, "xdg")]]),
        },
        encoding: "utf8",
      });
      const leaked = pidsWithMarker(marker);
      for (const pid of leaked) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // Already exited.
        }
      }
      expect(leaked).toEqual([]);
    } finally {
      for (const pid of pidsWithMarker(marker)) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // Already exited.
        }
      }
    }
  });

  // A real leanpi is a shim in ~/.local/bin pointing into its install tree under $HOME, and the
  // arm builds with the host's node and pnpm from PATH. `--tmpfs "$HOME"` hid both on the laptop,
  // so leanpi would not start and the arm had no pnpm to verify with.
  it.skipIf(!canJailArm)(
    "keeps the leanpi shim's install, node and pnpm reachable in the jail",
    () => {
      root = makeTempDirSync("run-arm-");
      const installRoot = makeTempDirSync("run-arm-leanpi-");
      const seen = path.join(root, "game", "seen.txt");
      const modules = path.join(installRoot, "opt", "leanpi", "node_modules");
      const pkg = path.join(modules, "leanpi");
      mkdirSync(path.join(pkg, "bin"), { recursive: true });
      writeFileSync(path.join(pkg, "package.json"), "{}");
      const stub = path.join(pkg, "bin", "leanpi.js");
      writeFileSync(
        stub,
        `#!/bin/sh\n[ "$1" = trust ] && exit 0\necho "ARGS:$*" > ${seen}\necho "DISPLAY:\${DISPLAY:-}" >> ${seen}\necho "XSOCK:$(ls /tmp/.X11-unix 2>/dev/null | tr '\\n' ' ')" >> ${seen}\n{ command -v node; command -v pnpm; node --version; pnpm --version; Xvfb -help >/dev/null 2>&1 && echo XVFB:ok || echo XVFB:broken; } >> ${seen} 2>&1\n`,
      );
      chmodSync(stub, 0o755);
      mkdirSync(path.join(modules, ".bin"), { recursive: true });
      symlinkSync("../leanpi/bin/leanpi.js", path.join(modules, ".bin", "leanpi"));
      const bin = path.join(installRoot, "bin");
      mkdirSync(bin, { recursive: true });
      symlinkSync(path.join(modules, ".bin", "leanpi"), path.join(bin, "leanpi"));
      mkdirSync(path.join(root, "xdg", "leanpi"), { recursive: true });
      writeFileSync(path.join(root, "xdg", "leanpi", "leanpi.config.yaml"), "{}\n");
      mkdirSync(path.join(root, "game"));
      writeFileSync(path.join(root, "game", "package.json"), "{}");

      try {
        spawnSync("bash", [SCRIPT, path.join(root, "game"), path.join(root, "out")], {
          env: {
            ...process.env,
            PATH: `${bin}:${process.env.PATH}`,
            ...Object.fromEntries([["WM_XDG", path.join(root, "xdg")]]),
          },
          encoding: "utf8",
        });
        const reported = readFileSync(seen, "utf8");
        const args =
          reported
            .split("\n")[0]
            ?.replace(/^ARGS:/u, "")
            .split(" ") ?? [];
        // leanpi 0.1.33's built-in permissions refuse every shell call in -p mode when the user
        // defaults are empty; the arm research needs the no-prompt profile it used to inherit.
        expect(args).toEqual(expect.arrayContaining(["-p", "--approve", "--safety", "low"]));
        expect(reported).toContain(
          execFileSync("node", ["--version"], { encoding: "utf8" }).trim(),
        );
        expect(reported).toContain(
          execFileSync("pnpm", ["--version"], { encoding: "utf8" }).trim(),
        );
        if (spawnSync("sh", ["-c", "command -v Xvfb"]).status === 0) {
          expect(reported).toContain("XVFB:ok");
        }
        const xwayland = spawnSync("sh", ["-c", "pgrep -a Xwayland | head -1"], {
          encoding: "utf8",
        }).stdout;
        const displayNumber = / :(\d+)\b/u.exec(xwayland)?.[1];
        if (displayNumber) {
          expect(reported).toContain(`DISPLAY::${displayNumber}`);
          expect(reported).toMatch(new RegExp(`XSOCK:.*X${displayNumber}\\b`, "u"));
        }
      } finally {
        rmSync(installRoot, { recursive: true, force: true });
      }
    },
  );

  // `pnpm test` runs `playwright install chromium`, which updates `.links` and removes stale builds.
  // With the host cache read-only it hangs on a broken `.links`; with it writable the arm can delete
  // the host's browsers. The jail gets a private writable root with the matching builds mounted ro.
  it.skipIf(!canJailArm)(
    "gives the arm a writable playwright cache without exposing the host's browsers",
    () => {
      root = makeTempDirSync("run-arm-");
      const fakeHome = makeTempDirSync("run-arm-home-");
      const seen = path.join(root, "game", "seen.txt");
      const hostBrowser = path.join(fakeHome, ".cache", "ms-playwright", "chromium-1234");
      mkdirSync(hostBrowser, { recursive: true });
      writeFileSync(path.join(hostBrowser, "INSTALLATION_COMPLETE"), "ok\n");
      const manifest = path.join(root, "game", "node_modules", "playwright-core", "browsers.json");
      mkdirSync(path.dirname(manifest), { recursive: true });
      writeFileSync(
        manifest,
        JSON.stringify({ browsers: [{ name: "chromium", revision: "1234" }] }),
      );
      const stub = path.join(root, "leanpi", "bin", "leanpi");
      mkdirSync(path.dirname(stub), { recursive: true });
      writeFileSync(
        stub,
        `#!/bin/sh\n[ "$1" = trust ] && exit 0\n{\n  test -f "$HOME/.cache/ms-playwright/chromium-1234/INSTALLATION_COMPLETE" && echo browser\n  echo probe > "$HOME/.cache/ms-playwright/probe" 2>/dev/null && echo writable\n  echo x 2>/dev/null >> "$HOME/.cache/ms-playwright/chromium-1234/INSTALLATION_COMPLETE" && echo host-writable || echo host-readonly\n} > ${seen} 2>&1\n`,
      );
      chmodSync(stub, 0o755);
      mkdirSync(path.join(root, "xdg", "leanpi"), { recursive: true });
      writeFileSync(path.join(root, "xdg", "leanpi", "leanpi.config.yaml"), "{}\n");
      writeFileSync(path.join(root, "game", "package.json"), "{}");

      try {
        spawnSync("bash", [SCRIPT, path.join(root, "game"), path.join(root, "out")], {
          env: {
            ...process.env,
            HOME: fakeHome,
            PATH: `${path.dirname(stub)}:${process.env.PATH}`,
            ...Object.fromEntries([["WM_XDG", path.join(root, "xdg")]]),
          },
          encoding: "utf8",
        });
        expect(readFileSync(seen, "utf8")).toBe("browser\nwritable\nhost-readonly\n");
        expect(readFileSync(path.join(hostBrowser, "INSTALLATION_COMPLETE"), "utf8")).toBe("ok\n");
        expect(existsSync(path.join(fakeHome, ".cache", "ms-playwright", "probe"))).toBe(false);
        expect(existsSync(path.join(root, "out", "ms-playwright", "probe"))).toBe(true);
      } finally {
        rmSync(fakeHome, { recursive: true, force: true });
      }
    },
  );

  // A tool shim in $HOME/bin or $HOME/.local/share/pnpm must not turn the whole home into a
  // read-only bind over the writable mounts: that would leak a secret in $HOME and make pnpm's
  // store or the sandbox read-only (review round 1).
  it.skipIf(!canJailArm)(
    "keeps $HOME hidden while a pnpm shim under $HOME/bin leaves pnpm and the sandbox writable",
    () => {
      root = makeTempDirSync("run-arm-");
      const fakeHome = makeTempDirSync("run-arm-home-");
      const sandbox = path.join(fakeHome, "projects");
      const game = path.join(sandbox, "game");
      const seen = path.join(game, "seen.txt");
      const modules = path.join(fakeHome, ".local", "opt", "leanpi", "node_modules");
      const pkg = path.join(modules, "leanpi");
      mkdirSync(path.join(pkg, "bin"), { recursive: true });
      writeFileSync(path.join(pkg, "package.json"), "{}");
      const leanpi = path.join(pkg, "bin", "leanpi.js");
      writeFileSync(
        leanpi,
        `#!/bin/sh\n[ "$1" = trust ] && exit 0\n{\n  test -e "$HOME/secret-proof.txt" && echo secret-leaked || echo secret-hidden\n  command -v pnpm >/dev/null 2>&1 && echo pnpm-found || echo pnpm-missing\n  echo ok > "$HOME/.local/share/pnpm/written.txt" 2>/dev/null && echo pnpm-writable || echo pnpm-readonly\n  echo ok > "${sandbox}/written.txt" 2>/dev/null && echo sandbox-writable || echo sandbox-readonly\n} > ${seen} 2>&1\n`,
      );
      chmodSync(leanpi, 0o755);
      mkdirSync(path.join(modules, ".bin"), { recursive: true });
      symlinkSync("../leanpi/bin/leanpi.js", path.join(modules, ".bin", "leanpi"));
      const localBin = path.join(fakeHome, ".local", "bin");
      mkdirSync(localBin, { recursive: true });
      symlinkSync(path.join(modules, ".bin", "leanpi"), path.join(localBin, "leanpi"));
      const homeBin = path.join(fakeHome, "bin");
      mkdirSync(homeBin, { recursive: true });
      const pnpmShim = path.join(homeBin, "pnpm");
      writeFileSync(pnpmShim, "#!/bin/sh\necho fake-pnpm\n");
      chmodSync(pnpmShim, 0o755);
      mkdirSync(path.join(fakeHome, ".local", "share", "pnpm"), { recursive: true });
      writeFileSync(path.join(fakeHome, "secret-proof.txt"), "sealed\n");
      mkdirSync(game, { recursive: true });
      writeFileSync(path.join(game, "package.json"), "{}");
      mkdirSync(path.join(root, "xdg", "leanpi"), { recursive: true });
      writeFileSync(path.join(root, "xdg", "leanpi", "leanpi.config.yaml"), "{}\n");

      try {
        spawnSync("bash", [SCRIPT, game, path.join(root, "out")], {
          env: {
            ...process.env,
            HOME: fakeHome,
            PATH: `${homeBin}:${localBin}:${process.env.PATH}`,
            ...Object.fromEntries([["WM_XDG", path.join(root, "xdg")]]),
          },
          encoding: "utf8",
        });
        expect(readFileSync(seen, "utf8")).toBe(
          "secret-hidden\npnpm-found\npnpm-writable\nsandbox-writable\n",
        );
        expect(existsSync(path.join(fakeHome, ".local", "share", "pnpm", "written.txt"))).toBe(
          true,
        );
        expect(existsSync(path.join(sandbox, "written.txt"))).toBe(true);
      } finally {
        rmSync(fakeHome, { recursive: true, force: true });
      }
    },
  );

  // Without a PID namespace the arm's `/proc` lists host processes and their command lines, including
  // other lanes' checkouts and proof runs (wm-platformer-9 saw prd996-template's playtests and got
  // distracted). `--unshare-pid` gives the jail a /proc of only its own processes.
  it.skipIf(!canJailArm)("hides host processes from the arm", async () => {
    root = makeTempDirSync("run-arm-");
    const marker = `tn-run-arm-process-${process.pid}`;
    // GNU sleep rejects a trailing marker as an invalid duration and exits at once; keep a
    // long-lived node process whose own argv carries the marker.
    const outside = spawn(process.execPath, ["-e", "setTimeout(() => {}, 300_000)", marker], {
      stdio: "ignore",
    });
    const seen = path.join(root, "game", "seen.txt");
    const stub = path.join(root, "leanpi", "bin", "leanpi");
    mkdirSync(path.dirname(stub), { recursive: true });
    writeFileSync(
      stub,
      `#!/bin/sh\n[ "$1" = trust ] && exit 0\nfound=hidden\nfor f in /proc/[0-9]*/cmdline; do\n  case "$(tr '\\0' ' ' < "$f" 2>/dev/null)" in *${marker}*) found=visible;; esac\ndone\necho "$found" > ${seen}\n`,
    );
    chmodSync(stub, 0o755);
    mkdirSync(path.join(root, "xdg", "leanpi"), { recursive: true });
    writeFileSync(path.join(root, "xdg", "leanpi", "leanpi.config.yaml"), "{}\n");
    mkdirSync(path.join(root, "game"));
    writeFileSync(path.join(root, "game", "package.json"), "{}");

    try {
      for (let i = 0; i < 100 && pidsWithMarker(marker).length === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(outside.exitCode).toBeNull();
      expect(pidsWithMarker(marker)).not.toEqual([]);
      spawnSync("bash", [SCRIPT, path.join(root, "game"), path.join(root, "out")], {
        env: {
          ...process.env,
          PATH: `${path.dirname(stub)}:${process.env.PATH}`,
          ...Object.fromEntries([["WM_XDG", path.join(root, "xdg")]]),
        },
        encoding: "utf8",
      });
      expect(readFileSync(seen, "utf8")).toBe("hidden\n");
    } finally {
      outside.kill("SIGKILL");
    }
  });

  // The arm builds as a developer would, on a machine holding only its own project: round 2 read the
  // sealed proof out of a repo checkout on this disk (wm-platformer-2, 2026-11-13).
  it.skipIf(!canJailArm)("hides every file outside the sandbox from the arm", () => {
    root = makeTempDirSync("run-arm-");
    const secret = makeTempDirSync("run-arm-secret-");
    writeFileSync(path.join(secret, "proof.json"), "{}");
    const seen = path.join(root, "game", "seen.txt");
    mkdirSync(path.join(root, "leanpi", "bin"), { recursive: true });
    writeFileSync(path.join(root, "leanpi", "package.json"), "{}");
    const stub = path.join(root, "leanpi", "bin", "leanpi");
    const probe = path.join(secret, "proof.json");
    writeFileSync(
      stub,
      `#!/bin/sh\n[ "$1" = trust ] && exit 0\n{ test -e ${probe} && echo secret; test -e ${root}/brief.md && echo brief; } > ${seen}\n`,
    );
    chmodSync(stub, 0o755);
    writeFileSync(path.join(root, "brief.md"), "brief");
    mkdirSync(path.join(root, "xdg", "leanpi"), { recursive: true });
    writeFileSync(path.join(root, "xdg", "leanpi", "leanpi.config.yaml"), "{}\n");
    mkdirSync(path.join(root, "game"));
    writeFileSync(path.join(root, "game", "package.json"), "{}");

    try {
      spawnSync("bash", [SCRIPT, path.join(root, "game"), path.join(root, "out")], {
        env: {
          ...process.env,
          PATH: `${path.join(root, "leanpi", "bin")}:${process.env.PATH}`,
          ...Object.fromEntries([["WM_XDG", path.join(root, "xdg")]]),
        },
        encoding: "utf8",
      });
      expect(readFileSync(seen, "utf8")).toBe("brief\n");
    } finally {
      rmSync(secret, { recursive: true, force: true });
    }
  });
});
