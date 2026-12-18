import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const revision = "cd15edd88e174b45b95415b825800dbc7daa8569";
const source = resolve(process.argv[2] ?? "");
if (
  execFileSync("git", ["-C", source, "rev-parse", "HEAD"], { encoding: "utf8" }).trim() !==
    revision ||
  execFileSync("git", ["-C", source, "status", "--porcelain", "--", "native", "LICENSE"], {
    encoding: "utf8",
  }).trim()
) {
  throw new Error(`Expected a clean AnyHair source checkout at ${revision}`);
}
const root = fileURLToPath(new URL("../", import.meta.url));
const out = join(root, "wasm/hair");
const sources = [
  "spatial_and_manifold",
  "flow_and_features",
  "geodesic_and_clumps",
  "precision_postpass",
  "c_api",
];
const files = {};
for (const [name, flags] of [
  ["mesh_to_groom", []],
  ["mesh_to_groom_64", ["-pthread", "-sMEMORY64=1", "-sPTHREAD_POOL_SIZE=4"]],
]) {
  execFileSync(
    process.env.EMXX ?? "em++",
    [
      "-std=c++20",
      "-O3",
      "-flto",
      "-DNDEBUG",
      "-msimd128",
      "-msse2",
      "-fwasm-exceptions",
      ...flags,
      "-sMODULARIZE=1",
      "-sEXPORT_ES6=1",
      "-sENVIRONMENT=worker",
      "-sINCOMING_MODULE_JS_API=wasmBinary,mainScriptUrlOrBlob",
      "-sALLOW_MEMORY_GROWTH=1",
      "-sINITIAL_MEMORY=67108864",
      "-sSTACK_SIZE=2097152",
      '-sEXPORTED_FUNCTIONS=["_tn_anyhair_solve","_tn_anyhair_error","_malloc","_free"]',
      '-sEXPORTED_RUNTIME_METHODS=["UTF8ToString","wasmMemory"]',
      "-I",
      join(source, "native/include"),
      ...sources.map((name) => join(source, "native/src", `${name}.cpp`)),
      join(root, "cpp/tn_anyhair.cpp"),
      "-o",
      join(out, `${name}.mjs`),
    ],
    { stdio: "inherit" },
  );
  const wasm = `${name}.wasm`;
  files[wasm] = createHash("sha256")
    .update(readFileSync(join(out, wasm)))
    .digest("hex");
}
copyFileSync(join(source, "LICENSE"), join(out, "LICENSE"));
writeFileSync(
  join(out, "checksums.json"),
  `${JSON.stringify({ anyHairCommit: revision, files }, null, 2)}\n`,
);
