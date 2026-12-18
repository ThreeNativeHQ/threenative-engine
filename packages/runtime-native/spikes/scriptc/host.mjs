import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export function buildHost(out, entry, { staticOnly = false } = {}) {
  const object = join(out, "host.o");
  const glue = join(out, "libhost.a");
  if (!staticOnly) {
    execFileSync("clang", [
      "-std=c11",
      "-Wall",
      "-Wextra",
      "-Werror",
      "-O2",
      "-pthread",
      "-c",
      fileURLToPath(new URL("host.c", import.meta.url)),
      "-o",
      object,
    ]);
    const objects = [object];
    if (entry) {
      const runtime = fileURLToPath(new URL("../../src", import.meta.url));
      for (const file of [join(runtime, "storage/local_storage.cpp"), fileURLToPath(new URL("storage.cpp", import.meta.url))]) {
        const output = join(out, `storage${objects.length}.o`);
        execFileSync("clang++", ["-std=c++20", "-O2", "-I", runtime, `-DTN_PLAYER_ENTRY=${JSON.stringify(entry)}`, "-c", file, "-o", output]);
        objects.push(output);
      }
    }
    execFileSync("ar", ["rcs", glue, ...objects]);
  }
  const fn = (name, params, returns) => ({ name, symbol: name, params, returns });
  return {
    functions: [
      ...(entry ? [fn("playerStorageRead",["bytes","mutable-bytes"],"i32"),fn("playerStorageWrite",["bytes","bytes"],"bool")]:[]),
      fn("playerClock", [], "f64"),
      fn("playerNumericOption",["bytes"],"f64"),
      fn("playerDebugFlag", ["bytes"], "i32"),
      fn("playerLaunchOption", ["u32", "mutable-bytes"], "i32"),
      fn("playerInput", ["mutable-bytes"], "i32"),
      fn("playerDriverLine", ["mutable-bytes"], "i32"),
      fn("playerLoad", ["bytes"], "pointer"),
      fn("playerPoll", ["pointer"], "i32"),
      fn("playerCopy", ["pointer", "mutable-bytes"], "bool"),
    ],
    libraries: staticOnly ? [] : [glue],
    system_libraries: ["pthread"],
  };
}
