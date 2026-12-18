/**
 * The portrait studio's look (PRD-1019): finishes, the cyclorama backdrop, the template portrait
 * rig and the floor contact shadow. Game source: change any value here and the package mechanisms
 * (framing, exports) stay the same. The rig and the floor are the scaffolded template files.
 */
import { sourceAngleShadowFilter } from "@threenative/core";
import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  type Scene,
  Vector3,
} from "three";
import { color, dot, fract, screenCoordinate, vec2 } from "three/tsl";
import { MeshStandardNodeMaterial } from "three/webgpu";
import { createStudioFloor } from "../../../../packages/create-threenative/templates/starter/src/render/character/studio-floor.js";
import { createStudioLighting } from "../../../../packages/create-threenative/templates/starter/src/render/character/studio-lighting.js";
import { createGroomMaterial } from "../../../../packages/create-threenative/templates/starter/src/render/effects/hair.js";

export const STUDIO_FINISHES = {
  skin: new MeshStandardMaterial({ color: 0xc9a38c, roughness: 0.62 }),
  shoe: new MeshStandardMaterial({ color: 0x2b2624, roughness: 0.42 }),
  backdrop: backdropFinish(0x8a8580),
};

/**
 * The cyclorama's matte paint with an interleaved-gradient dither of about one output level, so
 * its slow light falloff does not step into 8-bit bands.
 */
function backdropFinish(paint: number) {
  const material = new MeshStandardNodeMaterial({ roughness: 0.96, side: DoubleSide });
  const noise = fract(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715))).mul(52.982919));
  material.colorNode = color(paint).mul(noise.sub(0.5).mul(0.024).add(1));
  return material;
}

/** The groom's warm brown finish (the starter kit's Marschner hair material), lit from the key side. */
export function hairFinish(surface: Parameters<typeof createGroomMaterial>[0]) {
  return createGroomMaterial(surface, {
    color: 0x6e4428,
    rootColor: 0x4e2f1a,
    lightColor: 0xfff0dc,
    lightDirection: new Vector3(-0.5, 0.6, 0.6),
    roughness: 0.35,
    rootLength: 0.02,
    rootFeather: 0.25,
    ambient: 0.55,
  });
}

/** Mood of the template rig; the rig aims at the chest. */
export const STUDIO_MOOD = "nocturne" as const;
export const STUDIO_TARGET = new Vector3(0, 1.05, 0);

/** Floor, a quarter-round cove and a back wall in one sheet, so no seam reads behind the sitter. */
function cyclorama(width = 12, cove = 1.6, back = -3.2): BufferGeometry {
  const profile: [number, number][] = [];
  for (let i = 0; i <= 12; i++) profile.push([0, 6 - ((6 - (back + cove)) * i) / 12]);
  for (let i = 1; i <= 48; i++) {
    const angle = (i / 48) * (Math.PI / 2);
    profile.push([cove - cove * Math.cos(angle), back + cove - cove * Math.sin(angle)]);
  }
  for (let i = 1; i <= 12; i++) profile.push([cove + ((7 - cove) * i) / 12, back]);
  const positions: number[] = [];
  const index: number[] = [];
  const columns = 24;
  for (const [y, z] of profile)
    for (let c = 0; c <= columns; c++) positions.push(-width / 2 + (width * c) / columns, y, z);
  for (let r = 0; r < profile.length - 1; r++)
    for (let c = 0; c < columns; c++) {
      const a = r * (columns + 1) + c;
      const b = a + columns + 1;
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Adds the backdrop, the template portrait rig and the contact-shadow floor decal. */
export function studioStage(scene: Pick<Scene, "add" | "remove">, add: (object: Object3D) => void) {
  const backdrop = new Mesh(cyclorama(), STUDIO_FINISHES.backdrop);
  backdrop.receiveShadow = true;
  add(backdrop);
  const lighting = createStudioLighting(
    scene,
    { sourceAngleShadowFilter },
    { mood: STUDIO_MOOD, target: STUDIO_TARGET },
  );
  const floor = createStudioFloor(768, 0.75);
  add(floor.floor);
  return { backdrop, lighting, floor };
}
