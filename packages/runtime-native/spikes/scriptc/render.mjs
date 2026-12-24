// Linux headless renderer, configured with -DTN_ENGINE_ONLY=ON. The player already links core.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const runtime = fileURLToPath(new URL("../../", import.meta.url));

export function buildRenderer(out, hud = false, audio = false, { staticOnly = false } = {}) {
  const sound = [];
  if (audio) {
    const fn = (name, params, returns = "void") => sound.push({ name, symbol: name, params, returns });
    fn("playerAudioDecode", ["bytes"], "u32");
    fn("playerAudioCreate", ["f64", "u32", "u32"], "u32");
    fn("playerAudioFill", ["u32", "u32", "bytes"]);
    fn("playerAudioBus", [], "u32");
    fn("playerAudioPlay", ["u32", "u32", "bool", "f64", "f64", "f64", "bool", "f64", "bool", "f64", "f64"], "u32");
    fn("playerAudioTime", [], "f64");
    fn("playerAudioDuration", ["u32"], "f64");
    fn("playerAudioTarget", ["u32", "f64", "f64", "f64"]);
    fn("playerAudioPosition", ["u32", "f64", "f64", "f64"]);
    fn("playerAudioListener", Array(9).fill("f64"));
    fn("playerAudioLevel", ["u32", "f64", "f64"]);
    fn("playerAudioGain", ["u32", "f64", "f64"]);
    fn("playerAudioCompress", ["u32", ...Array(5).fill("f64")]);
    fn("playerAudioCount", ["u32", "u32"], "u32");
    fn("playerAudioHold", ["u32", "bool"]);
    fn("playerAudioStop", ["u32", "u32"], "bool");
    fn("playerAudioRate", ["u32", "f64"]);
    fn("playerAudioDispose", ["u32"]);
    fn("playerAudioPaused", ["bool"]);
    fn("playerAudioClose", []);
  }
  const libraries = [];
  const systemLibraries = [];
  if (!staticOnly) {
    const libs = resolve(process.env.TN_RENDER_LIBS ?? join(runtime, "build/tn-engine-only"));
    const root = join(runtime, "third_party/dawn");
    const sdl = join(runtime, "third_party/sdl3");
    const version = readdirSync(sdl).filter((name) => name.startsWith("SDL3-"));
    if (version.length !== 1) throw new Error("Expected the pinned Linux SDL dependency");
    const dawn = readdirSync(root).filter((name) => /^Dawn-.*-ubuntu-.*-Release$/.test(name));
    if (dawn.length !== 1) throw new Error("Expected the pinned Linux Dawn dependency");
    const object = join(out, "render.o");
    const glue = join(out, hud ? "librender-ui.a" : "librender.a");
    const flags = [
      "-std=c++20",
      "-DNDEBUG",
      "-DMYSTRAL_WEBGPU_DAWN",
      "-O3",
      "-I",
      join(runtime, "src"),
      "-I",
      join(runtime, "include"),
      "-isystem",
      join(root, dawn[0], "include"),
      "-isystem",
      join(sdl, version[0], "include"),
      "-c",
    ];
    const input = join(out, "input.o");
    execFileSync("clang++", [...flags, join(runtime, "src/platform/input.cpp"), "-o", input]);
    const objects = [object, input];
    const extra = [];
    if (audio) {
      for (const source of ["src/audio/audio_context.cpp", "spikes/scriptc/audio.cpp", "src/audio/vorbis_impl.c"]) {
        const obj = join(out, source.split("/").at(-1) + ".o");
        if (source.endsWith(".cpp")) execFileSync("clang++", [...flags, join(runtime, source), "-o", obj]);
        else execFileSync("clang", ["-O3", "-I", join(runtime, "third_party/stb"), "-c", join(runtime, source), "-o", obj]);
        objects.push(obj);
      }
    }
    const system = [];
    if (hud === "web") {
      // PRD-1003: the game's web UI in WebKit (the V8 player's overlay), not lowered to native CSS.
      flags.push("-DTN_SCRIPTW_HUD", "-DTN_SCRIPTW_WEB_UI", "-DTN_ENABLE_UI_OVERLAY=1");
      const overlay = join(out, "overlay.o");
      execFileSync("clang++", [...flags, join(runtime, "src/platform/ui_overlay.cpp"), "-o", overlay]);
      objects.push(overlay);
      const webUi = join(runtime, "native/ui-overlay/target/release/libthreenative_ui_overlay.a");
      if (!existsSync(webUi))
        throw new Error(`TN_SCRIPTW_WEB_UI: missing ${webUi}; build it with: node packages/runtime-native/scripts/build-native-ui-overlay.mjs`);
      extra.push(webUi);
      system.push(...execFileSync("pkg-config", ["--libs-only-l", "webkit2gtk-4.1"], { encoding: "utf8" }).trim().split(/\s+/u).map((lib) => lib.slice(2)));
    } else if (hud) {
      flags.push("-DTN_SCRIPTW_HUD", "-DTN_ENABLE_CSS_UI=1");
      const overlay = join(out, "overlay.o");
      execFileSync("clang++", [...flags, join(runtime, "src/platform/ui_overlay.cpp"), "-o", overlay]);
      objects.push(overlay);
      const cssUi = process.env.SCRIPTW_CSS_UI ?? join(runtime, "native/css-ui/target/release/libthreenative_css_ui.a");
      if (!existsSync(cssUi))
        throw new Error(`TN_SCRIPTW_CSS_UI: missing ${cssUi}; build it with: node packages/runtime-native/scripts/build-native-css-ui.mjs`);
      extra.push(cssUi);
    }
    execFileSync("clang++", [...flags, join(runtime, "src/engine/player/scriptw_render.cpp"), "-o", object]);
    execFileSync("ar", ["rcs", glue, ...objects]);
    libraries.push(
      glue,
      ...extra,
      ...[
        "engine_renderer",
        "host_services",
        "engine_graph",
        "engine_probes",
        "engine_assets",
        "engine_gltf",
        "engine_meshopt",
        "engine_basisu",
      ].map((name) => join(libs, `libtn_${name}.a`)),
      join(libs, "libwebp-build/libwebp.a"),
      join(libs, "libwebp-build/libsharpyuv.a"),
      join(libs, "sdl3-build/libSDL3.a"),
      join(root, dawn[0], "lib64/libwebgpu_dawn.a"),
    );
    systemLibraries.push("dl", "pthread", "stdc++", "m", ...system);
  }
  return {
    functions: [
      ...sound,
      { name:"playerLiveKeys",symbol:"playerLiveKeys",params:["bool","mutable-bytes"],returns:"i32" },
      { name:"playerGpuStorageRead", symbol:"playerGpuStorageRead", params:["f64"], returns:"pointer" },
      { name:"playerGpuStoragePoll", symbol:"playerGpuStoragePoll", params:["pointer","mutable-bytes"], returns:"i32" },
      { name:"playerGpuStorageDrop", symbol:"playerGpuStorageDrop", params:["pointer"], returns:"void" },
      { name:"playerGpuStorageRelease", symbol:"playerGpuStorageRelease", params:["f64"], returns:"void" },
      { name:"playerComputeBatch", symbol:"playerComputeBatch", params:["bytes"], returns:"u32" },
      { name: "playerCompute", symbol: "playerCompute", params: ["f64"], returns: "u32" },
      {name:"playerDecodeModel",symbol:"playerDecodeModel",params:["bytes","bytes"],returns:"f64"},
      ...(hud === "web" ? [
        {name:"playerWebUi",symbol:"playerWebUi",params:["bytes"],returns:"u32"},
        {name:"playerWebUiTake",symbol:"playerWebUiTake",params:["mutable-bytes"],returns:"i32"},
      ] : []),
      {name:"playerModelClip",symbol:"playerModelClip",params:["u32"],returns:"f64"},
      {name:"playerOutput",symbol:"playerOutput",params:["f64","f64","f64"],returns:"u32"},
      {name:"playerSetPostGraph",symbol:"playerSetPostGraph",params:["f64"],returns:"u32"},
      {name:"playerDrawTarget",symbol:"playerDrawTarget",params:["f64","f64","f64"],returns:"u32"},
      {name:"playerDrawMeter",symbol:"playerDrawMeter",params:["f64","f64","f64"],returns:"u32"},
      {name:"playerDrawPost",symbol:"playerDrawPost",params:["f64","f64","f64","f64","u32"],returns:"u32"},
      {name:"playerReadTarget",symbol:"playerReadTarget",params:["f64","u32","u32","u32","u32","mutable-bytes"],returns:"u32"},
      {name:"playerAnimationTick",symbol:"playerAnimationTick",params:["f64","f64","f64","f64","f64","f64","bool","bool","bool","mutable-bytes"],returns:"u32"},
      {name:"playerAnimationTickBatch",symbol:"playerAnimationTickBatch",params:["u32","bytes","mutable-bytes"],returns:"u32"},
      {name:"playerVirtualShadow",symbol:"playerVirtualShadow",params:["f64","f64","bytes"],returns:"u32"},
      {name:"playerInstancedLodAttach",symbol:"playerInstancedLodAttach",params:["f64","bytes","bytes"],returns:"u32"},
      {name:"playerRecordWorld",symbol:"playerRecordWorld",params:["f64"],returns:"u32"},
      {name:"playerWorldCounter",symbol:"playerWorldCounter",params:["u32"],returns:"f64"},
      {name:"playerDecodeImage",symbol:"playerDecodeImage",params:["f64","bytes"],returns:"u32"},
      { name: "playerAdapter", symbol: "playerAdapter", params: [], returns: "u32" },
      { name: "playerAdapterField", symbol: "playerAdapterField", params: ["u32","mutable-bytes"], returns: "i32" },
      { name: "playerShadows", symbol: "playerShadows", params: ["u32", "u32"], returns: "u32" },
      { name: "playerCompile", symbol: "playerCompile", params: ["f64", "f64"], returns: "u32" },
      { name: "playerCompileIn", symbol: "playerCompileIn", params: ["f64", "f64", "f64"], returns: "u32" },
      { name: "playerSurfaceHeight", symbol: "playerSurfaceHeight", params: [], returns: "u32" },
      { name: "playerBeginFrame", symbol: "playerBeginFrame", params: ["u32"], returns: "u32" },
      { name: "playerPresent", symbol: "playerPresent", params: [], returns: "u32" },
      { name: "playerDrain", symbol: "playerDrain", params: [], returns: "u32" },
      { name: "playerReplayPointer", symbol: "playerReplayPointer", params: ["u32", "f64", "f64"], returns: "u32" },
      { name: "playerSurfaceSize", symbol: "playerSurfaceSize", params: [], returns: "u32" },
      { name: "playerRender", symbol: "playerRender", params: ["f64", "f64"], returns: "u32" },
      { name: "playerRenderOverlay", symbol: "playerRenderOverlay", params: ["f64", "f64"], returns: "u32" },
    ],
    libraries,
    system_libraries: systemLibraries,
  };
}
