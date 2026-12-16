// PRD-986 fixes 1 and 3, proven from Linux: src/platform/windows_scheduling.cpp is cross-compiled with clang into a
// Windows executable (Wine's Windows headers and kernel32 import library, no MSVC SDK). The executable must export
// NvOptimusEnablement and AmdPowerXpressRequestHighPerformance, which is what a hybrid-GPU driver reads, and it must
// join MMCSS "Games" under Wine (exit 0). This proves the object, not a real Windows player run: that needs a
// Windows host (PRD-986 "Blocked on").
// Exit 75 means a tool is missing (could not check), never a pass.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const wineInclude = "/usr/include/wine";
const kernel32 = "/usr/lib/wine/x86_64-windows/libkernel32.a";
const missing = ["clang++", "lld-link", "llvm-objdump", "wine"].filter((tool) => spawnSync("sh", ["-c", `command -v ${tool}`]).status !== 0);
if (!existsSync(join(wineInclude, "windows/windows.h"))) missing.push(`${wineInclude}/windows/windows.h`);
if (!existsSync(kernel32)) missing.push(kernel32);
if (missing.length > 0) {
  console.error(`TN_WINDOWS_SCHEDULING_UNCHECKED: missing ${missing.join(", ")}`);
  process.exit(75);
}

const work = mkdtempSync(join(tmpdir(), "tn-windows-scheduling-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const main = join(work, "main.cpp");
// No CRT: the entry point calls the function under test and exits with its answer.
writeFileSync(main, `#include "mystral/platform/windows_scheduling.h"
extern "C" void __stdcall ExitProcess(unsigned);
extern "C" void mainCRTStartup() { ExitProcess(mystral::platform::joinGamesTask() ? 0 : 3); }
`);
// The CRT-free link has no thread-safe-static or unwind runtime; the player links the real CRT.
const flags = ["--target=x86_64-pc-windows-msvc", "-std=c++20", "-O1", "-fno-threadsafe-statics", "-fno-exceptions",
  "-fno-asynchronous-unwind-tables", "-nostdinc", "-isystem", join(wineInclude, "msvcrt"), "-isystem", join(wineInclude, "windows"),
  `-I${join(native, "include")}`];
const objects = [[join(native, "src/platform/windows_scheduling.cpp"), "ws.obj"], [main, "main.obj"]].map(([source, object]) => {
  execFileSync("clang++", [...flags, "-c", source, "-o", join(work, object)], { stdio: "inherit" });
  return join(work, object);
});
const exe = join(work, "scheduling.exe");
execFileSync("lld-link", ["/nologo", "/nodefaultlib", "/entry:mainCRTStartup", "/subsystem:console", `/out:${exe}`, ...objects, kernel32], { stdio: "inherit" });

const headers = execFileSync("llvm-objdump", ["-p", exe], { encoding: "utf8" });
const exports = headers.slice(headers.indexOf("Export Table"));
for (const name of ["NvOptimusEnablement", "AmdPowerXpressRequestHighPerformance"])
  assert.match(exports, new RegExp(`\\b${name}\\b`), `${name} is not exported:\n${exports}`);

// A private prefix and no display: Wine starts no window and reads no user state.
const env = { ...process.env, WINEPREFIX: join(work, "prefix"), WINEDEBUG: "-all" };
delete env.DISPLAY;
delete env.WAYLAND_DISPLAY;
const run = spawnSync("wine", [exe], { env, encoding: "utf8", timeout: 300_000 });
assert.equal(run.status, 0, `joinGamesTask under Wine exited ${run.status} (3 = not joined)\n${run.stderr}`);
console.log("TN_WINDOWS_SCHEDULING_OK exports=NvOptimusEnablement,AmdPowerXpressRequestHighPerformance mmcss=Games(wine)");
