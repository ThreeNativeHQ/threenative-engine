import { readFileSync } from "node:fs";
import Bindings from "three/src/renderers/common/Bindings.js";
import { describe, expect, it } from "vitest";

/**
 * Every object of a render context shares one bind group, which three counts per object. An object
 * disposed before its first draw never took its count, and stock three released one all the same.
 * Two such disposals destroyed the group under the objects that still drew with it, and a static
 * render bundle then wrote to a buffer that no longer existed and lost its frame.
 */
describe("an object disposed before its first draw", () => {
  it("keeps the shared bind group of the objects that are drawn", () => {
    const destroyed: object[] = [];
    const shared = { name: "render", bindings: [{ isUniformBuffer: true, release: () => {} }] };
    const manager = new Bindings(
      {
        createBindings: () => {},
        createUniformBuffer: () => {},
        deleteBindGroupData: () => {},
        destroyUniformBuffer: (binding: object) => destroyed.push(binding),
      },
      {},
      {},
      {},
      {},
      { createUniformBuffer: () => {}, destroyUniformBuffer: () => {} },
      // The typings leave the disposal half of the manager out.
    ) as Bindings & { deleteForRender(renderObject: object): void };
    const renderObject = () => ({ getBindings: () => [shared] });
    const drawn = renderObject();
    manager.getForRender(drawn);

    manager.deleteForRender(renderObject());
    expect(destroyed, "an object that was never drawn holds no count").toEqual([]);

    manager.deleteForRender(drawn);
    expect(destroyed, "the last drawn object releases the buffer").toEqual(shared.bindings);
  });

  it("carries the same guard in the build that games load", () => {
    const build = readFileSync(new URL(import.meta.resolve("three/webgpu")), "utf8");
    expect(build).toMatch(
      /deleteForRender\( renderObject \) \{\s+\/\/.*\s+if \( this\.get\( renderObject \)\.initialized === true \) this\._destroyBindings/,
    );
  });
});
