import * as THREE from "three/webgpu";
import { startBehaviorScene } from "./scene-support.js";

// PRD-961: a write to a renderer field the owned engine ignores warns once, naming the field, and keeps the
// value. Upstream three renders the field, so there the same writes warn nothing.
function verify() {
  const owned = "__walk" in THREE.Object3D.prototype;
  const lines = [];
  const warn = console.warn;
  console.warn = (...args) => lines.push(args.join(" "));
  try {
    const material = new THREE.MeshBasicMaterial();
    const texture = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    material.wireframe = false; // upstream's own default: a feature probe writes it, nothing to report
    material.wireframe = true;
    material.wireframe = true;
    texture.premultiplyAlpha = true;
    if (material.wireframe !== true || texture.premultiplyAlpha !== true)
      throw new Error("a written renderer field must read back");
  } finally {
    console.warn = warn;
  }
  const coded = lines.filter((line) => line.includes("TN_NATIVE_FIELD_UNSUPPORTED"));
  const named = (field) => coded.filter((line) => line.includes(`.${field} `)).length;
  if (owned && (coded.length !== 2 || named("wireframe") !== 1 || named("premultiplyAlpha") !== 1))
    throw new Error(`owned engine: expected one warning each for wireframe and premultiplyAlpha, got ${JSON.stringify(lines)}`);
  if (!owned && coded.length !== 0) throw new Error(`upstream three must not warn: ${JSON.stringify(lines)}`);
  // computeTangents: one tangent a vertex, w the handedness, on every geometry class (the engine had none).
  const box = new THREE.BoxGeometry(1, 1, 1, 2, 2, 2);
  box.computeTangents();
  const tangent = box.getAttribute("tangent");
  if (tangent === undefined || tangent.count !== box.getAttribute("position").count)
    throw new Error("computeTangents must add one tangent per vertex");
  for (let i = 0; i < tangent.count; i++)
    if (!Number.isFinite(tangent.getX(i)) || Math.abs(tangent.getW(i)) !== 1)
      throw new Error(`computeTangents wrote a bad tangent at vertex ${i}`);
  return { owned, warnings: coded.length, tangents: tangent.count };
}

export function startScene(canvas, dimensions) {
  return startBehaviorScene(canvas, dimensions, "renderer-compat-surface", async () => verify());
}
