import { readFileSync } from "node:fs";
import type { GPUParticles3D } from "@threenative/core";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as vfx from "../../core/src/vfx/index.js";
import { vfxStory } from "../src/asset-library/vfx-story.js";

const ledger = JSON.parse(
  readFileSync(
    new URL("../../../scripts/fixtures/vfx-library-107-effects.json", import.meta.url),
    "utf8",
  ),
) as { effects: { factory?: string; status: string }[] };
const factories = vfx as unknown as Record<string, (o: object) => vfx.LibraryEffect>;
const names = ledger.effects.flatMap((row) => row.factory ?? []);

/** Some effects draw their textures on a 2D canvas. */
beforeAll(() => {
  const context: unknown = new Proxy(() => context, {
    get: (_, key) =>
      key === "data" ? new Uint8ClampedArray(4) : key === Symbol.toPrimitive ? () => 0 : context,
    set: () => true,
    apply: () => context,
  });
  vi.stubGlobal("document", {
    createElement: () => ({ width: 1, height: 1, style: {}, getContext: () => context }),
  });
});

describe("spell effect stories", () => {
  it("has a story for each integrated effect", () => expect(names).toHaveLength(104));

  it.each(names)("%s: every control works at its stock value and at its far end", (name) => {
    const factory = factories[name] as (o: object) => vfx.LibraryEffect;
    const story = vfxStory(name, factory as never, undefined as unknown as typeof GPUParticles3D);
    const controls = story.controls ?? [];
    expect(controls.map(({ key }) => key)).toEqual(expect.arrayContaining(["lifetime", "seed"]));
    const stock = Object.fromEntries(controls.map((c) => [c.key, c.default]));
    const far = Object.fromEntries(
      controls.map((c) => [
        c.key,
        c.key === "seed" ? 7 : (c.max ?? c.options?.at(-1) ?? c.default),
      ]),
    );
    for (const props of [stock, far]) {
      const group = story.create(props) as unknown as { children: vfx.LibraryEffect[] };
      const [effect] = group.children;
      effect?.update(0.1);
      expect(effect?.time).toBeCloseTo(0.1);
      effect?.dispose();
    }
  });
});
