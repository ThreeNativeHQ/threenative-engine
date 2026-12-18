import {
  AmbientLight,
  type BufferGeometry,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  type Scene,
} from "three";

// The look of the rig demo: one colour per body part (skin, cloth, mouth, eye, lip), a neutral
// floor and a key/fill pair. Change anything here; the rig and its measurements do not read it.
const PART_COLORS = ["#c99a7f", "#3d5a80", "#4a1414", "#151515", "#a5524f"];

/** The character material: vertex colours from the geometry's `part` slots. */
export function characterMaterial(geometry: BufferGeometry): MeshStandardMaterial {
  const part = geometry.getAttribute("part");
  const colors = new Float32Array(part.count * 3);
  const color = new Color();
  for (let i = 0; i < part.count; i++) {
    color.set(PART_COLORS[part.getX(i)] ?? PART_COLORS[0] ?? "#ffffff");
    colors.set([color.r, color.g, color.b], i * 3);
  }
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  return new MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0 });
}

/** Floor and lights. */
export function stage(scene: Scene): void {
  scene.background = new Color("#20242b");
  const floor = new Mesh(
    new PlaneGeometry(6, 6),
    new MeshStandardMaterial({ color: "#5b6068", roughness: 0.9 }),
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  scene.add(new HemisphereLight("#dfe8ff", "#3a3228", 1.1));
  scene.add(new AmbientLight("#ffffff", 0.25));
  const key = new DirectionalLight("#fff4e6", 2.6);
  key.position.set(1.6, 2.8, 2.4);
  scene.add(key);
  const rim = new DirectionalLight("#9fb8ff", 1.2);
  rim.position.set(-2, 2, -2);
  scene.add(rim);
}
