// X043: phones have no libuv, and their file reads ran on the game thread. This compiles the
// reader the way a phone does (MYSTRAL_HAS_LIBUV unset) and checks that a read does not happen
// inside readFile(). A test hook holds the first read until readFile() has returned, so a read in
// place never returns. A FIFO with no writer blocks open for ever: shutdown must not wait on one.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));

const source = `
#include "mystral/fs/async_file.h"
#include <cstdio>
#include <fstream>
#include <thread>
#include <chrono>
#include <atomic>
static std::atomic<bool> released{false};
static std::string held;
void tnAsyncFileTestHold(const std::string& path) {
    while (path == held && !released) std::this_thread::sleep_for(std::chrono::milliseconds(1));
}
int main(int argc, char** argv) {
    auto& reader = mystral::fs::getAsyncFileReader();
    reader.init();
    if (argc == 2) {  // shutdown with a read of a FIFO that no one writes
        std::string refused;
        reader.readFile(argv[1], [&](std::vector<uint8_t>, std::string error) { refused = error; });
        std::this_thread::sleep_for(std::chrono::milliseconds(100));  // the worker takes the read
        reader.shutdown();
        std::printf("%s\\n", refused.c_str());
        return 0;
    }
    held = argv[1];
    std::string order;
    bool done = false;
    reader.readFile(argv[1], [&](std::vector<uint8_t> data, std::string error) {
        order += std::string(data.begin(), data.end()) + "|" + error + ";";
    });
    std::printf("returned\\n");
    released = true;
    reader.readFile(argv[2], [&](std::vector<uint8_t> data, std::string) {
        order += std::string(data.begin(), data.end()) + ";";
    }, 2, 3);
    reader.readFile("/no/such/file", [&](std::vector<uint8_t> data, std::string error) {
        order += std::to_string(data.size()) + ":" + error + ";";
        done = true;
    });
    for (int i = 0; i < 5000 && !done; ++i) {
        reader.processCompletedReads();
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    std::printf("%s\\n", order.c_str());
    int delivered = 0;
    for (int i = 0; i < 3; ++i)
        reader.readFile(argv[2], [&](std::vector<uint8_t>, std::string) { ++delivered; });
    reader.shutdown();
    std::printf("delivered=%d\\n", delivered);
}
`;

test("a read without libuv does not run on the calling thread", () => {
  const dir = mkdtempSync(join(tmpdir(), "tn-async-file-"));
  try {
    writeFileSync(join(dir, "main.cpp"), source);
    writeFileSync(join(dir, "plain"), "0123456789");
    writeFileSync(join(dir, "first"), "one");
    execFileSync("mkfifo", [join(dir, "fifo")]);
    execFileSync(process.env.CXX ?? "c++", [
      "-std=c++17", "-pthread", "-DTN_ASYNC_FILE_TEST_HOLD", "-I", join(root, "include"),
      join(root, "src/fs/async_file.cpp"), join(dir, "main.cpp"), "-o", join(dir, "reader"),
    ]);
    const out = execFileSync(join(dir, "reader"), [join(dir, "first"), join(dir, "plain")], {
      timeout: 10_000,
      encoding: "utf8",
    });
    assert.match(out, /^returned\n/);
    assert.match(out, /one\|;234;0:Failed to open file: \/no\/such\/file;/);
    // Shutdown leaves no read for the next owner of the singleton reader.
    assert.match(out, /delivered=3\n/);
    // A blocked open would hold the join in shutdown() past the timeout.
    const blocked = execFileSync(join(dir, "reader"), [join(dir, "fifo")], {
      timeout: 5_000,
      encoding: "utf8",
    });
    assert.match(blocked, /^TN_FILE_NOT_REGULAR: /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
