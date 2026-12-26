#include "check.h"
#include "engine/shader/ir.h"
#include "engine/shader/package.h"
#include "engine/shader/wgsl.h"

#include <algorithm>
#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <new>
#include <string>
#include <vector>

using namespace tn::engine::shader;

static std::size_t allocations = 0;
void* operator new(std::size_t bytes) {
    ++allocations;
    if (void* memory = std::malloc(bytes)) return memory;
    throw std::bad_alloc();
}
void operator delete(void* memory) noexcept { std::free(memory); }
void operator delete(void* memory, std::size_t) noexcept { std::free(memory); }
// The library's temporary buffers (std::stable_sort) come from nothrow new and go to the delete above.
// ASan replaces nothrow new on its own, so it has to be replaced here too, or the pair mismatches.
void* operator new(std::size_t bytes, const std::nothrow_t&) noexcept {
    try { return ::operator new(bytes); } catch (...) { return nullptr; }
}

namespace {

// A material asks for the same constants and sums many times over; each ask built a string.
void knownExpressionsAllocateNothing() {
    Program p(Stage::Fragment);
    const auto sum = [&] { return p.add(p.constant(1.0f), p.constant(2.0f)); };
    const ExprId first = sum();
    const std::size_t before = allocations;
    CHECK(sum() == first);
    CHECK(allocations == before);
    // Everything that makes an expression its own stays in the key.
    CHECK(p.constant(int32_t(1)) != p.constant(true));
    CHECK(p.add(p.constant(2.0f), p.constant(1.0f)) != first);
    CHECK(p.mul(p.constant(1.0f), p.constant(2.0f)) != first);
}

void textureBias() {
    Program p(Stage::Fragment);
    const auto texture = p.texture2d("map");
    const auto uv = p.construct(Type::vec(2), {p.constant(0.5f)});
    const auto sample = p.sampleBias(texture, uv, p.constant(-0.5f));
    p.output("color", sample);
    CHECK(p.ok());
    CHECK(p.dump().find("sampleBias:map(") != std::string::npos);
    const auto module = WgslEmitter::emit(p);
    CHECK(module.ok() && module.code.find("textureSampleBias(t_map, smp_map,") != std::string::npos);
    CHECK(module.code.find("var smp_map: sampler") != std::string::npos);
    for (int bad = 0; bad < 7; ++bad) {
        Program invalid(bad == 0 ? Stage::Vertex : bad == 1 ? Stage::Compute : Stage::Fragment);
        const auto tex = bad == 2 ? invalid.textureDepth("depth") : invalid.texture2d("map");
        const auto at = invalid.construct(bad == 3 ? Type::vec(3) : Type::vec(2), {invalid.constant(0.5f)});
        const auto bias = bad == 4 ? invalid.constant(int32_t(0)) : bad == 5
            ? invalid.construct(Type::vec(2), {invalid.constant(0.5f)}) : invalid.constant(-0.5f);
        CHECK(invalid.sampleBias(bad == 6 ? tex + 1 : tex, at, bias) == kInvalid);
        CHECK(!invalid.ok() && invalid.diagnostics().size() == 1);
    }
}

// A stage allows 16 samplers: past that, textures whose samplers have the same state read one binding. Under it every
// texture keeps its own, as before.
void sharedSamplers() {
    for (const int count : {16, 20}) {
        Program p(Stage::Fragment);
        ExprId sum = p.constant(0.f);
        const auto uv = p.construct(Type::vec(2), {p.constant(0.5f)});
        for (int i = 0; i < count; ++i) {
            const auto texture = p.texture2d("map" + std::to_string(i));
            p.setSamplerState(texture, i < count - 2 ? "repeat" : "clamp");  // the last two differ
            sum = p.add(sum, p.swizzle(p.sample(texture, uv), "x"));
        }
        p.output("color", p.construct(Type::vec(4), {sum, sum, sum, sum}));
        CHECK(p.ok());
        const auto module = buildStage(p, 1);
        CHECK(module.wgsl.ok());
        int textures = 0, samplers = 0;
        for (const auto& b : module.bindings) {
            textures += b.kind == BindingKind::Texture;
            samplers += b.kind == BindingKind::Sampler;
        }
        CHECK(textures == count);
        CHECK(samplers == (count == 16 ? 16 : 2));
        if (count == 20) {
            const auto& code = module.wgsl.code;
            CHECK(code.find("textureSample(t_map5, smp_map0,") != std::string::npos);
            CHECK(code.find("textureSample(t_map19, smp_map18,") != std::string::npos);
            CHECK(code.find("var smp_map5") == std::string::npos && code.find("var smp_map19") == std::string::npos);
        }
    }
}

void order() {
    Program p(Stage::Compute);
    const uint32_t out = p.storageBuffer("out", Type::f32());
    CHECK(p.storageBuffer("out", Type::f32()) == out);
    const ExprId time = p.uniform("time", Type::f32());
    const ExprId two = p.constant(2.0f);
    CHECK(p.add(time, two) == p.add(time, two));        // pure: one node
    CHECK(p.constant(2.0f) == two);
    const size_t before = p.exprCount();
    p.mul(time, p.add(time, two));
    p.mul(time, p.add(time, two));
    CHECK(p.exprCount() == before + 1);                  // the repeat added nothing

    const VarId v = p.var(Type::f32(), p.constant(0.0f));
    p.If(p.less(time, two), [&] {
        p.assign(v, p.add(p.load(v), p.constant(1.0f)));
        p.store(out, p.constant(0), p.load(v));
    }, [&] {
        p.store(out, p.constant(0), time);
    });
    p.Loop(p.constant(4), [&](ExprId i) {
        p.assign(v, p.mul(p.load(v), two));
        p.If(p.less(i, p.constant(2)), [&] { p.store(out, i, p.load(v)); });
    });
    p.store(out, p.constant(1), p.load(v));
    CHECK(p.load(v) != p.load(v));                       // ordered reads are never merged

    const std::string want =
        "v0 = 0f\n"
        "if less(uniform:time, 2f) {\n"
        "  %0 = load v0\n"
        "  v0 = add(%0, 1f)\n"
        "  %1 = load v0\n"
        "  store out[0i] = %1\n"
        "} else {\n"
        "  store out[0i] = uniform:time\n"
        "}\n"
        "loop v1 < 4i {\n"
        "  %2 = load v1\n"
        "  %3 = load v0\n"
        "  v0 = mul(%3, 2f)\n"
        "  if less(%2, 2i) {\n"
        "    %4 = load v0\n"
        "    store out[%2] = %4\n"
        "  }\n"
        "}\n"
        "%5 = load v0\n"
        "store out[1i] = %5\n"
        "%6 = load v0\n"
        "%7 = load v0\n";
    const std::string got = p.dump();
    CHECK(got == want);
    if (got != want) std::fprintf(stderr, "--- dump ---\n%s", got.c_str());
    CHECK(p.ok());
}

// Each case must raise TN_TSL_TYPE at the line that authored it.
// f32(bool) is WGSL's conversion (true is 1.0): three's float(a.lessThan(b)) in a post output program.
void boolConversion() {
    Program p(Stage::Fragment);
    const auto lit = p.construct(Type::f32(), {p.less(p.uniform("a", Type::f32()), p.constant(0.5f))});
    p.output("color", p.construct(Type::vec(4), {lit, lit, lit, lit}));
    CHECK(p.ok());
    const auto module = WgslEmitter::emit(p);
    CHECK(module.ok() && module.code.find("f32(") != std::string::npos);
    Program matrix(Stage::Fragment);
    CHECK(matrix.construct(Type::mat(4, 4), {matrix.less(matrix.constant(0.f), matrix.constant(1.f))}) == kInvalid);
}

void types() {
    textureBias();
    sharedSamplers();
    boolConversion();
    struct Case {
        const char* name;
        Stage stage;
        void (*build)(Program&, uint32_t& line);
    };
    const Case cases[] = {
        {"vec3 + vec2", Stage::Fragment, [](Program& p, uint32_t& line) {
             const ExprId a = p.uniform("a", Type::vec(3));
             const ExprId b = p.uniform("b", Type::vec(2));
             line = __LINE__ + 1;
             p.add(a, b);
         }},
        {"swizzle past arity", Stage::Fragment, [](Program& p, uint32_t& line) {
             const ExprId v = p.uniform("v", Type::vec(2));
             line = __LINE__ + 1;
             p.swizzle(v, "xyz");
         }},
        {"mixed lane sets", Stage::Fragment, [](Program& p, uint32_t& line) {
             const ExprId v = p.uniform("v", Type::vec(4));
             line = __LINE__ + 1;
             p.swizzle(v, "xg");
         }},
        {"conflicting storage type", Stage::Compute, [](Program& p, uint32_t& line) {
             p.storageBuffer("shared", Type::f32());
             line = __LINE__ + 1;
             p.storageBuffer("shared", Type::vec(3));
         }},
        {"conflicting storage atomic access", Stage::Compute, [](Program& p, uint32_t& line) {
             p.storageBuffer("shared", Type::u32());
             line = __LINE__ + 1;
             p.storageBuffer("shared", Type::u32(), true);
         }},
        {"storage write in vertex", Stage::Vertex, [](Program& p, uint32_t& line) {
             const uint32_t b = p.storageBuffer("b", Type::f32());
             line = __LINE__ + 1;
             p.store(b, p.constant(0), p.constant(1.0f));
         }},
        {"assign mismatch", Stage::Fragment, [](Program& p, uint32_t& line) {
             const VarId v = p.var(Type::vec(3), p.uniform("c", Type::vec(3)));
             line = __LINE__ + 1;
             p.assign(v, p.constant(1.0f));
         }},
        {"non-bool condition", Stage::Fragment, [](Program& p, uint32_t& line) {
             line = __LINE__ + 1;
             p.If(p.constant(1.0f), [] {});
         }},
        {"fragment builtin in vertex", Stage::Vertex, [](Program& p, uint32_t& line) {
             line = __LINE__ + 1;
             p.builtin("frontFacing");
         }},
        {"discard outside fragment", Stage::Compute, [](Program& p, uint32_t& line) {
             line = __LINE__ + 1;
             p.discard();
         }},
        {"mat4 * vec3", Stage::Vertex, [](Program& p, uint32_t& line) {
             const ExprId m = p.uniform("m", Type::mat(4, 4));
             const ExprId v = p.uniform("v", Type::vec(3));
             line = __LINE__ + 1;
             p.mul(m, v);
         }},
        {"construct short", Stage::Fragment, [](Program& p, uint32_t& line) {
             const ExprId x = p.constant(1.0f);
             line = __LINE__ + 1;
             p.construct(Type::vec(4), {x, x});
         }},
        {"sampleLevel integer level", Stage::Fragment, [](Program& p, uint32_t& line) {
             const auto texture = p.texture2d("env");
             const auto uv = p.construct(Type::vec(2), {p.constant(0.5f)});
             line = __LINE__ + 1;
             p.sampleLevel(texture, uv, p.constant(int32_t(0)));
         }},
        {"dot of scalars", Stage::Fragment, [](Program& p, uint32_t& line) {
             const ExprId x = p.constant(1.0f);
             line = __LINE__ + 1;
             p.call("dot", {x, x});
         }},
    };
    for (const Case& c : cases) {
        Program p(c.stage);
        uint32_t line = 0;
        c.build(p, line);
        const bool one = p.diagnostics().size() == 1;
        const bool typed = one && p.diagnostics()[0].code == "TN_TSL_TYPE";
        const bool located = one && p.diagnostics()[0].line == line &&
                             std::string(p.diagnostics()[0].file).find("shader_ir_test.cpp") != std::string::npos;
        if (!typed || !located) std::fprintf(stderr, "case '%s' wrong diagnostic\n", c.name);
        CHECK(typed);
        CHECK(located);
    }

    // An invalid node poisons what is built on it without a cascade of diagnostics.
    Program p(Stage::Fragment);
    const ExprId bad = p.add(p.uniform("a", Type::vec(3)), p.uniform("b", Type::vec(2)));
    p.mul(p.add(bad, bad), p.constant(2.0f));
    CHECK(p.diagnostics().size() == 1);

    // Valid shapes stay valid: broadcasting, mat * vec, splats, mix with a scalar t.
    Program ok(Stage::Vertex);
    const ExprId m = ok.uniform("m", Type::mat(4, 4));
    const ExprId v4 = ok.construct(Type::vec(4), {ok.attribute("position", Type::vec(3)), ok.constant(1.0f)});
    ok.mul(m, v4);
    ok.mul(ok.uniform("v", Type::vec(3)), ok.constant(2.0f));
    ok.construct(Type::vec(3), {ok.constant(1.0f)});
    ok.call("mix", {ok.uniform("a", Type::vec(3)), ok.uniform("b", Type::vec(3)), ok.constant(0.5f)});
    ok.swizzle(v4, "zyx");
    CHECK(ok.ok());
}

void unsupported() {
    Program p(Stage::Fragment);
    p.call("mx_noise_float", {p.constant(1.0f)});
    p.builtin("sampleMask");
    CHECK(p.diagnostics().size() == 2);
    CHECK(p.diagnostics()[0].code == "TN_TSL_UNSUPPORTED" && p.diagnostics()[0].node == "mx_noise_float");
    CHECK(p.diagnostics()[1].code == "TN_TSL_UNSUPPORTED" && p.diagnostics()[1].node == "sampleMask");
}


void storageTextures() {
    for (const std::string format : {"rgba16float", "rgba32float", "rgba8unorm"}) {
        Program p(Stage::Compute);
        const auto target = p.storageTexture2d("output", format);
        CHECK(p.storageTexture2d("output", format) == target);
        const auto coordinate = p.construct(Type::vec(2, Type::Scalar::U32), {p.construct(Type::u32(), {p.constant(int32_t(3))})});
        const auto value = p.construct(Type::vec(4), {p.constant(0.5f)});
        p.textureStore(target, coordinate, value);
        CHECK(p.ok());
        CHECK(p.dump().find("textureStore output[") != std::string::npos);
        const auto module = WgslEmitter::emit(p);
        CHECK(module.ok());
        CHECK(module.code.find("texture_storage_2d<" + format + ", write>") != std::string::npos);
        CHECK(module.code.find("textureStore(st_output,") != std::string::npos);
    }
    for (int bad = 0; bad < 5; ++bad) {
        Program p(bad == 0 ? Stage::Fragment : Stage::Compute);
        const auto target = p.storageTexture2d("output", "rgba16float");
        const auto coordinate = p.construct(Type::vec(2, bad == 2 ? Type::Scalar::F32 : Type::Scalar::I32), {bad == 2 ? p.constant(0.0f) : p.constant(int32_t(0))});
        const auto value = p.construct(bad == 3 ? Type::vec(3) : Type::vec(4), {p.constant(1.0f)});
        p.textureStore(bad == 1 ? target + 1 : target, bad == 4 ? kInvalid : coordinate, value);
        CHECK(!p.ok() && p.diagnostics().size() == 1);
        if (!p.diagnostics().empty()) CHECK(p.diagnostics()[0].node == "textureStore");
        CHECK(p.dump().find("textureStore output[") == std::string::npos);
    }
    Program p(Stage::Compute);
    CHECK(p.storageTexture2d("bad", "r32float") == kInvalid);
    CHECK(!p.ok() && p.diagnostics()[0].node == "storageTexture2d");
}

// The aux pass rebuilds a lit program and points `color` at the normal (Renderer::auxFragment): what only the replaced
// colour read must leave the WGSL, while a discard, a live loop's break and the stage's layout stay.
void pruneDead() {
    Program p(Stage::Fragment);
    const auto lit = p.texture2d("lit");
    const auto cut = p.texture2d("cut");
    const auto uv = p.varying("uv", Type::vec(2));
    const auto shade = p.var(Type::vec(4), p.sample(lit, uv));
    p.output("color", p.load(shade));
    p.If(p.less(p.swizzle(p.sample(cut, uv), "w"), p.constant(0.5f)), [&] { p.discard(); });
    const auto sum = p.var(Type::f32(), p.constant(0.f));
    p.Loop(p.constant(int32_t(4)), [&](ExprId i) {
        p.If(p.equal(i, p.constant(int32_t(2))), [&] { p.breakLoop(); });
        p.assign(sum, p.add(p.load(sum), p.constant(1.f)));
    });
    const auto unused = p.var(Type::f32(), p.constant(3.f));
    p.Loop(p.constant(int32_t(8)), [&](ExprId) {
        p.assign(unused, p.add(p.load(unused), p.swizzle(p.sample(lit, uv), "x")));
    });
    p.output("color", p.construct(Type::vec(4), {p.load(sum), p.constant(0.f), p.constant(0.f), p.constant(1.f)}));
    CHECK(p.ok());
    const auto before = buildStage(p, 1);
    CHECK(before.wgsl.ok() && before.wgsl.code.find("textureSample(t_lit") != std::string::npos);
    p.pruneDeadStatements();
    const auto after = buildStage(p, 1);
    CHECK(after.wgsl.ok());
    CHECK(after.wgsl.code.find("textureSample(t_lit") == std::string::npos);
    CHECK(after.wgsl.code.find("textureSample(t_cut") != std::string::npos);
    CHECK(after.wgsl.code.find("discard") != std::string::npos);
    CHECK(after.wgsl.code.find("break") != std::string::npos);
    CHECK(after.wgsl.code.find("var t_lit") != std::string::npos);
    CHECK(after.bindings.size() == before.bindings.size() && after.uniformBlockSize == before.uniformBlockSize);
    if (!after.wgsl.ok() || after.wgsl.code.find("textureSample(t_lit") != std::string::npos) std::fputs(after.wgsl.code.c_str(), stderr);
}

// PRD-913: memory shared by a workgroup, and a barrier between the steps of a solve.
void workgroupMemory() {
    Program p(Stage::Compute);
    p.setWorkgroup(64);
    const auto out = p.storageBuffer("out", Type::f32());
    const auto partial = p.workgroupArray("partial", Type::f32(), 64);
    CHECK(p.workgroupArray("partial", Type::f32(), 64) == partial);  // the same declaration is one array
    const auto index = p.builtin("localInvocationIndex");
    p.store(partial, index, p.construct(Type::f32(), {index}));
    p.barrier(BarrierScope::Workgroup);
    p.store(out, index, p.loadStorage(partial, p.constant(int32_t(0))));
    p.barrier(BarrierScope::Storage);
    CHECK(p.ok());
    CHECK(p.dump().find("workgroupBarrier") != std::string::npos && p.dump().find("storageBarrier") != std::string::npos);
    const auto module = buildStage(p, 1);
    CHECK(module.wgsl.ok());
    const auto& code = module.wgsl.code;
    CHECK(code.find("var<workgroup> s_partial: array<f32, 64>;") != std::string::npos);
    CHECK(code.find("  workgroupBarrier();") != std::string::npos && code.find("  storageBarrier();") != std::string::npos);
    CHECK(code.find("s_partial[") != std::string::npos);
    // Workgroup memory is no binding: only `out` reaches the layout, and the array is declared before the entry point.
    CHECK(module.bindings.size() == 1 && module.bindings[0].name == "s_out");
    CHECK(code.find("var<workgroup>") < code.find("@compute"));
    // Pruning keeps a barrier, which orders memory and so is live without a reader.
    p.pruneDeadStatements();
    CHECK(buildStage(p, 1).wgsl.code.find("workgroupBarrier();") != std::string::npos);
    if (!module.wgsl.ok()) std::fputs(code.c_str(), stderr);

    // Fail closed: a barrier and workgroup memory belong to a compute stage; a size is whole and positive; one name keeps one shape.
    Program fragment(Stage::Fragment);
    fragment.barrier(BarrierScope::Workgroup);
    CHECK(!fragment.ok());
    Program vertex(Stage::Vertex);
    (void)vertex.workgroupArray("w", Type::f32(), 4);
    CHECK(!vertex.ok());
    Program empty(Stage::Compute);
    (void)empty.workgroupArray("w", Type::f32(), 0);
    CHECK(!empty.ok());
    Program clash(Stage::Compute);
    (void)clash.workgroupArray("w", Type::f32(), 4);
    (void)clash.workgroupArray("w", Type::f32(), 8);
    CHECK(!clash.ok());
    Program shadow(Stage::Compute);
    (void)shadow.storageBuffer("w", Type::f32());
    (void)shadow.workgroupArray("w", Type::f32(), 4);
    CHECK(!shadow.ok());
}

// WebKit's WGSL parser (Safari) refuses a module once its recursion passes 128: each statement level, each
// operand, each argument list and each `[` adds one (Source/WebGPU/WGSL/Parser.cpp, CHECK_RECURSION). This
// counts the same way from the text: `name(` costs two (argument list and operand), `(` and `[` one.
int webkitDepth(const std::string& code) {
    int braces = 0, deepest = 0;
    std::vector<int> open;
    int nested = 0;
    char previous = ' ';
    for (const char c : code) {
        if (c == '{') ++braces;
        else if (c == '}') --braces;
        else if (c == '(' || c == '[') {
            const int cost = c == '(' && (std::isalnum(static_cast<unsigned char>(previous)) || previous == '_' || previous == '>') ? 2 : 1;
            open.push_back(cost);
            nested += cost;
            deepest = std::max(deepest, braces + 1 + nested);
        } else if ((c == ')' || c == ']') && !open.empty()) {
            nested -= open.back();
            open.pop_back();
        }
        if (c != ' ' && c != '\n') previous = c;
    }
    return deepest;
}

// three's uniformArray read at a node index becomes one select per element (tsl-uniforms.ts). Midway's
// 64-entry glitter table, read twice in one mix, emitted 139 levels and Safari refused the ocean shader:
// "1491:515: maximum parser recursive depth reached". Deep single-use values go into `let`s instead.
void deepNesting() {
    const auto chain = [](Program& p, ExprId index, int count) {
        ExprId picked = p.uniform("s" + std::to_string(count - 1), Type::f32());
        for (int k = count - 2; k >= 0; --k)
            picked = p.select(p.equal(index, p.constant(int32_t(k))), p.uniform("s" + std::to_string(k), Type::f32()), picked);
        return picked;
    };
    Program p(Stage::Fragment);
    const ExprId lower = p.uniform("lower", Type::i32()), upper = p.uniform("upper", Type::i32());
    const ExprId value = p.call("mix", {chain(p, lower, 64), chain(p, upper, 64), p.uniform("t", Type::f32())});
    p.output("color", p.construct(Type::vec(4), {value, value, value, p.constant(1.0f)}));
    CHECK(p.ok());
    const WgslModule module = WgslEmitter::emit(p);
    CHECK(module.ok());
    const int depth = webkitDepth(module.code);
    CHECK(depth <= 64);  // half of WebKit's 128, room for the statements around it
    if (depth > 64) std::fprintf(stderr, "WebKit parse depth %d:\n%s", depth, module.code.c_str());
    for (int k = 0; k < 64; ++k) CHECK(module.code.find("u.f_s" + std::to_string(k) + ",") != std::string::npos ||
                                       module.code.find("u.f_s" + std::to_string(k) + ")") != std::string::npos);

    // A shallow chain is left inline: the text, and so the pipeline key, of ordinary shaders does not move.
    Program shallow(Stage::Fragment);
    const ExprId small = chain(shallow, shallow.uniform("lower", Type::i32()), 4);
    shallow.output("color", shallow.construct(Type::vec(4), {small, shallow.constant(0.0f), shallow.constant(0.0f), shallow.constant(1.0f)}));
    const WgslModule inline4 = WgslEmitter::emit(shallow);
    CHECK(inline4.ok());
    CHECK(inline4.code.find("let e") == std::string::npos);
}

}  // namespace

TN_TEST_MAIN({"known_expressions_allocate_nothing", knownExpressionsAllocateNothing}, {"storage_textures", storageTextures}, {"order", order}, {"types", types}, {"unsupported", unsupported}, {"prune_dead", pruneDead}, {"workgroup_memory", workgroupMemory}, {"deep_nesting", deepNesting})
