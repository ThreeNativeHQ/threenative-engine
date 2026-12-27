// PRD-961: compare the engine's actual tangent attribute with pinned three, vertex for vertex.
import assert from "node:assert/strict";
import * as upstream from "three/webgpu";
import { bindWebEngine } from "../src/browser-entry.js";

export async function checkTangents(create: Parameters<typeof bindWebEngine>[0]): Promise<void> {
  const web = (await bindWebEngine(create, [
    "BufferGeometry",
    "BufferAttribute",
    "BoxGeometry",
    "PlaneGeometry",
    "SphereGeometry",
  ])) as unknown as typeof upstream;
  for (const make of [
    (ns: typeof upstream) => new ns.BoxGeometry(1, 2, 3, 2, 2, 2),
    (ns: typeof upstream) => new ns.PlaneGeometry(2, 1, 3, 3),
    (ns: typeof upstream) => new ns.SphereGeometry(1, 12, 8),
  ]) {
    const reference = make(upstream);
    const ours = make(web);
    reference.computeTangents();
    assert.equal(ours.computeTangents(), undefined);
    const referenceTangent = reference.getAttribute("tangent");
    const engineTangent = ours.getAttribute("tangent");
    assert.ok(referenceTangent && engineTangent);
    const expected = referenceTangent.array;
    const actual = engineTangent.array;
    assert.ok(expected.length > 0);
    assert.equal(actual.length, expected.length);
    for (let i = 0; i < expected.length; i++)
      assert.ok(
        Math.abs(Number(actual[i]) - Number(expected[i])) < 0.000005,
        `${ours.type} tangent[${i}]`,
      );
  }

  const geometry = new web.BoxGeometry().toNonIndexed();
  const position = geometry.getAttribute("position");
  assert.ok(position);
  const held = position.array;
  geometry.setDrawRange(0, 3);
  held[0] = 73;
  const messages: string[] = [];
  const error = console.error;
  try {
    console.error = (...args) => messages.push(args.join(" "));
    assert.equal(geometry.computeTangents(), undefined);
  } finally {
    console.error = error;
  }
  assert.ok(messages.some((message) => message.includes("computeTangents() failed")));
  assert.equal(geometry.getAttribute("tangent"), undefined);
  assert.equal(held[0], 73, "missing index must leave retained input edits alone");
}
