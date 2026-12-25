// X044: the sweep runs off the game thread, one at a time, and teardown joins it. android_main.cpp
// builds only for Android, but its priority section uses Linux calls only, so it runs here with a
// log call that stalls: that holds a sweep open while the next second's sweep comes due.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";

const main = readFileSync(new URL("../src/platform/android_main.cpp", import.meta.url), "utf8");
const end = "}  // namespace mystral::platform";
const section = main.slice(main.indexOf("namespace mystral::platform {"), main.indexOf(end) + end.length);
const stops = section.includes("void stopGameThreadPriority(");

const source = `
#include <algorithm>
#include <atomic>
#include <cerrno>
#include <chrono>
#include <climits>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <future>
#include <string>
#include <thread>
#include <dirent.h>
#include <dlfcn.h>
#include <sched.h>
#include <sys/resource.h>
#include <unistd.h>
static std::atomic<int> inside{0}, most{0}, lines{0};
static void report() {
    if (lines++ == 0) return;  // the sweep at start runs on the game thread
    const int now = ++inside;
    if (now > most) most = now;
    std::this_thread::sleep_for(std::chrono::milliseconds(2500));
    --inside;
}
#define LOGI(...) report()
${section}
int main() {
    using namespace std::chrono_literals;
    mystral::platform::startGameThreadPriority(true);
    for (int second = 0; second < 2; ++second) {
        std::thread([] { std::this_thread::sleep_for(20s); }).detach();  // the report line changes
        std::this_thread::sleep_for(1100ms);
        mystral::platform::noteGameFrameWork(0);
    }
    std::this_thread::sleep_for(200ms);
    ${stops ? "mystral::platform::stopGameThreadPriority();" : ""}
    std::printf("most=%d running=%d\\n", most.load(), inside.load());
    std::fflush(stdout);
    _exit(0);
}
`;

test("one thread sweep runs at a time and teardown joins it", () => {
  const dir = mkdtempSync(join(tmpdir(), "tn-priority-sweep-"));
  try {
    writeFileSync(join(dir, "main.cpp"), source);
    execFileSync(process.env.CXX ?? "c++", [
      "-std=c++17", "-pthread", join(dir, "main.cpp"), "-ldl", "-o", join(dir, "sweep"),
    ]);
    const out = execFileSync(join(dir, "sweep"), { timeout: 30_000, encoding: "utf8" });
    assert.equal(out, "most=1 running=0\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
