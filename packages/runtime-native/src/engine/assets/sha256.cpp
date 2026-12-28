#include "sha256.h"

#include <cstring>

// ponytail: x86 only. ARM64 has the same instructions; add them when a start profile there shows this hash.
#if defined(__x86_64__) || defined(_M_X64)
#define TN_SHA256_X86 1
#include <immintrin.h>
#ifdef _MSC_VER
#include <intrin.h>
#else
#include <cpuid.h>
#endif
#if defined(__GNUC__) || defined(__clang__)
#define TN_SHA256_TARGET __attribute__((target("sha,sse4.1")))
#else
#define TN_SHA256_TARGET
#endif
#endif

namespace tn::engine::assets {

namespace {

alignas(16) constexpr uint32_t kRound[64] = {
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
};

constexpr uint32_t rotr(uint32_t x, int n) { return (x >> n) | (x << (32 - n)); }

void block(uint32_t state[8], const uint8_t* chunk) {
    uint32_t w[64];
    for (int i = 0; i < 16; ++i) {
        w[i] = (uint32_t{chunk[i * 4]} << 24) | (uint32_t{chunk[i * 4 + 1]} << 16) | (uint32_t{chunk[i * 4 + 2]} << 8) |
               uint32_t{chunk[i * 4 + 3]};
    }
    for (int i = 16; i < 64; ++i) {
        const uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
        const uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    uint32_t a = state[0], b = state[1], c = state[2], d = state[3], e = state[4], f = state[5], g = state[6],
             h = state[7];
    for (int i = 0; i < 64; ++i) {
        const uint32_t t1 = h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + kRound[i] + w[i];
        const uint32_t t2 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
        h = g;
        g = f;
        f = e;
        e = d + t1;
        d = c;
        c = b;
        b = a;
        a = t1 + t2;
    }
    state[0] += a;
    state[1] += b;
    state[2] += c;
    state[3] += d;
    state[4] += e;
    state[5] += f;
    state[6] += g;
    state[7] += h;
}

void portableBlocks(uint32_t state[8], const uint8_t* data, size_t count) {
    for (size_t i = 0; i < count; ++i) block(state, data + i * 64);
}

using Blocks = void (*)(uint32_t[8], const uint8_t*, size_t);

#ifdef TN_SHA256_X86
bool cpuHasSha() {
    // Leaf 1 ECX: SSSE3 (9) and SSE4.1 (19). Leaf 7 EBX: SHA (29).
#ifdef _MSC_VER
    int leaf[4];
    __cpuid(leaf, 0);
    if (leaf[0] < 7) return false;
    __cpuid(leaf, 1);
    const unsigned ecx = static_cast<unsigned>(leaf[2]);
    __cpuidex(leaf, 7, 0);
    const unsigned ebx = static_cast<unsigned>(leaf[1]);
#else
    unsigned a = 0, b = 0, ecx = 0, d = 0, ebx = 0, c = 0;
    if (!__get_cpuid(1, &a, &b, &ecx, &d) || !__get_cpuid_count(7, 0, &a, &ebx, &c, &d)) return false;
#endif
    return (ecx >> 9 & 1) && (ecx >> 19 & 1) && (ebx >> 29 & 1);
}

TN_SHA256_TARGET void shaBlocks(uint32_t state[8], const uint8_t* data, size_t count) {
    const __m128i bigEndian = _mm_set_epi64x(0x0c0d0e0f08090a0bLL, 0x0405060700010203LL);
    // The instructions hold the state as ABEF and CDGH.
    const __m128i dcba = _mm_loadu_si128(reinterpret_cast<const __m128i*>(state));
    const __m128i hgfe = _mm_loadu_si128(reinterpret_cast<const __m128i*>(state + 4));
    const __m128i cdab = _mm_shuffle_epi32(dcba, 0xB1), efgh = _mm_shuffle_epi32(hgfe, 0x1B);
    __m128i abef = _mm_alignr_epi8(cdab, efgh, 8), cdgh = _mm_blend_epi16(efgh, cdab, 0xF0);
    for (; count > 0; --count, data += 64) {
        const __m128i abefStart = abef, cdghStart = cdgh;
        __m128i w[4];
        for (int i = 0; i < 4; ++i)
            w[i] = _mm_shuffle_epi8(_mm_loadu_si128(reinterpret_cast<const __m128i*>(data + i * 16)), bigEndian);
        for (int i = 0; i < 16; ++i) {
            __m128i words = w[i & 3];
            if (i >= 4) {
                const __m128i w1 = w[(i + 1) & 3], w2 = w[(i + 2) & 3], w3 = w[(i + 3) & 3];
                words = _mm_add_epi32(_mm_sha256msg1_epu32(words, w1), _mm_alignr_epi8(w3, w2, 4));
                w[i & 3] = words = _mm_sha256msg2_epu32(words, w3);
            }
            const __m128i k = _mm_add_epi32(words, _mm_load_si128(reinterpret_cast<const __m128i*>(kRound + i * 4)));
            cdgh = _mm_sha256rnds2_epu32(cdgh, abef, k);
            abef = _mm_sha256rnds2_epu32(abef, cdgh, _mm_shuffle_epi32(k, 0x0E));
        }
        abef = _mm_add_epi32(abef, abefStart);
        cdgh = _mm_add_epi32(cdgh, cdghStart);
    }
    const __m128i feba = _mm_shuffle_epi32(abef, 0x1B), dchg = _mm_shuffle_epi32(cdgh, 0xB1);
    _mm_storeu_si128(reinterpret_cast<__m128i*>(state), _mm_blend_epi16(feba, dchg, 0xF0));
    _mm_storeu_si128(reinterpret_cast<__m128i*>(state + 4), _mm_alignr_epi8(dchg, feba, 8));
}
#endif

Blocks fastest() {
#ifdef TN_SHA256_X86
    if (cpuHasSha()) return shaBlocks;
#endif
    return portableBlocks;
}

Sha256Digest digest(const uint8_t* data, size_t size, Blocks blocks) {
    uint32_t state[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
    const size_t full = size / 64;
    blocks(state, data, full);
    // The tail, the 0x80 marker and the 64-bit bit length, in one or two final blocks.
    uint8_t tail[128] = {};
    const size_t rest = size - full * 64;
    if (rest) std::memcpy(tail, data + full * 64, rest);
    tail[rest] = 0x80;
    const size_t tailBlocks = rest + 9 <= 64 ? 1 : 2;
    const uint64_t bits = uint64_t{size} * 8;
    for (int i = 0; i < 8; ++i) tail[tailBlocks * 64 - 1 - i] = static_cast<uint8_t>(bits >> (i * 8));
    blocks(state, tail, tailBlocks);
    Sha256Digest out;
    for (int i = 0; i < 8; ++i) {
        out[i * 4] = static_cast<uint8_t>(state[i] >> 24);
        out[i * 4 + 1] = static_cast<uint8_t>(state[i] >> 16);
        out[i * 4 + 2] = static_cast<uint8_t>(state[i] >> 8);
        out[i * 4 + 3] = static_cast<uint8_t>(state[i]);
    }
    return out;
}

}  // namespace

Sha256Digest sha256(const uint8_t* data, size_t size) {
    static const Blocks blocks = fastest();
    return digest(data, size, blocks);
}

Sha256Digest sha256Portable(const uint8_t* data, size_t size) { return digest(data, size, portableBlocks); }

bool sha256Accelerated() { return fastest() != portableBlocks; }

}  // namespace tn::engine::assets
