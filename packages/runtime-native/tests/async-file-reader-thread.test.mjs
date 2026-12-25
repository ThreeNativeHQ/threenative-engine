// X043: phones have no libuv, and their file reads ran on the game thread. This compiles the
// reader the way a phone does (MYSTRAL_HAS_LIBUV unset) and checks that a read does not happen
// inside readFile(). A FIFO with no writer blocks any read, so a read in place hangs and fails.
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
#include <csignal>
int main(int, char** argv) {
    std::signal(SIGPIPE, SIG_IGN);  // the reader may close the FIFO before the write lands
    auto& reader = mystral::fs::getAsyncFileReader();
    reader.init();
    std::string order;
    bool done = false;
    reader.readFile(argv[1], [&](std::vector<uint8_t> data, std::string error) {
        order += std::string(data.begin(), data.end()) + "|" + error + ";";
    });
    std::printf("returned\\n");
    std::ofstream(argv[1]) << "fifo";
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
    execFileSync("mkfifo", [join(dir, "fifo")]);
    execFileSync(process.env.CXX ?? "c++", [
      "-std=c++17", "-pthread", "-I", join(root, "include"),
      join(root, "src/fs/async_file.cpp"), join(dir, "main.cpp"), "-o", join(dir, "reader"),
    ]);
    // The FIFO's size is unknown to a seek, so the first read reports an open error.
    const out = execFileSync(join(dir, "reader"), [join(dir, "fifo"), join(dir, "plain")], {
      timeout: 10_000,
      encoding: "utf8",
    });
    assert.match(out, /^returned\n/);
    assert.match(out, /\|Failed to open file: [^;]*;234;0:Failed to open file: \/no\/such\/file;/);
    // Shutdown leaves no read for the next owner of the singleton reader.
    assert.match(out, /delivered=3\n/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
