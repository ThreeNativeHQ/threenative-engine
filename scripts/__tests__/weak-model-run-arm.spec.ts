import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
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
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("run-arm.sh", () => {
  let root = "";
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  // A capped or finished arm left its agent, vite and Xvfb running, and the sealed proof then ran
  // beside them (wm-platformer-2, 2026-11-13). The arm is over only when its whole scope is gone.
  it.skipIf(!canJailArm)("stops every process the arm started before it returns", () => {
    root = makeTempDirSync("run-arm-");
    const pidFile = path.join(root, "child.pid");
    mkdirSync(path.join(root, "leanpi", "bin"), { recursive: true });
    writeFileSync(path.join(root, "leanpi", "package.json"), "{}");
    const stub = path.join(root, "leanpi", "bin", "leanpi");
    writeFileSync(
      stub,
      `#!/bin/sh\n[ "$1" = trust ] && exit 0\nsleep 300 &\necho $! > ${pidFile}\n`,
    );
    chmodSync(stub, 0o755);
    mkdirSync(path.join(root, "xdg", "leanpi"), { recursive: true });
    writeFileSync(path.join(root, "xdg", "leanpi", "leanpi.config.yaml"), "{}\n");
    mkdirSync(path.join(root, "game"));
    writeFileSync(path.join(root, "game", "package.json"), "{}");

    spawnSync("bash", [SCRIPT, path.join(root, "game"), path.join(root, "out")], {
      env: {
        ...process.env,
        PATH: `${path.join(root, "leanpi", "bin")}:${process.env.PATH}`,
        ...Object.fromEntries([["WM_XDG", path.join(root, "xdg")]]),
      },
      encoding: "utf8",
    });

    const child = Number(readFileSync(pidFile, "utf8"));
    const left = alive(child);
    if (left) execFileSync("kill", [String(child)]);
    expect(left).toBe(false);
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

  // Without a PID namespace the arm's `/proc` lists host processes and their command lines, including
  // other lanes' checkouts and proof runs (wm-platformer-9 saw prd996-template's playtests and got
  // distracted). `--unshare-pid` gives the jail a /proc of only its own processes.
  it.skipIf(!canJailArm)("hides host processes from the arm", () => {
    root = makeTempDirSync("run-arm-");
    const marker = `tn-run-arm-process-${process.pid}`;
    const outside = spawn("sleep", ["300", marker], { stdio: "ignore" });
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
