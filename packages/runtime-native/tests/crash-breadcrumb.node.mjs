// Linux proof against the production signal handler without a display or a runtime build.
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { tsImport } from "tsx/esm/api";

const { makeTempDirSync } = await tsImport("../../../test-support/temp-dir.js", import.meta.url);
const native = fileURLToPath(new URL("../", import.meta.url));

test("a real signal persists a private breadcrumb which exactly one next launch can consume", async () => {
  const root = makeTempDirSync("tn-crash-");
  try {
    const source = join(root, "probe.cpp");
    const executable = join(root, "probe");
    const bundle = join(root, "private game.js");
    writeFileSync(bundle, "secret game source");
    writeFileSync(source, `
      #include "mystral/platform/crash_policy.h"
      #include <csignal>
      #include <cstdlib>
      #include <iostream>

      int main(int argc, char** argv) {
        using namespace mystral::platform;
        std::cout << prepareCrashBreadcrumb(argv[1], argv[2]);
        if (argc < 4) return 0;
        if (std::string(argv[3]) == "android") {
          std::signal(SIGABRT, +[](int) { std::_Exit(42); });
          applyCrashHandlerPolicy(CrashHandlerPolicy::LeaveToPlatform);
        } else {
          installCrashHandlers();
        }
        std::raise(SIGABRT);
        return 2;
      }
    `);
    const compile = spawnSync(process.env.CXX ?? "c++", [
      "-std=c++17", '-DMYSTRAL_VERSION="0.3.29"', "-I", join(native, "include"),
      source, join(native, "src/platform/crash_handlers.cpp"), "-o", executable,
    ], { encoding: "utf8", timeout: 20_000 });
    assert.equal(compile.status, 0, compile.stderr);

    const android = spawnSync(executable, [root, bundle, "android"], { encoding: "utf8", timeout: 5_000 });
    assert.equal(android.status, 42);
    const files = () => readdirSync(root).filter((name) => !["probe", "probe.cpp", "private game.js"].includes(name));
    assert.deepEqual(files(), []);

    const before = Math.floor(Date.now() / 1000);
    const crash = spawnSync(executable, [root, bundle, "crash"], { encoding: "utf8", timeout: 5_000 });
    assert.equal(crash.status, 1, crash.stderr);
    assert.match(crash.stderr, /Caught signal SIGABRT/u);
    const [file] = files();
    assert.equal(files().length, 1);
    const bytes = readFileSync(join(root, file), "utf8");
    const stamp = new RegExp(`^signal=${constants.signals.SIGABRT} version=0\\.3\\.29 platform=linux utc=(\\d+)$`, "u").exec(bytes);
    assert.ok(stamp, "only signal, version, platform and UTC may be persisted");
    assert.ok(Number(stamp[1]) >= before && Number(stamp[1]) <= Math.floor(Date.now() / 1000));

    const launch = (path) => promisify(execFile)(executable, [root, path], { timeout: 5000 });
    assert.equal((await launch(join(root, "another game.js"))).stdout, "");
    const reads = await Promise.all([launch(bundle), launch(bundle)]);
    assert.deepEqual(reads.map((result) => result.stdout).sort(), ["", bytes]);
    assert.deepEqual(files(), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
