#pragma once

#include <array>
#include <cstdint>
#include <functional>
#include <source_location>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

namespace tn::engine::shader {

/** WGSL-compatible value types: a scalar, a vector (rows 2–4, cols 1) or a matrix (cols × rows). */
struct Type {
    enum class Scalar : uint8_t { Void, Bool, I32, U32, F32 };
    Scalar scalar = Scalar::Void;
    uint8_t rows = 1;
    uint8_t cols = 1;

    static Type f32() { return {Scalar::F32, 1, 1}; }
    static Type i32() { return {Scalar::I32, 1, 1}; }
    static Type u32() { return {Scalar::U32, 1, 1}; }
    static Type boolean() { return {Scalar::Bool, 1, 1}; }
    static Type vec(uint8_t n, Scalar s = Scalar::F32) { return {s, n, 1}; }
    static Type mat(uint8_t cols, uint8_t rows) { return {Scalar::F32, rows, cols}; }

    bool isScalar() const { return rows == 1 && cols == 1 && scalar != Scalar::Void; }
    bool isVector() const { return rows > 1 && cols == 1; }
    bool isMatrix() const { return cols > 1; }
    bool numeric() const { return scalar == Scalar::I32 || scalar == Scalar::U32 || scalar == Scalar::F32; }
    bool operator==(const Type&) const = default;
    std::string name() const;
};

enum class Stage : uint8_t { Vertex, Fragment, Compute };
/** What a compute barrier orders: the workgroup's shared memory (`workgroupBarrier()`) or its storage writes (`storageBarrier()`). */
enum class BarrierScope : uint8_t { Workgroup, Storage };

using ExprId = uint32_t;
using VarId = uint32_t;
inline constexpr ExprId kInvalid = 0;  // poisons dependents without repeating the diagnostic

enum class Op : uint8_t {
    Constant, Uniform, Attribute, Builtin, Varying,
    Add, Sub, Mul, Div, Neg, Less, Equal, Select,
    Swizzle, Construct, Call,
    // Ordered reads: pinned as statements where created, so they observe prior writes.
    LoadVar, LoadStorage, Sample, SampleLevel, SampleBias, AtomicAdd, TextureSize, TextureLoad,
    // Integer bit operations: r185's `>>` and `^` on one integer type.
    ShiftRight, BitXor,
};

struct Expr {
    Op op;
    Type type;
    std::array<ExprId, 4> args{};
    uint8_t argc = 0;
    uint64_t immediate = 0;  // constant bits, swizzle lanes, or an interned name
};

/** WGSL's read-modify-write atomics, by the index an AtomicAdd Expr keeps in its immediate's high word. */
inline constexpr std::array<const char*, 7> kAtomicFunctions{"atomicAdd", "atomicSub", "atomicMax", "atomicMin",
                                                             "atomicAnd", "atomicOr", "atomicXor"};
constexpr uint32_t atomicBuffer(uint64_t immediate) { return uint32_t(immediate); }
constexpr const char* atomicFunction(uint64_t immediate) { return kAtomicFunctions[immediate >> 32]; }

/** A gather-compare Sample's immediate: the texture index, then the signed whole-texel x and y offsets. */
constexpr uint64_t gatherImmediate(uint32_t texture, int8_t x, int8_t y) {
    return texture | uint64_t(uint8_t(x)) << 32 | uint64_t(uint8_t(y)) << 40;
}
constexpr uint32_t gatherTexture(uint64_t immediate) { return uint32_t(immediate); }
constexpr int gatherOffsetX(uint64_t immediate) { return int8_t(uint8_t(immediate >> 32)); }
constexpr int gatherOffsetY(uint64_t immediate) { return int8_t(uint8_t(immediate >> 40)); }

struct Diagnostic {
    std::string code;     // TN_TSL_TYPE | TN_TSL_UNSUPPORTED
    std::string node;     // the operation that failed
    std::string reason;
    std::string file;
    uint32_t line = 0;
};

using Where = std::source_location;

struct StageModule;
StageModule buildStage(const class Program& program, uint32_t group, bool sharedView);

/**
 * One shader stage's IR (PRD-510). Pure expressions are hash-consed, so the same operation on the
 * same operands is one node. Effects — assignments, storage writes, discards, ordered reads — live
 * in blocks that keep program order, nested by If and Loop: a graph is not a DAG of arithmetic.
 * Every type error names the authoring call site.
 */
class Program {
public:
    explicit Program(Stage stage);

    ExprId constant(float value, Where where = Where::current());
    ExprId constant(int32_t value, Where where = Where::current());
    ExprId constant(bool value, Where where = Where::current());
    ExprId uniform(std::string_view name, Type type, Where where = Where::current());
    ExprId attribute(std::string_view name, Type type, Where where = Where::current());
    /** A fragment input written by the vertex stage's output of the same name. */
    ExprId varying(std::string_view name, Type type, Where where = Where::current());
    /** Stage builtins: position, instanceIndex, vertexIndex, frontFacing, globalInvocationId. */
    ExprId builtin(std::string_view name, Where where = Where::current());

    ExprId add(ExprId a, ExprId b, Where where = Where::current());
    ExprId sub(ExprId a, ExprId b, Where where = Where::current());
    ExprId mul(ExprId a, ExprId b, Where where = Where::current());
    ExprId div(ExprId a, ExprId b, Where where = Where::current());
    ExprId neg(ExprId a, Where where = Where::current());
    ExprId less(ExprId a, ExprId b, Where where = Where::current());
    ExprId equal(ExprId a, ExprId b, Where where = Where::current());
    ExprId shiftRight(ExprId a, ExprId b, Where where = Where::current());
    ExprId bitXor(ExprId a, ExprId b, Where where = Where::current());
    ExprId select(ExprId condition, ExprId whenTrue, ExprId whenFalse, Where where = Where::current());
    ExprId swizzle(ExprId value, std::string_view lanes, Where where = Where::current());
    ExprId construct(Type type, const std::vector<ExprId>& parts, Where where = Where::current());
    /** A catalogued builtin function (dot, normalize, mix, …); anything else is TN_TSL_UNSUPPORTED. */
    ExprId call(std::string_view function, const std::vector<ExprId>& args, Where where = Where::current());

    ExprId authoredCall(std::string_view name, std::string_view source, Type result,
                        const std::vector<Type>& inputs, const std::vector<ExprId>& args, Where where = Where::current());

    VarId var(Type type, ExprId initial, Where where = Where::current());
    ExprId load(VarId var, Where where = Where::current());
    void assign(VarId var, ExprId value, Where where = Where::current());

    /** `atomic`: an `array<atomic<i32|u32>>`; loads and stores on it become atomicLoad/atomicStore. */
    uint32_t storageBuffer(std::string_view name, Type element, bool atomic = false, Where where = Where::current());
    ExprId loadStorage(uint32_t buffer, ExprId index, Where where = Where::current());
    /** `atomicAdd(&buffer[index], value)` on an atomic buffer: the element's value before the add. `function` picks
     *  another read-modify-write builtin from kAtomicFunctions (atomicMax, ...); the Expr keeps it above the buffer. */
    ExprId atomicAdd(uint32_t buffer, ExprId index, ExprId value, Where where = Where::current(), uint8_t function = 0);
    void store(uint32_t buffer, ExprId index, ExprId value, Where where = Where::current());
    /**
     * Memory the threads of one workgroup share (WGSL `var<workgroup> s_name: array<element, count>`), in a compute stage.
     * It is no binding: it reads and writes through loadStorage and store like a buffer, and a thread sees another
     * thread's write only after a barrier. The same name, element and count answer the same array.
     */
    uint32_t workgroupArray(std::string_view name, Type element, uint32_t count, Where where = Where::current());
    /** `workgroupBarrier()` or `storageBarrier()`: every thread of the workgroup reaches it before any goes on. Compute only. */
    void barrier(BarrierScope scope, Where where = Where::current());
    /** A sampled 2D float texture and its sampler, bound together. */
    /** A write-only storage texture binding; `volume` declares it 3D (three's Storage3DTexture). */
    uint32_t storageTexture2d(std::string_view name, std::string_view format, bool volume = false);
    void textureStore(uint32_t texture, ExprId coordinate, ExprId value, Where where = Where::current());
    uint32_t texture2d(std::string_view name);
    /** WebGPU allows 16 samplers in a shader stage. */
    static constexpr uint32_t kMaxSamplers = 16;
    /**
     * A texture's sampler state as the renderer builds its sampler (wraps, filters, anisotropy), set by the graph
     * lowering for a texture whose own sampler it binds. Empty: the sampler is not shared.
     */
    void setSamplerState(uint32_t texture, std::string state);
    /**
     * The texture whose sampler `texture` reads. Its own, unless the stage needs more than kMaxSamplers: then the first
     * texture with the same non-empty state, so equal samplers are one binding (three shares them the same way).
     */
    uint32_t samplerOwner(uint32_t texture) const;
    uint32_t texture3d(std::string_view name);
    /** A `texture_2d_array<f32>`, read at a vec3: xy is the uv, z the layer (rounded down to an i32 in WGSL). */
    uint32_t texture2dArray(std::string_view name);
    uint32_t textureCube(std::string_view name);
    /** vec4<f32>; implicit derivatives in a fragment stage, level 0 elsewhere. */
    ExprId sample(uint32_t texture, ExprId uv, Where where = Where::current());
    /**
     * vec4<f32> at an explicit mip `level` (textureSampleLevel): a PMREM cube's levels are the
     * roughness steps three's roughnessToMip picks between.
     */
    ExprId sampleLevel(uint32_t texture, ExprId uv, ExprId level, Where where = Where::current());
    /** A fragment texture sample with an authored bias relative to its implicit derivative LOD. */
    ExprId sampleBias(uint32_t texture, ExprId uv, ExprId bias, Where where = Where::current());
    ExprId textureSize(uint32_t texture, ExprId level, Where where = Where::current());
    ExprId textureLoad(uint32_t texture, ExprId coordinate, ExprId level, Where where = Where::current());
    /** A depth texture (2D, or a cube) and its comparison sampler, bound together: a shadow map. */
    uint32_t textureDepth(std::string_view name, bool cube = false);
    /** A depth cube read for its stored depths (sampleLevel with an i32 level answers f32): a blocker search. */
    uint32_t textureDepthCubeValues(std::string_view name);
    /** f32 in [0, 1]: `reference` compared against the depth texture at `uv` (vec3 for a cube), filtered. */
    ExprId sampleCompare(uint32_t texture, ExprId uv, ExprId reference, Where where = Where::current());
    /** vec4: the four texels around `uv` (2D depth texture, offset by whole texels) each compared with
     *  `reference`, as textureGatherCompare answers them (three's `.offset(o).gather().compare(z)`). */
    ExprId gatherCompare(uint32_t texture, ExprId uv, ExprId reference, int8_t offsetX, int8_t offsetY,
                         Where where = Where::current());
    void breakLoop(Where where = Where::current());
    void continueLoop(Where where = Where::current());
    void discard(Where where = Where::current());
    /** TSL's `Return()` in a compute kernel: this invocation stops. */
    void returnEarly(Where where = Where::current());
    /**
     * A stage output: "position" (vec4, vertex) and "color" (vec4, fragment) are the fixed ones;
     * any other name is a varying, located in order of first output.
     */
    void output(std::string_view name, ExprId value, Where where = Where::current());

    void If(ExprId condition, const std::function<void()>& then, const std::function<void()>& otherwise = {},
            Where where = Where::current());
    /** `for (var i: i32 = 0; i < count; i++)`; the body receives the index. */
    void Loop(ExprId count, const std::function<void(ExprId index)>& body, Where where = Where::current());

    const Expr& expr(ExprId id) const { return exprs_[id]; }
    size_t exprCount() const { return exprs_.size() - 1; }
    const std::vector<Diagnostic>& diagnostics() const { return diagnostics_; }
    bool ok() const { return diagnostics_.empty(); }
    Stage stage() const { return stage_; }
    /**
     * Marks the clip position `@invariant`: two pipelines that share this vertex module (a normal pass
     * drawn depth-Equal after the colour pass) are then guaranteed the same position. It costs the
     * compiler its freedom to fuse the position arithmetic, so a program that is drawn alone is left
     * as three's is, and only the programs of a frame that draws a second pipeline depth-Equal against the colour pass (a normal pass, TRAA's velocity pass) ask for it.
     */
    void setInvariantPosition(bool on) { invariantPosition_ = on; }
    /**
     * A compute stage's threads per workgroup (WGSL `@workgroup_size`), and the width in invocations
     * of one row of workgroups when a dispatch is too long for one dimension (0: one row). TSL's
     * instanceIndex is then `x + y * rowStride`, so a kernel never sees the split.
     */
    void setWorkgroup(uint32_t size, uint32_t rowStride = 0) { workgroupSize_ = size; computeRowStride_ = rowStride; }
    uint32_t workgroupSize() const { return workgroupSize_; }
    uint32_t computeRowStride() const { return computeRowStride_; }

    /**
     * Canonical text: one line per statement, expressions numbered by first use. `typed` suffixes
     * every expression with `:<type>` (the TSL differential compares structure and types).
     */
    std::string dump(bool typed = false) const;
    std::vector<std::pair<std::string, Type>> varyings() const;
    /** True when this stage already writes the output `name`. */
    [[nodiscard]] bool hasOutput(std::string_view name) const;
    /** Match vertex output locations to the fragment's first-use varying order. */
    void linkVaryings(const Program& fragment);
    /**
     * Drops every statement that no live output, store, discard or return depends on, and every output that a later
     * unconditional write of the same output replaces. Renderer::auxFragment rebuilds a lit program to write one
     * normal; without this its WGSL still evaluates the whole lit colour, shadow reads included. Uniforms, bindings,
     * varyings and outputs are declared from their tables, so the stage's layout does not change.
     */
    void pruneDeadStatements();

private:
    uint32_t loopDepth_ = 0;
    friend class WgslEmitter;
    friend StageModule buildStage(const Program& program, uint32_t group, bool sharedView);

    enum class StmtKind : uint8_t { Eval, Assign, Store, TextureStore, Discard, If, Loop, Output, Break, Continue, Return, Barrier };
    struct Stmt {
        StmtKind kind;
        uint32_t a = 0;  // var, buffer, condition, or count
        ExprId b = kInvalid;
        ExprId c = kInvalid;
        uint32_t body = 0;      // block index
        uint32_t otherwise = 0; // block index, 0 = none
    };
    struct Var {
        Type type;
    };
    struct Storage {
        std::string name;
        Type element;
        bool atomic = false;
        uint32_t workgroupCount = 0;  // not 0: workgroup memory of this many elements, bound to nothing
    };

    ExprId fail(std::string_view node, std::string reason, const Where& where);
    ExprId pure(Expr expr);
    ExprId ordered(Expr expr);
    ExprId arithmetic(Op op, std::string_view node, ExprId a, ExprId b, const Where& where);
    uint64_t intern(std::string_view name);
    uint32_t openBlock();
    void emit(Stmt stmt) { blocks_[current_].push_back(stmt); }
    void dumpBlock(uint32_t block, int depth, std::string& out, std::vector<int>& numbering, int& next) const;
    std::string describe(ExprId id, std::vector<int>& numbering) const;
    std::string describeUntyped(ExprId id, std::vector<int>& numbering) const;
    mutable bool typed_ = false;

    Stage stage_;
    std::vector<Expr> exprs_;
    using PureKey = std::array<uint64_t, 4>;
    struct PureHash {
        std::size_t operator()(const PureKey& key) const {
            uint64_t hash = 0;
            for (const uint64_t word : key) hash = (hash ^ word) * 0x9E3779B97F4A7C15ull, hash ^= hash >> 32;
            return std::size_t(hash);
        }
    };
    std::unordered_map<PureKey, ExprId, PureHash> pureIndex_;
    std::vector<std::string> names_;
    std::unordered_map<std::string, uint64_t> nameIndex_;
    std::vector<Var> vars_;
    std::unordered_map<std::string, std::string> authoredFunctions_;
    struct StorageTexture { std::string name, format; bool volume = false; };
    std::vector<StorageTexture> storageTextures_;
    std::vector<Storage> storage_;
    std::vector<std::string> textures_;
    // DepthCubeValues: a depth cube read for its stored values through a plain nearest sampler.
    enum class TextureKind : uint8_t { Float2d, Depth2d, DepthCube, Float3d, FloatCube, DepthCubeValues, Float2dArray };
    std::vector<TextureKind> textureKinds_; // per texture
    std::vector<std::string> samplerStates_;  // per texture, see setSamplerState
    mutable std::vector<uint32_t> samplerOwners_;  // samplerOwner's answers, valid while the key below holds
    mutable std::size_t samplerOwnersKey_ = ~std::size_t(0);
    bool textureNeedsSampler(uint32_t texture) const;
    /** A filtered float read takes this texture, at a vec3 for a volume, a cube and an array (z is its layer), else a vec2. */
    bool filteredTexture(uint32_t texture) const;
    Type coordinateType(uint32_t texture) const;
    struct OutputSlot {
        uint64_t name;
        Type type;
    };
    std::vector<OutputSlot> outputs_;
    bool invariantPosition_ = false;
    uint32_t workgroupSize_ = 64, computeRowStride_ = 0;
    std::vector<std::vector<Stmt>> blocks_;
    uint32_t current_ = 0;
    std::vector<Diagnostic> diagnostics_;
};

}  // namespace tn::engine::shader
