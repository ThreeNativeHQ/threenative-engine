# N05 — Native TypeScript compiler qualification

**Status:** PROPOSED — early spike, not on the promotion path. Children carry the boxes; this file has none.

**Owner decision 2 (2026-10-04, [PRD-497](../PRD-497-n00-architecture-decision-and-compatibility-inventory.md)):** game code ships on V8 first ([PRD-531 (N18)](../PRD-531-n18-v8-game-runtime-adapter.md)), and gate T is a later milestone. N05 still runs early, because the answer is cheap and informs the catalog and lifetime design. A failed corpus blocks gate T only. It never blocks N06–N16, N18–N20 or [CP1](../PRD-534-cp1-the-native-engine-earns-the-port.md).

N05 decides whether gate **T** (§1) is reachable before the engine rewrite widens. It must show one
Three-shaped TypeScript fixture, written against the familiar `three`, `three/webgpu` and
`three/tsl` imports, compiled ahead of time by a pinned TypeScriptCompiler and running natively on
Linux x64 and Android arm64, with a proven rooting/reclamation path for callbacks that capture
engine wrappers (§7.1, §8.4). If the agreed corpus needs a broad compiler or runtime redesign, the
stop rule in [PRD-505](PRD-505-n05a-the-language-corpus-compiles-on-linux-x64.md#decisions) applies.

| Key | PRD | Depends on |
| --- | --- | --- |
| N05a | [PRD-505 — The language corpus compiles on Linux x64](PRD-505-n05a-the-language-corpus-compiles-on-linux-x64.md) | [N03](../PRD-500-n03-api-catalog-binding-abi-and-version-protocol.md) |
| N05b | [PRD-506 — Three imports bind natively and callbacks are reclaimed](PRD-506-n05b-three-imports-bind-natively-and-callbacks-are-reclaimed.md) | N05a, [N04b](../N04-lifetime-and-numerics/PRD-502-n04b-handles-keep-identity-and-aliases.md), [N04c](../N04-lifetime-and-numerics/PRD-503-n04c-unreachable-cycles-are-reclaimed.md) |
| N05c | [PRD-507 — The same corpus runs on Android arm64](PRD-507-n05c-the-same-corpus-runs-on-android-arm64.md) | N05a |
| Spike | [PRD-974 — scriptc compiles game logic over the engine ABI](../../BLOCKED/requires-public-column-abi/PRD-974-scriptc-compiles-game-logic-over-the-engine-abi.md) | None; informs N05a and N05b. **Verdict 2026-12-11: park.** The scriptw fork runs a game with no JS engine on our engine (same world matrices as V8, cycles reclaimed), but game code is 1.7 to 2.1x slower than V8 and no kit compiles (22 of 129 files). Reopen after the public column ABI and the catalog gaps land. |
| N05d | [PRD-975 — Give scriptw public engine bindings for game code](PRD-975-scriptw-public-engine-bindings.md) | None. Uses the PRD-974 findings. **Parked 2026-12-24.** |
| N05e | [PRD-976 — Can Scriptw ship all 37 kits without JavaScript on Linux?](../../BLOCKED/requires-quiet-rtx-desktop/PRD-976-scriptw-kits-and-stress-lab.md) | N05d for compiled runs. **Parked 2026-12-24.** |

```mermaid
flowchart LR
  N03 --> N05a --> N05b
  N04b & N04c --> N05b
  N05a --> N05c
  N05b --> N17["N17 strict packaging"]
  N05c --> N17
```

Back to the [native-engine batch](../README.md).
