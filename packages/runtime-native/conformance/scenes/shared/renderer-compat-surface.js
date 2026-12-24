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

  // Raycaster.params: Line and Points thresholds honoured by engine raycast (PRD-961 Phase 3).
  const caster = new THREE.Raycaster(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
  const lineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0.4, -1, 0),
    new THREE.Vector3(0.4, 1, 0),
  ]);
  const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial());
  line.updateMatrixWorld(true);
  caster.params.Line.threshold = 0.5;
  const lineHit = caster.intersectObject(line, false);
  caster.params.Line.threshold = 0.2;
  const lineMiss = caster.intersectObject(line, false);
  if (lineHit.length !== 1 || lineMiss.length !== 0)
    throw new Error(`Raycaster.params.Line.threshold not honoured: hit=${lineHit.length} miss=${lineMiss.length}`);

  const pointsGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0.4, 0, 0)]);
  const points = new THREE.Points(pointsGeo, new THREE.PointsMaterial());
  points.updateMatrixWorld(true);
  caster.params.Points.threshold = 0.5;
  const pointsHit = caster.intersectObject(points, false);
  const directPointsHits = [];
  points.raycast(caster, directPointsHits);
  caster.params.Points.threshold = 0.2;
  const pointsMiss = caster.intersectObject(points, false);
  if (
    pointsHit.length !== 1 ||
    directPointsHits.length !== 1 ||
    pointsMiss.length !== 0 ||
    Math.abs(pointsHit[0].distanceToRay - 0.4) > 1e-4
  )
    throw new Error(
      `Raycaster.params.Points.threshold not honoured: hit=${pointsHit.length} direct=${directPointsHits.length} miss=${pointsMiss.length}`,
    );

  // AnimationMixer.time write: updates the global mixer clock as upstream three does.
  const animRoot = new THREE.Object3D();
  const clip = new THREE.AnimationClip("slide", 2, [
    new THREE.NumberKeyframeTrack(".position[x]", [0, 2], [0, 10]),
  ]);
  const mixer = new THREE.AnimationMixer(animRoot);
  const action = mixer.clipAction(clip).play().fadeIn(2);
  mixer.time = 1;
  mixer.update(0);
  if (mixer.time !== 1 || action.time !== 0 || Math.abs(action.getEffectiveWeight() - 0.5) > 1e-5)
    throw new Error(
      `AnimationMixer.time write mismatch: time=${mixer.time} action=${action.time} weight=${action.getEffectiveWeight()}`,
    );

  // ShapeGeometry, ExtrudeGeometry, TubeGeometry parameters and TubeGeometry Frenet frames.
  const shape = new THREE.Shape([
    new THREE.Vector2(0, 0),
    new THREE.Vector2(1, 0),
    new THREE.Vector2(0, 1),
  ]);
  const shapeGeo = new THREE.ShapeGeometry(shape, 6);
  if (shapeGeo.parameters.shapes !== shape || shapeGeo.parameters.curveSegments !== 6)
    throw new Error("ShapeGeometry.parameters mismatch");
  const extrudeGeo = new THREE.ExtrudeGeometry([shape], { depth: 2, bevelEnabled: false });
  if (
    !Array.isArray(extrudeGeo.parameters.shapes) ||
    extrudeGeo.parameters.shapes[0] !== shape ||
    extrudeGeo.parameters.options.depth !== 2 ||
    extrudeGeo.parameters.options.bevelEnabled !== false
  )
    throw new Error("ExtrudeGeometry.parameters mismatch");
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(1, 1, 0),
    new THREE.Vector3(2, 0, 0),
  ]);
  const tubeGeo = new THREE.TubeGeometry(curve, 8, 0.5, 4, false);
  if (
    tubeGeo.parameters.path !== curve ||
    tubeGeo.parameters.tubularSegments !== 8 ||
    tubeGeo.parameters.radius !== 0.5 ||
    tubeGeo.parameters.radialSegments !== 4 ||
    tubeGeo.parameters.closed !== false ||
    tubeGeo.tangents.length !== 9 ||
    tubeGeo.normals.length !== 9 ||
    tubeGeo.binormals.length !== 9
  )
    throw new Error("TubeGeometry parameters or frames mismatch");

  return {
    owned,
    warnings: coded.length,
    tangents: tangent.count,
    tubeFrames: tubeGeo.tangents.length,
  };
}

export function startScene(canvas, dimensions) {
  return startBehaviorScene(canvas, dimensions, "renderer-compat-surface", async () => verify());
}
