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

// V8 computes Math.sin, atan2 and pow with its own ieee754 routines; Scriptw calls the platform
// libm, which may differ in the last bit. Fractions agree to about 1e-15 relative, so compare
// them to 1e-9 relative. Integers (counts, ids, ticks) stay exact.
const libmNoise = 1e-9;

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
  } else if (
    typeof a === "number" &&
    typeof b === "number" &&
    Number.isFinite(a) &&
    Number.isFinite(b) &&
    !(Number.isInteger(a) && Number.isInteger(b))
  ) {
    if (Math.abs(a - b) > libmNoise * Math.max(1, Math.abs(a), Math.abs(b))) record(path, a, b);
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
function eventCounts(events) {
  requireSample(Array.isArray(events), "events");
  const counts = {};
  for (const event of events) {
    requireSample(named(event?.entity) && named(event.name), "events");
    const key = JSON.stringify([event.entity, event.name]);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

function compareDynamics(a, b, record, uncompared) {
  if (a.physicsSteps != null || b.physicsSteps != null) {
    const steps = [a.physicsSteps, b.physicsSteps];
    requireSample(steps.every((n) => Number.isSafeInteger(n) && n >= 0), "physicsSteps");
    if (a.physicsSteps !== b.physicsSteps) record("physicsSteps", ...steps);
    uncompared.delete("physics");
    uncompared.add("physics body internals");
  }
  if (a.events != null || b.events != null) {
    const left = eventCounts(a.events);
    const right = eventCounts(b.events);
    if (!isDeepStrictEqual(left, right)) record("events", left, right);
    uncompared.delete("events");
    uncompared.add("event order and payload");
  }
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

function compareRotation(path, a, b, compare) {
  const left = quaternion(a, path);
  const right = quaternion(b, path);
  // q and -q encode the same orientation.
  const sign = left.dot(right) < 0 ? -1 : 1;
  compare(
    path,
    left.toArray(),
    right.toArray().map((v) => sign * v),
    4,
  );
}

// Native world matrices are single precision; V8 three composes them in doubles.
// Projected boxes agree to about 4e-5 px. A thousandth of a pixel stays far below any visible change.
const boundsPixels = 1e-3;
function compareBounds(path, a, b, record) {
  for (const box of [a, b]) {
    if (box === undefined) continue;
    requireSample(
      box &&
        [box.x, box.y, box.width, box.height].every(Number.isFinite) &&
        box.width >= 0 &&
        box.height >= 0,
      path,
    );
  }
  if (a && b) {
    for (const key of ["x", "y", "width", "height"])
      if (Math.abs(a[key] - b[key]) > boundsPixels) record(`${path}.${key}`, a[key], b[key]);
  } else compareState(a, b, path, record);
}

// The host may redraw a stationary pose while the device bridge samples it.
// Its rolling display history can therefore evict an older pose sooner than
// the other arm. Keep every fixed tick and compare the shared moving suffix.
function motionSeries(motion) {
  const { presented, samples, ticks, tickSamples, playerCv, cameraCv, ...rest } = motion ?? {};
  requireSample(Array.isArray(presented) && presented.length === samples &&
    Array.isArray(ticks) && ticks.length === tickSamples && samples >= tickSamples &&
    [playerCv,cameraCv].every(v=>v===null || (Number.isFinite(v) && v>=0)), "smooth-motion.presented");
  const poses=[];
  let last = Number.NEGATIVE_INFINITY;
  for(const row of presented){
    const [time,x,y]=vector(row,3,"smooth-motion.presented");
    requireSample(time > last,"smooth-motion.presented.time");
    last=time;
    if (!isDeepStrictEqual(poses.at(-1),[x,y])) poses.push([x,y]);
  }
  return {fixed:{...rest,ticks,tickSamples}, poses, display:{presented,samples,playerCv,cameraCv}};
}

function compareComponents(a, b, record, uncompared) {
  if (a === undefined) {
    uncompared.add("entities.components");
    return;
  }
  for (const components of [a, b]) {
    requireSample(
      components && typeof components === "object" && !Array.isArray(components),
      "components",
    );
    for (const [id, fields] of Object.entries(components)) {
      requireSample(
        named(id) && fields && typeof fields === "object" && !Array.isArray(fields),
        `components.${id}`,
      );
    }
  }
  // componentObservations omits registrations with no observable fields.
  const native = Object.fromEntries(
    Object.entries(b).filter(([, fields]) => Object.keys(fields).length),
  );
  const motion = "smooth-motion";
  if (a[motion] || native[motion]) {
    const left=motionSeries(a[motion]);
    const right=motionSeries(native[motion]);
    const length=Math.min(left.poses.length,right.poses.length);
    compareState(left.poses.slice(-length),right.poses.slice(-length),"components.smooth-motion.poses",record);
    if (!isDeepStrictEqual(left.display,right.display))
      record("components.smooth-motion.display",left.display,right.display);
    native[motion]=right.fixed;
    return compareState({...a,[motion]:left.fixed}, native, "components", record);
  }
  compareState(a, native, "components", record);
}

function comparePoses(a, b, compare, record, uncompared) {
  const ids = new Set();
  requireSample(Array.isArray(a.entities) && b.poses, "entities");
  for (const entity of a.entities) {
    const { id, transform } = entity;
    const path = `poses.${id}`;
    const pose =
      id === "camera.main" ? b.camera.pose : Object.hasOwn(b.poses, id) ? b.poses[id] : undefined;
    requireSample(named(id) && !ids.has(id) && pose, path);
    ids.add(id);
    compare(`${path}.position`, transform?.position, pose.position);
    compareRotation(`${path}.rotation`, transform.rotation, pose.rotation, compare);
    compare(`${path}.scale`, transform.scale, pose.scale);
    requireSample(
      typeof entity.visible === "boolean" && typeof pose.visible === "boolean",
      `${path}.visible`,
    );
    compareState(entity.visible, pose.visible, `${path}.visible`, record);
    compareBounds(`${path}.bounds`, entity.bounds, pose.bounds, record);
  }
  for (const id of Object.keys(b.poses)) if (!ids.has(id)) uncompared.add(`poses.${id}`);
  compareComponents(a.components, b.entities, record, uncompared);
  compareMetadata(a, b, ids.has("camera.main"), compare, record, uncompared);
}

function compareMetadata(a, b, cameraObserved, compare, record, uncompared) {
  if (a.scene.camera.rotation !== undefined)
    compareRotation("camera.rotation", a.scene.camera.rotation, b.camera.rotation, compare);
  else if (!cameraObserved) uncompared.add("camera.roll");
  if (a.scene.name === undefined) uncompared.add("scene.name");
  else {
    requireSample(named(a.scene.name) && named(b.scene), "scene.name");
    compareState(a.scene.name, b.scene, "scene.name", record);
  }
}

// A timing sample is a measurement of this player. Its quality decision (tier, stages,
// shadows, budget, window and whether the tier changed) must still agree exactly.
const timingFields = new Set([
  "state.fps", "components.quality.cpuMs", "components.quality.gpuMs",
  "components.quality.costMs",
]);
function checkMeter(quality) {
  if (!quality || !Object.hasOwn(quality, "window")) return;
  const { window, meter, cpuMs, gpuMs, costMs, budgetMs, overloadBudgetMs, fallback, reason } = quality;
  const positive = n => Number.isFinite(n) && n > 0;
  requireSample(
    Number.isSafeInteger(window) && window > 0 && named(reason) &&
    positive(budgetMs) && positive(overloadBudgetMs) && positive(costMs) &&
    Number.isFinite(cpuMs) && cpuMs >= 0 && (gpuMs === undefined || positive(gpuMs)) &&
    (meter === "gpu" ? positive(gpuMs) && fallback === undefined :
      (meter === "work" || meter === "presented") && named(fallback)),
    "components.quality",
  );
}

// This measures checkpoint agreement. Scenario assertions and whether a
// particular change is the intended response remain separate verdicts.
export function compareCheckpoints(v8, scriptw, { tolerance = 0 } = {}) {
  requireSample(Number.isFinite(tolerance) && tolerance >= 0, "tolerance");
  requireSample(v8.length > 0 && v8.length === scriptw.length, "checkpoint count");
  const differences = [];
  const measurements = [];
  const uncompared = new Set(["physics", "events", "HUD pixels", "render passes"]);
  let previous = 0;
  let changed = false;
  for (const [i, a] of v8.entries()) {
    const b = scriptw[i];
    const { frame } = a;
    requireSample(Number.isSafeInteger(frame) && frame > previous && frame === b?.frame, "frame");
    previous = frame;
    checkMeter(a.components?.quality);
    checkMeter(b.entities?.quality);
    if (Object.hasOwn(a.state ?? {}, "fps") || Object.hasOwn(b.state ?? {}, "fps"))
      for (const reading of [a.state?.fps, b.state?.fps])
        requireSample(Number.isFinite(reading) && (reading > 0 || (i === 0 && reading === 0)), "state.fps");
    // Sailing divides screen displacement by real presentation intervals. Apply the
    // live render-motion scenario's one-pixel ceiling independently to both clocks.
    const hull = [a.components?.player, b.entities?.player];
    if (hull.some(player => player && Object.hasOwn(player, "maxRenderJitterPixels")))
      for (const player of hull) {
        const pixels = player?.maxRenderJitterPixels;
        requireSample(Number.isFinite(pixels) && pixels >= 0 && pixels <= 1, "components.player.maxRenderJitterPixels");
      }
    // Sailing counts the async ocean readbacks that landed before a draw: GPU latency moves a
    // landing across a frame, so V8 alone reads 20 or 21 at frame 120. More than one apart fails.
    const landings = (path, left, right) => path === "components.player.renderedReadbacks" &&
      [left, right].every(n => Number.isSafeInteger(n) && n >= 0) && Math.abs(left - right) <= 1;
    // gpuAgeFrames > maxGpuAgeFrames is a wall-clock test: one clock may fall back to its work
    // meter (fallback, meter and overload budget move together) while the tier decision agrees.
    const fresh = q => q?.meter === "gpu" && q.fallback === undefined && q.overloadBudgetMs === q.budgetMs;
    const old = q => q?.fallback === "gpu-stale" && (q.meter === "work" || q.meter === "presented") &&
      q.overloadBudgetMs > q.budgetMs;
    const [qa, qb] = [a.components?.quality, b.entities?.quality];
    const staleClock = qa?.budgetMs === qb?.budgetMs && (fresh(qa) && old(qb) || old(qa) && fresh(qb));
    const metered = path => staleClock &&
      ["meter", "fallback", "overloadBudgetMs"].some(k => path === `components.quality.${k}`);
    const record = (path, left, right) => {
      const measured = landings(path, left, right) || metered(path) || path === "components.player.maxRenderJitterPixels" || path==="components.smooth-motion.display" || timingFields.has(path) && (path === "state.fps" ||
        (a.components?.quality?.window !== undefined && b.entities?.quality?.window !== undefined));
      (measured ? measurements : differences).push({ frame, path, v8: left, scriptw: right });
    };
    compareState(state(a), state(b), "state", record);
    compareDynamics(a, b, record, uncompared);
    requireSample(
      [a.scene?.objects, b.nodes].every((n) => Number.isSafeInteger(n) && n > 0),
      "nodes",
    );
    if (a.scene.objects !== b.nodes) record("nodes", a.scene.objects, b.nodes);
    const compare = (path, left, right, n = 3, epsilon = tolerance) => {
      vector(left, n, path);
      vector(right, n, path);
      const noise = (v, w) => libmNoise * Math.max(1, Math.abs(v), Math.abs(w));
      if (left.some((v, j) => Math.abs(v - right[j]) > Math.max(epsilon, noise(v, right[j]))))
        record(path, left, right);
    };
    compareRoom(a.scene, b, record, compare, uncompared);
    compare("camera.position", a.scene.camera?.position, b.camera?.position);
    // The regular scene observation contains only world look direction.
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
    comparePoses(a, b, compare, record, uncompared);
    if (
      i &&
      (!isDeepStrictEqual({ ...a.state, fps: 0 }, { ...v8[0].state, fps: 0 }) ||
        !isDeepStrictEqual(
          a.entities.map((e) => e.transform),
          v8[0].entities.map((e) => e.transform),
        ))
    )
      changed = true;
  }
  return { pass: differences.length === 0, differences, measurements, uncompared: [...uncompared], changed };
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
      // The segment names the renderer whose timer owns the pass, not the pass: a Scriptw sibling
      // that draws the sun's shadow for the contact pass books it as "other" (2), V8's main renderer as 0.
      passes.add(JSON.stringify([name,width,height]));
    }
  }
  if(!passes.size)throw new Error("TN_REPLAY_PASSES");
  return [...passes].sort();
}
