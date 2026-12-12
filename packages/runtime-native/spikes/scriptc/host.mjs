import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export function buildHost(out) {
  const object = join(out, "host.o");
  const glue = join(out, "libhost.a");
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
  execFileSync("ar", ["rcs", glue, object]);
  const fn = (name, params, returns) => ({ name, symbol: name, params, returns });
  return {
    functions: [
      fn("playerClock", [], "f64"),
      fn("playerDebugFlag", ["bytes"], "i32"),
      fn("playerInput", ["mutable-bytes"], "i32"),
      fn("playerLoad", ["bytes"], "pointer"),
      fn("playerPoll", ["pointer"], "i32"),
      fn("playerCopy", ["pointer", "mutable-bytes"], "bool"),
    ],
    libraries: [glue],
    system_libraries: ["pthread"],
  };
}
