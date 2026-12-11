import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const catalog = fileURLToPath(new URL("../../../three-native/api/catalog.json", import.meta.url));

export function scriptwCatalog(out, three) {
  const { reference } = JSON.parse(readFileSync(catalog, "utf8"));
  if (JSON.parse(readFileSync(join(three, "package.json"), "utf8")).version !== reference.three)
    throw new Error("scriptw needs the catalog's pinned three version");
  appendFileSync(
    join(out, "support.ts"),
    readFileSync(new URL("catalog-support.ts", import.meta.url)),
  );
  appendFileSync(
    join(out, "support.ts"),
    readFileSync(new URL("../../../three-native/src/addons/data-utils.ts", import.meta.url)),
  );
  return catalog;
}

// Native scriptw currently targets Linux x64. Reuse the primary checkout's staged Skia in a worktree.
export function buildCanvas(runtime, gen, ffi) {
  const primary = dirname(
    execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      encoding: "utf8",
    }).trim(),
  );
  const skia = [
    process.env.SCRIPTW_SKIA,
    join(runtime, "third_party/skia"),
    join(primary, "packages/runtime-native/third_party/skia"),
  ].find((root) => root && existsSync(join(root, "build/linux-gpu/lib/Release/x64/libskia.a")));
  if (!skia)
    throw new Error("Stage Linux x64 Skia or set SCRIPTW_SKIA to the staged skia directory");
  ffi.libraries.push(join(skia, "build/linux-gpu/lib/Release/x64/libskia.a"));
  ffi.system_libraries.push("fontconfig", "freetype", "dl");
  return ["spikes/scriptc/canvas.cpp", "src/canvas/canvas2d.cpp"].map((file, i) => {
    const object = join(gen, `canvas${i}.o`);
    execFileSync(
      "clang++",
      [
        "-std=c++20",
        "-O1",
        "-DMYSTRAL_HAS_SKIA",
        "-I",
        join(runtime, "include"),
        "-I",
        join(runtime, "src"),
        "-I",
        join(skia, "build/include"),
        "-c",
        resolve(runtime, file),
        "-o",
        object,
      ],
      { stdio: "inherit" },
    );
    return object;
  });
}
