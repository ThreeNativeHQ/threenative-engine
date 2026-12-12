import { isDeepStrictEqual } from "node:util";
import { Quaternion, Vector3 } from "three";

function requireSample(condition, path) {
  if (!condition) throw new Error(`TN_REPLAY_OBSERVATION ${path}`);
}

function vector(value, n, path) {
  requireSample(Array.isArray(value) && value.length === n && value.every(Number.isFinite), path);
  return value;
}

function quaternion(rotation, path) {
  const q = new Quaternion().fromArray(vector(rotation, 4, path));
  requireSample(Math.abs(q.lengthSq() - 1) < 1e-5, path);
  return q;
}

function compareState(a, b, path, record) {
  if (
    a &&
    b &&
    typeof a === "object" &&
    typeof b === "object" &&
    Array.isArray(a) === Array.isArray(b)
  ) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      compareState(
        Object.hasOwn(a, key) ? a[key] : undefined,
        Object.hasOwn(b, key) ? b[key] : undefined,
        `${path}.${key}`,
        record,
      );
    }
  } else if (!isDeepStrictEqual(a, b)) record(path, a, b);
}

function state(row) {
  const value = row.state;
  requireSample(value && typeof value === "object" && !Array.isArray(value), "state");
  JSON.stringify(value, (key, item) => {
    requireSample(
      item !== undefined && (typeof item !== "number" || Number.isFinite(item)),
      `state.${key}`,
    );
    return item;
  });
  return value;
}

function named(s) {
  return typeof s === "string" && s.length > 0;
}
function validateProjection(camera) {
  requireSample(named(camera?.type), "camera.type");
  for (const key of ["near", "far", "fov"]) {
    const required =
      camera.type === "PerspectiveCamera" ||
      (camera.type === "OrthographicCamera" && key !== "fov");
    if (required || camera[key] !== undefined)
      requireSample(Number.isFinite(camera[key]), `camera.${key}`);
  }
}
function validateRoom({ camera, background, lights, materials, truncated, fog, worldExtent }) {
  validateProjection(camera);
  requireSample(named(background), "scene.background");
  requireSample(typeof truncated === "boolean", "scene.truncated");
  requireSample(Array.isArray(lights) && lights.length <= 64, "scene.lights");
  for (const light of lights) {
    requireSample(
      named(light?.type) &&
        named(light.color) &&
        typeof light.visible === "boolean" &&
        Number.isFinite(light.intensity),
      "scene.lights",
    );
  }
  requireSample(
    materials &&
      typeof materials === "object" &&
      !Array.isArray(materials) &&
      Object.entries(materials).every(([k, v]) => k && Number.isSafeInteger(v) && v > 0),
    "scene.materials",
  );
  if (fog !== undefined)
    requireSample(
      named(fog?.color) &&
        ((fog.type === "exponential" && Number.isFinite(fog.density)) ||
          (fog.type === "linear" && Number.isFinite(fog.near) && Number.isFinite(fog.far))),
      "scene.fog",
    );
  if (worldExtent !== undefined) {
    const min = vector(worldExtent?.min, 3, "scene.worldExtent.min");
    const max = vector(worldExtent?.max, 3, "scene.worldExtent.max");
    requireSample(
      min.every((v, i) => v <= max[i]),
      "scene.worldExtent",
    );
  }
}

function compareRoom(a, b, record, compare, uncompared) {
  validateRoom(a);
  validateRoom(b);
  if (a.truncated || b.truncated) uncompared.add("scene.truncated");
  for (const key of ["type", "near", "far", "fov"])
    compareState(a.camera[key], b.camera[key], `camera.${key}`, record);
  for (const key of ["background", "lights", "materials", "truncated", "fog"])
    compareState(a[key], b[key], `scene.${key}`, record);
  if (a.worldExtent && b.worldExtent) {
    for (const edge of ["min", "max"])
      compare(`scene.worldExtent.${edge}`, a.worldExtent[edge], b.worldExtent[edge]);
  } else if (a.worldExtent !== b.worldExtent)
    record("scene.worldExtent", a.worldExtent, b.worldExtent);
}

function comparePoses(a, b, compare, uncompared) {
  const ids = new Set();
  requireSample(Array.isArray(a.entities) && b.poses, "entities");
  for (const entity of a.entities) {
    const { id, transform } = entity;
    const path = `poses.${id}`;
    requireSample(id && !ids.has(id) && Object.hasOwn(b.poses, id), path);
    ids.add(id);
    const pose = b.poses[id];
    compare(`${path}.position`, transform?.position, pose?.position);
    const left = quaternion(transform.rotation, `${path}.rotation`);
    const right = quaternion(pose.rotation, `${path}.rotation`);
    // q and -q encode the same orientation.
    const sign = left.dot(right) < 0 ? -1 : 1;
    compare(
      `${path}.rotation`,
      left.toArray(),
      right.toArray().map((v) => sign * v),
      4,
    );
  }
  for (const id of Object.keys(b.poses)) if (!ids.has(id)) uncompared.add(`poses.${id}`);
}

// This measures checkpoint agreement. Scenario assertions and whether a
// particular change is the intended response remain separate verdicts.
export function compareCheckpoints(v8, scriptw, { tolerance = 0 } = {}) {
  requireSample(Number.isFinite(tolerance) && tolerance >= 0, "tolerance");
  requireSample(v8.length > 0 && v8.length === scriptw.length, "checkpoint count");
  const differences = [];
  const uncompared = new Set([
    "scene.name",
    "camera.roll",
    "entities.components",
    "entities.scale",
    "entities.bounds",
    "entities.visible",
    "physics",
    "events",
    "HUD pixels",
    "render passes",
  ]);
  let previous = 0;
  let changed = false;
  for (const [i, a] of v8.entries()) {
    const b = scriptw[i];
    const { frame } = a;
    requireSample(Number.isSafeInteger(frame) && frame > previous && frame === b?.frame, "frame");
    previous = frame;
    const record = (path, left, right) =>
      differences.push({ frame, path, v8: left, scriptw: right });
    compareState(state(a), state(b), "state", record);
    requireSample(
      [a.scene?.objects, b.nodes].every((n) => Number.isSafeInteger(n) && n > 0),
      "nodes",
    );
    if (a.scene.objects !== b.nodes) record("nodes", a.scene.objects, b.nodes);
    const compare = (path, left, right, n = 3, epsilon = tolerance) => {
      vector(left, n, path);
      vector(right, n, path);
      if (left.some((v, j) => Math.abs(v - right[j]) > epsilon)) record(path, left, right);
    };
    compareRoom(a.scene, b, record, compare, uncompared);
    compare("camera.position", a.scene.camera?.position, b.camera?.position);
    // The V8 observer exposes the camera's world look direction only.
    const forward = new Vector3(0, 0, -1)
      .applyQuaternion(quaternion(b.camera.rotation, "camera.rotation"))
      .normalize();
    compare(
      "camera.forward",
      a.scene.camera?.forward,
      forward.toArray(),
      3,
      Math.max(tolerance, 16 * Number.EPSILON),
    );
    comparePoses(a, b, compare, uncompared);
    if (
      i &&
      (!isDeepStrictEqual(a.state, v8[0].state) ||
        !isDeepStrictEqual(
          a.entities.map((e) => e.transform),
          v8[0].entities.map((e) => e.transform),
        ))
    )
      changed = true;
  }
  return { pass: differences.length === 0, differences, uncompared: [...uncompared], changed };
}

// Read actual timestamp-resolved submissions. Readback is asynchronous, so
// compare the set of active passes, independent of sample count and duration.
export function activePasses(lines){
  const passes=new Set();
  const prefix="TN_GPU_PASSES:";
  for(const line of lines){
    if(!line.startsWith(prefix))continue;
    const row=JSON.parse(line.slice(prefix.length));
    if(!Number.isFinite(row.ms)||row.ms<=0||!Array.isArray(row.passes)||!row.passes.length)
      throw new Error("TN_REPLAY_PASSES");
    for(const {name,width,height,segment} of row.passes){
      if(typeof name!=="string"||!name.trim()||![width,height,segment].every(n=>Number.isSafeInteger(n)&&n>=0))
        throw new Error("TN_REPLAY_PASSES");
      passes.add(JSON.stringify([name,segment,width,height]));
    }
  }
  if(!passes.size)throw new Error("TN_REPLAY_PASSES");
  return [...passes].sort();
}
