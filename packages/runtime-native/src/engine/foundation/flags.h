#pragma once

#include <cstdlib>
#include <optional>
#include <string>

// PRD-840 (H4): every TN_* environment flag the engine reads, in one list, each declared read once or live. No engine
// file outside this one calls getenv (scripts/__tests__/ablation-flags-never-ship.spec.ts enumerates the list).
namespace tn::engine::flags {

/** Once: the first read holds for the process. Live: each call reads the environment again (per frame, per
 *  construction or per thread start, as its caller says). */
enum class Read { Once, Live };

struct Flag {
    const char* name;
    Read read;
};

// Foundation and scene.
inline constexpr Flag JobWorkers{"TN_JOB_WORKERS", Read::Live};
inline constexpr Flag AnimationPoseObservation{"TN_ANIMATION_POSE_OBSERVATION", Read::Live};  // per thread start
inline constexpr Flag MaterialDiagnostics{"TN_MATERIAL_DIAGNOSTICS", Read::Once};

// Renderer.
inline constexpr Flag GpuPasses{"TN_GPU_PASSES", Read::Live};  // per FrameGpuTimer: the web host sets it first
inline constexpr Flag ShadowInstanceGroups{"TN_SHADOW_INSTANCE_GROUPS", Read::Live};  // per frame: paired arms
inline constexpr Flag ShadowInstanceCull{"TN_SHADOW_INSTANCE_CULL", Read::Live};      // per frame: paired arms
inline constexpr Flag InstanceCull{"TN_INSTANCE_CULL", Read::Live};                   // per frame: main-pass frustum cull
inline constexpr Flag Prepass{"TN_PREPASS", Read::Live};  // per frame: PRD-888's masked depth prepass, `1` one pass, `split` its own pass
inline constexpr Flag ProgramProbes{"TN_PROGRAM_PROBES", Read::Once};
inline constexpr Flag ShadowPageScan{"TN_SHADOW_PAGE_SCAN", Read::Once};
inline constexpr Flag ProjectionWalks{"TN_PROJECTION_WALKS", Read::Once};
inline constexpr Flag BatchDecisionCache{"TN_BATCH_DECISION_CACHE", Read::Once};
inline constexpr Flag GpuJointDrawUse{"TN_GPU_JOINT_DRAW_USE", Read::Once};
inline constexpr Flag SharedViewUniform{"TN_SHARED_VIEW_UNIFORM", Read::Live};
inline constexpr Flag PersistentGpuScene{"TN_PERSISTENT_GPU_SCENE", Read::Live};
inline constexpr Flag StaticVelocity{"TN_STATIC_VELOCITY", Read::Live};
inline constexpr Flag UnifiedAuxMrt{"TN_UNIFIED_AUX_MRT", Read::Live};
inline constexpr Flag GpuInstanceCull{"TN_GPU_INSTANCE_CULL", Read::Live};
inline constexpr Flag VsmGpuPages{"TN_VSM_GPU_PAGES", Read::Live};
// `0`: batched VSM records clip by fragment discard even where the device has `clip-distances` (PRD-775 AC-1).
inline constexpr Flag VsmClipDistances{"TN_VSM_CLIP_DISTANCES", Read::Live};

// Player (the native host).
inline constexpr Flag GameSpans{"TN_GAME_SPANS", Read::Live};
inline constexpr Flag PlayerWidth{"TN_PLAYER_WIDTH", Read::Live};
inline constexpr Flag PlayerHeight{"TN_PLAYER_HEIGHT", Read::Live};
inline constexpr Flag PlayerTitle{"TN_PLAYER_TITLE", Read::Live};
inline constexpr Flag PlayerVsync{"TN_PLAYER_VSYNC", Read::Live};
inline constexpr Flag PlayerPriority{"TN_PLAYER_PRIORITY", Read::Live};
inline constexpr Flag PlayerGpu{"TN_PLAYER_GPU", Read::Live};
inline constexpr Flag PlayerFullscreen{"TN_PLAYER_FULLSCREEN", Read::Live};
inline constexpr Flag PlayerMaximized{"TN_PLAYER_MAXIMIZED", Read::Live};
inline constexpr Flag PlayerResizable{"TN_PLAYER_RESIZABLE", Read::Live};
inline constexpr Flag ScriptwWindow{"TN_SCRIPTW_WINDOW", Read::Live};
inline constexpr Flag PlayerAssets{"TN_PLAYER_ASSETS", Read::Live};
inline constexpr Flag ScriptwCaptureFrame{"TN_SCRIPTW_CAPTURE_FRAME", Read::Live};
inline constexpr Flag ScriptwUi{"TN_SCRIPTW_UI", Read::Live};
inline constexpr Flag ScriptwCaptureDir{"TN_SCRIPTW_CAPTURE_DIR", Read::Live};
inline constexpr Flag PlayerKeys{"TN_PLAYER_KEYS", Read::Live};
inline constexpr Flag Home{"HOME", Read::Live};
inline constexpr Flag PlayerMetrics{"TN_PLAYER_METRICS", Read::Live};
inline constexpr Flag PlayerCountedStartup{"TN_PLAYER_COUNTED_STARTUP", Read::Live};
inline constexpr Flag ReplayDrainStorage{"TN_REPLAY_DRAIN_STORAGE", Read::Live};
inline constexpr Flag PlayerGpuTiming{"TN_PLAYER_GPU_TIMING", Read::Live};
inline constexpr Flag PlayerMainThreadCpu{"TN_PLAYER_MAIN_THREAD_CPU", Read::Live};
inline constexpr Flag RenderThread{"TN_RENDER_THREAD", Read::Live};
inline constexpr Flag StablePasses{"TN_STABLE_PASSES", Read::Live};
inline constexpr Flag StableRows{"TN_STABLE_ROWS", Read::Live};
inline constexpr Flag GpuThread{"TN_GPU_THREAD", Read::Live};
inline constexpr Flag RenderPrepareSplit{"TN_RENDER_PREPARE_SPLIT", Read::Live};
inline constexpr Flag BenchLaunchMs{"TN_BENCH_LAUNCH_MS", Read::Live};
inline constexpr Flag PlaytestMailboxRoot{"TN_PLAYTEST_MAILBOX_ROOT", Read::Live};
inline constexpr Flag NativeAssetPackage{"TN_NATIVE_ASSET_PACKAGE", Read::Live};
inline constexpr Flag NativeJsMath{"TN_NATIVE_JS_MATH", Read::Live};
inline constexpr Flag AssetMemo{"TN_ASSET_MEMO", Read::Live};
inline constexpr Flag Debug{"TN_DEBUG", Read::Live};
inline constexpr Flag DebugStress{"TN_DEBUG_STRESS", Read::Live};
inline constexpr Flag DebugMax{"TN_DEBUG_MAX", Read::Live};
inline constexpr Flag PlayerCrossings{"TN_PLAYER_CROSSINGS", Read::Live};
inline constexpr Flag FrameSpans{"TN_FRAME_SPANS", Read::Live};
inline constexpr Flag AssetTrace{"TN_ASSET_TRACE", Read::Live};  // PRD-991: core's opt-in TN_ASSET records
inline constexpr Flag EngineCost{"TN_ENGINE_COST", Read::Live};
inline constexpr Flag UiRenderer{"TN_UI_RENDERER", Read::Live};
inline constexpr Flag HudThread{"TN_HUD_THREAD", Read::Live};
inline constexpr Flag DebugPhaseBreakdown{"TN_DEBUG_PHASE_BREAKDOWN", Read::Once};
inline constexpr Flag JsCpuProfileStartFrame{"TN_JS_CPU_PROFILE_START_FRAME", Read::Once};
// The PS4 guest cannot read its host environment, so the pad trace is on unless the host says 0.
inline constexpr Flag Ps4PadTrace{"TN_PS4_PAD_TRACE", Read::Once};

/** A Live flag's text now, or nullptr when it is unset. */
template <const Flag& F>
const char* read() {
    static_assert(F.read == Read::Live, "a Once flag is read with flags::once");
    return std::getenv(F.name);
}

/** A Once flag's text at its first read, held for the process, or nullptr when it was unset. */
template <const Flag& F>
const char* once() {
    static_assert(F.read == Read::Once, "a Live flag is read with flags::read");
    static const std::optional<std::string> text = [] {
        const char* value = std::getenv(F.name);
        return value ? std::optional<std::string>(value) : std::nullopt;
    }();
    return text ? text->c_str() : nullptr;
}

#if defined(__linux__) && !defined(__ANDROID__)
/** Adds a folder to one of the system's search paths (no engine flag), before or after the folders it holds. */
inline void addSearchPath(const char* name, const std::string& folder, bool first) {
    const char* held = std::getenv(name);
    const std::string path = !held || !held[0] ? folder : first ? folder + ":" + held : std::string(held) + ":" + folder;
    setenv(name, path.c_str(), 1);
}
#endif

}  // namespace tn::engine::flags
