import { normalView, vec3 } from "three/tsl";
import { MeshBasicNodeMaterial } from "three/webgpu";

/** The terrain look belongs to this example; the world package receives it as an input. */
export function terrainMaterial(): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial();
  const packed = normalView.mul(0.5).add(0.5);
  // Packed normals represent sRGB colors. Shade in linear working space.
  const linear = (channel: typeof packed.x) =>
    channel
      .lessThanEqual(0.04045)
      .select(channel.div(12.92), channel.add(0.055).div(1.055).pow(2.4));
  material.colorNode = vec3(linear(packed.x), linear(packed.y), linear(packed.z));
  return material;
}
