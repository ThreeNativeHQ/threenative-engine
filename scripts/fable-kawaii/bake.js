// In-page baker: splits a frozen Fable diorama into props by the builder call tree that added
// each mesh, exports each cluster as a GLB, then re-renders the GLBs to prove nothing was lost.
import { GLTFExporter } from "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/exporters/GLTFExporter.js";
import { GLTFLoader } from "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/loaders/GLTFLoader.js";
import * as T from "https://cdnjs.cloudflare.com/ajax/libs/three.js/0.160.0/three.module.js";

const BASE_RE =
  /terrain|ground|foundation|base|floor|island|plinth|platform|water|sky|backdrop|stage|lighting|ocean|sea|pond|lake|river|world|land|plate|board|cliff|bank|shore|terrace|deck|coastal|soil|lawn|turf|meadow/i;
// Judge round 1 (PRD-950): structural pieces, body parts, scatters and effects are not library props.
const PART_RE =
  /^(beam|bar|rod|rivet|slab|plank|post|pole|guide|rail|stand|strut|brace|peg|nail|bolt|pin|stake|spoke|rung|tapered|nib|ear|head|tail|arm|leg|paw|foot|eye|wing|fin|petal|leaf|stem|under)$/i;
const SCATTER_RE =
  /pebble|stone|straw|tuft|seed|crumb|speck|mote|drift|stroke|chip|grain|fleck|dust|sprinkle|confetti|cluster|^inst$|bits?$|scatter/i;
const EFFECT_RE =
  /steam|mist|smoke|spray|splash|^fall$|glow|halo|sparkle|shine|bubble|ripple|wave|current|foam|cloud|fog/i;
const MAX_SHEET = 30;
// Geometry helper names: a cluster named only by one of these is a fragment, never a prop.
const PRIMITIVE_RE =
  /^(mesh|tube|pipe|oval|ellipsoid|sphere|ball|box|cube|block|slab|beam|bar|rod|disk|disc|ring|torus|lathe|turned|cylinder|cone|plane|quad|card|ell|arc|curve|shape|extrude|rounded|capsule|strip|ribbon|line|segment|panel|post|stick|spline|sweep|loft|part|piece|prim|tubeRing|shapedOval|softForm|surface|tile|contour|sampled|tessellate)\w*$/i;

function frameNames(stack) {
  const out = [];
  for (const line of stack.split("\n").slice(1)) {
    const m = /^\s*at (?:async )?([A-Za-z_$][\w$]*) \(/.exec(line);
    if (!m || m[1] === "new" || m[1] === "Object3D") continue;
    out.push(m[1]);
  }
  return out; // inner -> outer
}

function ownBox(o) {
  if (o.isInstancedMesh) {
    o.computeBoundingBox();
    return o.boundingBox.clone().applyMatrix4(o.matrixWorld);
  }
  if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
  return o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);
}

function visibleChain(o) {
  for (let p = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

function tris(o) {
  const g = o.geometry;
  if (!o.isMesh) return 0;
  const n = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
  return Math.round(n * (o.isInstancedMesh ? o.count : 1));
}

function kebab(name) {
  return name
    .replace(/^(make|build|create|add|spawn|draw|place)(?=[A-Z])/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase();
}

function stackOf(o) {
  for (let p = o; p; p = p.parent) {
    const s = globalThis.__tnStacks.get(p);
    if (s) return s;
  }
  return "";
}

function cluster(items, margin) {
  const parent = items.map((_, i) => i);
  const find = (start) => {
    let i = start;
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const boxes = items.map((it) => it.box.clone().expandByScalar(margin));
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++)
      if (boxes[i].intersectsBox(boxes[j])) parent[find(i)] = find(j);
  const groups = new Map();
  items.forEach((it, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(it);
  });
  return [...groups.values()];
}

async function toDataUrlOf(renderer, scene, camera) {
  renderer.render(scene, camera);
  return renderer.domElement.toDataURL("image/png");
}

function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
}

function label(ctx, text, x, y, size) {
  ctx.font = `bold ${size}px sans-serif`;
  ctx.lineWidth = Math.max(3, size / 8);
  ctx.strokeStyle = "#000";
  ctx.fillStyle = "#fff";
  ctx.strokeText(text, x, y);
  ctx.fillText(text, x, y);
}

async function pairImage(before, after) {
  const [a, b] = await Promise.all([loadImage(before), loadImage(after)]);
  const w = 640;
  const h = Math.round((a.height / a.width) * w);
  const c = Object.assign(document.createElement("canvas"), { width: w * 2 + 8, height: h });
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#888";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(a, 0, 0, w, h);
  ctx.drawImage(b, w + 8, 0, w, h);
  label(ctx, "BEFORE (original HTML)", 16, 56, 40);
  label(ctx, "AFTER (re-rendered GLBs)", w + 24, 56, 40);
  // mean absolute RGB difference on a 256 px grid, 0..1
  const s = Object.assign(document.createElement("canvas"), {
    width: 256,
    height: Math.round((256 * h) / w),
  });
  const sc = s.getContext("2d", { willReadFrequently: true });
  sc.drawImage(a, 0, 0, s.width, s.height);
  const da = sc.getImageData(0, 0, s.width, s.height).data;
  sc.clearRect(0, 0, s.width, s.height);
  sc.drawImage(b, 0, 0, s.width, s.height);
  const db = sc.getImageData(0, 0, s.width, s.height).data;
  let sum = 0;
  for (let i = 0; i < da.length; i += 4)
    sum +=
      Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]);
  return { image: c.toDataURL("image/png"), diff: sum / ((da.length / 4) * 3 * 255) };
}

function b64(buf) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const boxOf = (items) => items.reduce((b, it) => b.union(it.box), new T.Box3());

function collectLeaves(scene) {
  const leaves = [];
  const skipped = { sprites: 0, shadowOnly: 0, hidden: 0, shader: 0 };
  scene.traverse((o) => {
    if (o.isSprite) skipped.sprites++;
    if (!(o.isMesh || o.isLine || o.isPoints) || !o.geometry?.attributes?.position) return;
    if (!visibleChain(o)) skipped.hidden++;
    // Shader effects (no .color) crash the r160 exporter and are never library props.
    else if ([o.material].flat().some((m) => !m.color)) skipped.shader++;
    else if ([o.material].flat().every((m) => m.isShadowMaterial)) skipped.shadowOnly++;
    else leaves.push({ o, box: ownBox(o), path: frameNames(stackOf(o)).reverse() }); // outer -> inner
  });
  if (!leaves.length) throw new Error("no renderable meshes found");
  return { leaves, skipped };
}

// Scale reference without giant grounds or sky shells: union of leaves smaller than half the scene.
function sceneScale(leaves) {
  const all = boxOf(leaves).getSize(new T.Vector3()).length();
  const core = boxOf(leaves.filter((l) => l.box.getSize(new T.Vector3()).length() < all * 0.5));
  const size = (core.isEmpty() ? boxOf(leaves) : core).getSize(new T.Vector3());
  return { size, diag: size.length(), footprint: Math.max(size.x * size.z, 1e-6) };
}

// A helper (mesh, tube, oval...) sits at most one frame above the mesh and is called from 3+ places
// or carries a geometry-primitive name.
function findHelpers(leaves) {
  const callers = new Map();
  const below = new Map();
  for (const { path } of leaves)
    path.forEach((n, i) => {
      if (!callers.has(n)) callers.set(n, new Set());
      callers.get(n).add(i ? path[i - 1] : "(top)");
      below.set(n, Math.max(below.get(n) ?? 0, path.length - 1 - i));
    });
  const helper = ([n, c]) => below.get(n) <= 1 && (c.size >= 3 || PRIMITIVE_RE.test(n));
  return new Set([...callers].filter(helper).map(([n]) => n));
}

// Walk the call tree outer -> inner and stop at the first frame whose spatial cluster is prop-sized.
function segment(leaves, scale, helpers) {
  const margin = scale.diag * 0.005;
  const small = (box) => {
    const s = box.getSize(new T.Vector3());
    return s.length() < scale.diag * 0.35 && s.x * s.z < scale.footprint * 0.2;
  };
  const out = [];
  const walk = (items, depth, parent) => {
    const groups = new Map();
    for (const it of items) {
      const n = it.path[depth] ?? null;
      if (!groups.has(n)) groups.set(n, []);
      groups.get(n).push(it);
    }
    for (const [n, group] of groups)
      for (const c of cluster(group, margin)) {
        const box = boxOf(c);
        const direct = n === null || helpers.has(n);
        if (direct)
          out.push({ items: c, box, name: parent ?? "root", loose: true, small: small(box) });
        else if (small(box)) out.push({ items: c, box, name: n, loose: false, small: true });
        else walk(c, depth + 1, n);
      }
  };
  walk(leaves, 0, null);
  return out;
}

function libraryKind(name) {
  if (EFFECT_RE.test(name)) return "effect";
  if (SCATTER_RE.test(name)) return "scatter";
  if (PART_RE.test(name.split("-").at(-1))) return "part";
  return "prop";
}

function classify(clusters, scale) {
  for (const c of clusters) {
    c.size = c.box.getSize(new T.Vector3());
    c.triCount = c.items.reduce((n, it) => n + tris(it.o), 0);
    if (!c.small || BASE_RE.test(c.name)) c.kind = "base";
    else if (c.size.y < scale.diag * 0.005 && c.triCount <= 64) c.kind = "decal";
    else if (c.loose || c.items.length < 2 || c.triCount < 200) c.kind = "loose";
    else c.kind = libraryKind(kebab(c.name));
  }
  // same-scene duplicates: same builder, tris within 10 %, every size axis within 15 %
  const kept = new Map();
  const near = (a, b, t) => Math.abs(a - b) <= t * Math.max(a, b);
  for (const c of clusters
    .filter((x) => x.kind === "prop")
    .sort((a, b) => b.triCount - a.triCount)) {
    const peers = kept.get(c.name) ?? [];
    const dup = peers.some(
      (p) =>
        near(p.triCount, c.triCount, 0.1) &&
        ["x", "y", "z"].every((k) => near(p.size[k], c.size[k], 0.15)),
    );
    if (dup) c.kind = "dup";
    else kept.set(c.name, [...peers, c]);
  }
  return clusters;
}

// Material traits the GLB cannot carry faithfully, kept in the report for filtering and debugging.
function matSummary(items) {
  const out = new Set();
  for (const { o } of items)
    for (const m of [o.material].flat()) {
      out.add(o.isLine ? `line:${m.type}` : o.isPoints ? `points:${m.type}` : m.type);
      if (m.transmission > 0) out.add("transmission");
      if (m.polygonOffset) out.add("polygonOffset");
      if (m.transparent && !m.depthWrite) out.add("overlay");
      if (m.blending !== T.NormalBlending) out.add(`blending:${m.blending}`);
      if (o.isInstancedMesh) out.add("instanced");
    }
  return [...out];
}

async function exportCluster(c, name, exporter, loader) {
  const pivot = new T.Vector3(
    (c.box.min.x + c.box.max.x) / 2,
    c.box.min.y,
    (c.box.min.z + c.box.max.z) / 2,
  );
  const root = new T.Group();
  root.name = name;
  const toLocal = new T.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z);
  for (const { o } of c.items) {
    const k = o.clone(false);
    k.userData = { tnShadow: [o.castShadow, o.receiveShadow] };
    new T.Matrix4()
      .multiplyMatrices(toLocal, o.matrixWorld)
      .decompose(k.position, k.quaternion, k.scale);
    root.add(k);
  }
  const glb = await exporter.parseAsync(root, {
    binary: true,
    onlyVisible: true,
    maxTextureSize: 1024,
  });
  const gltf = await loader.parseAsync(glb, "");
  let loadedTris = 0;
  gltf.scene.traverse((m) => {
    if (m.userData.tnShadow) [m.castShadow, m.receiveShadow] = m.userData.tnShadow;
    if (m.isMesh) loadedTris += tris(m);
  });
  const finite = Number.isFinite(new T.Box3().setFromObject(gltf.scene).min.x);
  gltf.scene.position.copy(pivot);
  return {
    glb,
    object: gltf.scene,
    loadedTris,
    ok: finite && (loadedTris > 0 || c.triCount === 0),
  };
}

// Lights are not part of the props: copy them so AFTER isolates bake loss.
function rebuildStage(scene) {
  const rebuilt = new T.Scene();
  rebuilt.background = scene.background;
  rebuilt.fog = scene.fog;
  rebuilt.environment = scene.environment;
  scene.traverse((o) => {
    if (!o.isLight) return;
    const l = o.clone(false);
    o.matrixWorld.decompose(l.position, l.quaternion, l.scale);
    if (o.target) {
      l.target = new T.Object3D();
      l.target.position.setFromMatrixPosition(o.target.matrixWorld);
      rebuilt.add(l.target);
    }
    rebuilt.add(l);
  });
  return rebuilt;
}

function propSheet(props, renderer) {
  const tile = 256;
  const cols = 5;
  const shown = props.slice(0, MAX_SHEET);
  if (!shown.length) return null;
  const sheet = Object.assign(document.createElement("canvas"), {
    width: cols * tile,
    height: Math.ceil(shown.length / cols) * tile,
  });
  const ctx = sheet.getContext("2d");
  const studio = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  studio.setSize(tile, tile, false);
  studio.outputColorSpace = renderer.outputColorSpace;
  studio.toneMapping = renderer.toneMapping;
  studio.toneMappingExposure = renderer.toneMappingExposure;
  const room = new T.Scene();
  room.background = new T.Color(0xdfe3e8);
  room.add(new T.HemisphereLight(0xffffff, 0x8899aa, 1.6));
  const sun = new T.DirectionalLight(0xffffff, 2.2);
  sun.position.set(3, 5, 4);
  room.add(sun);
  const cam = new T.PerspectiveCamera(30, 1, 0.001, 1000);
  for (const [i, p] of shown.entries()) {
    const obj = p.object.clone();
    obj.position.set(0, 0, 0);
    room.add(obj);
    const sphere = new T.Box3().setFromObject(obj).getBoundingSphere(new T.Sphere());
    const dist = (sphere.radius / Math.sin(T.MathUtils.degToRad(cam.fov / 2))) * 1.05;
    cam.near = dist / 100;
    cam.far = dist * 10;
    cam.position
      .copy(sphere.center)
      .add(new T.Vector3(1, 0.75, 1.2).normalize().multiplyScalar(dist));
    cam.lookAt(sphere.center);
    cam.updateProjectionMatrix();
    studio.render(room, cam);
    const x = (i % cols) * tile;
    const y = Math.floor(i / cols) * tile;
    ctx.drawImage(studio.domElement, x, y);
    label(ctx, p.name, x + 6, y + 22, 18);
    label(ctx, `${p.tris} tris`, x + 6, y + tile - 10, 14);
    room.remove(obj);
  }
  studio.dispose();
  return sheet.toDataURL("image/png");
}

export async function bake() {
  const { scene, camera, renderer } = globalThis.__tn;
  scene.updateMatrixWorld(true);
  const gl = renderer.getContext();
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  const adapter = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : "unknown";

  const { leaves, skipped } = collectLeaves(scene);
  const scale = sceneScale(leaves);
  const clusters = classify(segment(leaves, scale, findHelpers(leaves)), scale);

  const exporter = new GLTFExporter();
  const loader = new GLTFLoader();
  const rebuilt = rebuildStage(scene);
  const used = new Map();
  const props = [];
  const objects = new Map();
  for (const c of clusters) {
    const base = kebab(c.name) || "part";
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    const name = n === 1 ? base : `${base}-${n}`;
    const r = await exportCluster(c, name, exporter, loader);
    rebuilt.add(r.object);
    objects.set(name, r.object);
    props.push({
      name,
      builder: c.name,
      kind: c.kind,
      meshes: c.items.length,
      mats: matSummary(c.items),
      tris: c.triCount,
      loadedTris: r.loadedTris,
      size: c.size.toArray().map((v) => +v.toFixed(3)),
      bytes: r.glb.byteLength,
      ok: r.ok,
      glb: b64(r.glb),
    });
  }

  const before = await toDataUrlOf(renderer, scene, camera);
  const after = await toDataUrlOf(renderer, rebuilt, camera);
  const pair = await pairImage(before, after);
  const sheetProps = props
    .filter((p) => p.kind === "prop")
    .sort((a, b) => b.tris - a.tris)
    .map((p) => ({ ...p, object: objects.get(p.name) }));
  return {
    adapter,
    sceneSize: scale.size.toArray().map((v) => +v.toFixed(3)),
    leaves: leaves.length,
    skipped,
    diff: pair.diff,
    pair: pair.image,
    sheet: propSheet(sheetProps, renderer),
    props,
  };
}
