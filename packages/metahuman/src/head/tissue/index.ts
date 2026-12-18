import { HEAD, type HeadControls, type IFaceTemplate, checkFaceTemplate } from "../archive.js";
import { browMuscles } from "../brow-muscles.js";
import { headIndex } from "../indexed.js";
import { SKULL_BONES, type SkullAtlas, validateSkullMesh } from "./atlas.js";
import { buildCage, plane, register } from "./cage.js";
import { determinant, equilibrium, inverseDiagonal, potential } from "./elastic.js";
import { folded } from "./folds.js";

const amount = (expr: HeadControls | undefined, id: string) =>
  Math.min(1, Math.max(0, Number(expr?.[id]) || 0));

function solve(cage: ReturnType<typeof buildCage>, expr: HeadControls) {
  const { fibres, rest, edges, tets, normals, fixed } = cage;
  const links = new Float64Array(edges.length + 4 * fibres.length);
  links.set(edges);
  let count = edges.length;
  for (const { id, a, b, ratio, stiffness, length } of fibres) {
    const drive = amount(expr, id);
    if (!drive) continue;
    links.set([a, b, length * (1 - ratio * drive), drive * stiffness], count);
    count += 4;
  }
  const active = links.subarray(0, count);
  const diag = inverseDiagonal(rest, active, tets, normals.length);
  // A tangent plane alone can cut a curved orbital rim. Map the
  // deep fascia onto the exterior if its tangential slide contacts bone.
  // Differentiate the bilinear support height for the contacting nodes.
  const contact = rest.slice();
  const slope = new Float64Array(2);
  const crossed = new Uint16Array(plane);
  const slopes = new Float64Array(2 * plane);
  function constrain(p: Float64Array) {
    contact.set(p);
    let n = 0;
    for (let i = 0; i < normals.length; i += 3) {
      if (headIndex(p, i) === headIndex(rest, i) && headIndex(p, i + 1) === headIndex(rest, i + 1))
        continue;
      const z = cage.front(headIndex(p, i), headIndex(p, i + 1), slope);
      if (z === null || z <= headIndex(p, i + 2)) continue;
      contact[i + 2] = z;
      crossed[n] = i;
      slopes[2 * n] = headIndex(slope, 0);
      slopes[2 * n + 1] = headIndex(slope, 1);
      n++;
    }
    return n;
  }
  const result = equilibrium(rest, diag, (p, g) => {
    const n = constrain(p);
    let energy = potential(contact, g, edges, tets);
    for (let i = edges.length; i < count; i += 4)
      energy += cage.measure(
        contact,
        headIndex(links, i),
        headIndex(links, i + 1),
        null,
        g,
        headIndex(links, i + 2),
        headIndex(links, i + 3),
      );
    for (let j = 0; j < n; j++) {
      const i = headIndex(crossed, j);
      g[i] = headIndex(g, i) + headIndex(g, i + 2) * headIndex(slopes, 2 * j);
      g[i + 1] = headIndex(g, i + 1) + headIndex(g, i + 2) * headIndex(slopes, 2 * j + 1);
      g[i + 2] = 0;
    }
    // The deep layer slides along the tangent planes of its local skull
    // supports with a weak retaining spring. Constrain the gradient so
    // every trial step stays in this affine subspace.
    for (let i = 0; i < normals.length; i += 3) {
      const x = headIndex(normals, i);
      const y = headIndex(normals, i + 1);
      const z = headIndex(normals, i + 2);
      const dot = x * headIndex(g, i) + y * headIndex(g, i + 1) + z * headIndex(g, i + 2);
      g[i] = headIndex(g, i) - x * dot;
      g[i + 1] = headIndex(g, i + 1) - y * dot;
      g[i + 2] = headIndex(g, i + 2) - z * dot;
      for (let j = i; j < i + 3; j++) {
        const d = headIndex(p, j) - headIndex(rest, j);
        energy += 0.5 * 0.15 * d * d;
        g[j] = headIndex(g, j) + 0.15 * d;
      }
    }
    for (const i of fixed) g[i] = g[i + 1] = g[i + 2] = 0;
    g.fill(0, 12 * plane);
    return energy;
  });
  const contactCount = constrain(result.p);
  let adjustment = { correction: 0, contactScale: 1 };
  // Between raster samples a sharp bone ridge can still protrude slightly.
  // Recast on the original atlas at the accepted pose. Backtrack in case
  // clearing the residual contact would invert a simulation element.
  const resolved = result.p.slice();
  for (let step = 1; step >= 0; step = Math.max(0, step - 0.125)) {
    if (step < 1) {
      for (let j = 0; j < resolved.length; j++)
        resolved[j] = headIndex(rest, j) + step * (headIndex(result.p, j) - headIndex(rest, j));
      constrain(resolved);
    }
    let correction = 0;
    for (let i = 0; i < normals.length; i += 3) {
      const z = cage.cast(headIndex(contact, i), headIndex(contact, i + 1));
      if (z === null || z <= headIndex(contact, i + 2)) continue;
      correction = Math.max(correction, z - headIndex(contact, i + 2));
      contact[i + 2] = z;
    }
    const energy = potential(contact, resolved, edges, tets);
    if (Number.isFinite(energy)) {
      adjustment = { correction, contactScale: step };
      break;
    }
    if (!step) throw Error("No valid tissue contact configuration");
  }
  return { ...result, ...adjustment, p: contact, contactCount };
}

function displacement(binding: ReturnType<typeof register>, rest: Float64Array, p: Float64Array) {
  const { bind, ids, weights } = binding;
  const delta = new Float64Array(bind.length * 3);
  for (let i = 0; i < bind.length; i++)
    for (let j = i * 16; j < (i + 1) * 16; j++) {
      const v = headIndex(ids, j);
      for (let k = 0; k < 3; k++)
        delta[3 * i + k] =
          headIndex(delta, 3 * i + k) +
          headIndex(weights, j) * (headIndex(p, v + k) - headIndex(rest, v + k));
    }
  return delta;
}

export function transfer(
  { faces, bind, lidGuard }: Pick<ReturnType<typeof register>, "faces" | "bind" | "lidGuard">,
  delta: Float64Array,
  posed: Float32Array,
) {
  // A valid simulation cell need not guarantee a valid triangle on an
  // exceptionally thin or already displaced face. Keep safety local to
  // this added motion, leaving the eye, jaw and other authored poses intact.
  const out = posed.slice();
  function valid(scale: number, guard = 0) {
    for (let i = 0; i < bind.length; i++) {
      const j = headIndex(bind, i);
      const weight = scale * (1 - guard * (1 - headIndex(lidGuard, i)));
      for (let k = 0; k < 3; k++)
        out[j + k] = headIndex(posed, j + k) + weight * headIndex(delta, 3 * i + k);
    }
    return !folded(faces, posed, out);
  }
  let scale = 1;
  let guard = 0;
  if (!valid(1)) {
    // Contract the lid transition locally before limiting a whole pose.
    // Search for the smallest extra restraint that clears the fold.
    let lo = 0;
    let hi = 1;
    const local = valid(1, 1);
    for (let k = 0; k < 9; k++) {
      const mid = (lo + hi) * 0.5;
      if (local ? valid(1, 1 - mid) : valid(mid, 1)) lo = mid;
      else hi = mid;
    }
    scale = local ? 1 : lo;
    guard = local ? 1 - lo : 1;
    if (!valid(scale, guard)) throw new Error("Upper-face transfer could not preserve lid winding");
  }
  return { skin: out, scale, guard };
}

/**
 * Register the four-layer upper-face cage and expose its guarded tissue pose and solver statistics.
 * @requires npm i @threenative/metahuman
 * @situation deform upper-face skin over a caller-supplied BodyParts3D atlas with muscle activation
 * @example const posed = createHeadTissue(template, atlas).deform(rest, blink, { orbitalSqueezeL: 1 });
 */
export function createHeadTissue(data: IFaceTemplate, atlas: SkullAtlas) {
  checkFaceTemplate(data);
  const sourceAtlas = Object.fromEntries(
    SKULL_BONES.map((name) => {
      const mesh = atlas[name];
      if (!mesh) throw new Error(`Missing skull atlas bone ${name}`);
      validateSkullMesh(mesh);
      return [name, { positions: mesh.positions.slice(), triangles: mesh.triangles.slice() }];
    }),
  );
  let binding: ReturnType<typeof register> | undefined;
  let prepared: { cage: ReturnType<typeof buildCage>; rest: Float32Array } | undefined;
  let cached:
    | { key: string; result: ReturnType<typeof solve> & { delta: Float64Array } }
    | undefined;
  function evaluate(rest: Float32Array, expression: HeadControls) {
    if (rest.length < HEAD * 3 || rest.length % 3 || !rest.every(Number.isFinite))
      throw new Error("Invalid upper-face rest positions");
    binding ??= register(data);
    if (
      !prepared ||
      prepared.rest.length !== rest.length ||
      !prepared.rest.every((v, i) => v === headIndex(rest, i))
    ) {
      prepared = { cage: buildCage(binding, rest, sourceAtlas), rest: rest.slice() };
      cached = undefined;
    }
    const { cage } = prepared;
    const key = browMuscles.map(([id]) => amount(expression, id)).join("/");
    if (!cached || cached.key !== key) {
      const result = solve(cage, expression);
      cached = { key, result: { ...result, delta: displacement(binding, cage.rest, result.p) } };
    }
    return { binding, cage, ...cached.result };
  }
  function deform(rest: Float32Array, posed: Float32Array, expression: HeadControls) {
    if (!browMuscles.some(([id]) => amount(expression, id))) return posed;
    checkPose(rest, posed);
    const { delta, binding } = evaluate(rest, expression);
    return transfer(binding, delta, posed).skin;
  }
  // Inspection uses copies, so a diagnostic cannot change a later solve.
  function inspect(rest: Float32Array, expression: HeadControls, posed = rest) {
    checkPose(rest, posed);
    const {
      cage,
      binding,
      p,
      initial,
      energy,
      iterations,
      residual,
      delta,
      contactCount,
      correction,
      contactScale,
    } = evaluate(rest, expression);
    const { tets, fibres, surface } = cage;
    let minJ = Number.POSITIVE_INFINITY;
    let maxJ = 0;
    let total = 0;
    let after = 0;
    for (let i = 0; i < tets.length; i += 6) {
      const v = determinant(
        p,
        headIndex(tets, i),
        headIndex(tets, i + 1),
        headIndex(tets, i + 2),
        headIndex(tets, i + 3),
      );
      const J = v * headIndex(tets, i + 4);
      minJ = Math.min(minJ, J);
      maxJ = Math.max(maxJ, J);
      total += 1 / headIndex(tets, i + 4);
      after += v;
    }
    const { skin, scale, guard } = transfer(binding, delta, posed);
    return {
      p: p.slice(),
      reference: cage.rest.slice(),
      skin,
      surface: surface.slice(),
      normals: cage.normals.slice(),
      atlas: cage.atlas.slice(),
      fibres: fibres.map(({ id, a, b, length }) => {
        const route: number[] = [];
        const travel = cage.measure(p, a, b, route);
        return { id, a, b, route, activation: amount(expression, id), strain: travel / length - 1 };
      }),
      stats: {
        contactCount,
        contactScale,
        correction,
        atlasHits: cage.atlas.filter(Number.isFinite).length,
        initial,
        energy,
        iterations,
        residual,
        minJ,
        maxJ,
        volume: after / total,
        scale,
        guard,
        cells: tets.length / 6,
        vertices: binding.bind.length,
      },
    };
  }
  function checkPose(rest: Float32Array, posed: Float32Array): void {
    if (rest.length !== posed.length || !posed.every(Number.isFinite))
      throw new Error("Invalid upper-face pose");
  }
  return { deform, inspect };
}
