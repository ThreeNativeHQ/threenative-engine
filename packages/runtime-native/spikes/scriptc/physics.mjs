import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const runtime = resolve(here, "../..");
export const physicsSource = resolve(runtime, "../physics/src/native/scriptw.ts");

export function buildPhysics(out) {
  const crate = join(runtime, "native/physics");
  const target = join(crate, "target");
  execFileSync("cargo", [
    "build",
    "--locked",
    "--manifest-path",
    join(crate, "Cargo.toml"),
    "--target-dir",
    target,
  ]);
  const object = join(out, "physics.o");
  const glue = join(out, "libphysics.a");
  execFileSync("clang", [
    "-std=c11",
    "-Wall",
    "-Wextra",
    "-Werror",
    "-O2",
    "-I",
    join(runtime, "include"),
    "-c",
    join(here, "physics.c"),
    "-o",
    object,
  ]);
  execFileSync("ar", ["rcs", glue, object]);
  const fn = (name, params, returns, symbol = name) => ({ name, params, returns, symbol });
  return {
    ffi_format: 7,
    functions: [
      fn("physicsCreate", ["f32", "f32", "f32"], "pointer"),
      fn("physicsBody", ["pointer", "u32", "u32", "u32", ...Array(7).fill("f32")], "bool"),
      fn("physicsCharacter", ["pointer", "u32", "f32", "f32"], "bool"),
      fn("physicsStep", ["pointer", "f32", "bytes"], "bool"),
      fn("physicsTransforms", ["pointer", "mutable-bytes"], "i32"),
      fn("physicsCharacters", ["pointer", "mutable-bytes"], "i32"),
      fn("physicsContacts", ["pointer", "u32", "bytes", "mutable-bytes"], "i32"),
      fn("physicsDestroy", ["pointer"], "void", "tn_physics_destroy"),
    ],
    libraries: [glue, join(target, "debug/libthreenative_native_physics.a")],
    system_libraries: ["dl", "pthread", "m"],
  };
}
