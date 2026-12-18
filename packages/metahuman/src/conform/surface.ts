export interface IConformMesh {
  /** Packed XYZ positions in metres, Y up and Z forward. */
  readonly positions: Float32Array;
  readonly triangles: Uint32Array;
}

interface INode {
  /** Min XYZ, then max XYZ. */
  readonly box: Float64Array;
  readonly faces?: readonly number[];
  readonly children?: readonly INode[];
}

export function checkMesh(mesh: IConformMesh) {
  const { positions, triangles } = mesh;
  if (
    positions.length < 9 ||
    positions.length % 3 ||
    !positions.every(Number.isFinite) ||
    !triangles.length ||
    triangles.length % 3 ||
    triangles.some((i) => 3 * i >= positions.length)
  )
    throw new Error("Invalid conform mesh positions or triangle indices");
}

/** A point the surface queries read or write: three's Vector3 fits. */
interface IPoint {
  x: number;
  y: number;
  z: number;
}

/**
 * Nearest scan point queries over a median-split BVH of the non-degenerate faces. Plain numbers
 * throughout: the owned web engine's three math objects made a head conform 40 times slower.
 */
export function nearestSurface(mesh: IConformMesh) {
  const { positions: p, triangles: t } = mesh;
  const corner = (face: number, j: number, axis: number) =>
    p[3 * (t[face + j] as number) + axis] as number;
  const centroids = new Float64Array(t.length);
  const faces: number[] = [];
  for (let face = 0; face < t.length; face += 3) {
    const u = [0, 1, 2].map((axis) => corner(face, 1, axis) - corner(face, 0, axis));
    const v = [0, 1, 2].map((axis) => corner(face, 2, axis) - corner(face, 0, axis));
    const [ux, uy, uz] = u as [number, number, number];
    const [vx, vy, vz] = v as [number, number, number];
    if (uy * vz - uz * vy === 0 && uz * vx - ux * vz === 0 && ux * vy - uy * vx === 0) continue;
    for (let axis = 0; axis < 3; axis++)
      centroids[face + axis] =
        (corner(face, 0, axis) + corner(face, 1, axis) + corner(face, 2, axis)) / 3;
    faces.push(face);
  }
  if (!faces.length) throw new Error("Scan has no nondegenerate surface");
  function build(ids: number[]): INode {
    const box = Float64Array.of(
      Number.POSITIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    );
    for (const face of ids)
      for (let j = 0; j < 3; j++)
        for (let axis = 0; axis < 3; axis++) {
          const value = corner(face, j, axis);
          box[axis] = Math.min(box[axis] as number, value);
          box[axis + 3] = Math.max(box[axis + 3] as number, value);
        }
    if (ids.length <= 8) return { box, faces: ids };
    const size = [0, 1, 2].map((axis) => (box[axis + 3] as number) - (box[axis] as number));
    const [x, y, z] = size as [number, number, number];
    const axis = x >= y && x >= z ? 0 : y >= z ? 1 : 2;
    ids.sort((a, b) => (centroids[a + axis] as number) - (centroids[b + axis] as number) || a - b);
    const middle = ids.length >>> 1;
    return { box, children: [build(ids.slice(0, middle)), build(ids.slice(middle))] };
  }
  const root = build(faces);
  const hit = new Float64Array(3);
  // Ericson's closest point on a triangle (Real-Time Collision Detection, 5.1.5), as three's
  // Triangle.closestPointToPoint computes it, written to `hit` as barycentric weights of b and c.
  function closest(face: number, px: number, py: number, pz: number) {
    const ia = 3 * (t[face] as number);
    const ib = 3 * (t[face + 1] as number);
    const ic = 3 * (t[face + 2] as number);
    const ax = p[ia] as number;
    const ay = p[ia + 1] as number;
    const az = p[ia + 2] as number;
    const abx = (p[ib] as number) - ax;
    const aby = (p[ib + 1] as number) - ay;
    const abz = (p[ib + 2] as number) - az;
    const acx = (p[ic] as number) - ax;
    const acy = (p[ic + 1] as number) - ay;
    const acz = (p[ic + 2] as number) - az;
    const apx = px - ax;
    const apy = py - ay;
    const apz = pz - az;
    let v = 0;
    let w = 0;
    const d1 = abx * apx + aby * apy + abz * apz;
    const d2 = acx * apx + acy * apy + acz * apz;
    const d3 = d1 - (abx * abx + aby * aby + abz * abz);
    const d4 = d2 - (acx * abx + acy * aby + acz * abz);
    const d5 = d1 - (abx * acx + aby * acy + abz * acz);
    const d6 = d2 - (acx * acx + acy * acy + acz * acz);
    const vc = d1 * d4 - d3 * d2;
    const vb = d5 * d2 - d1 * d6;
    const va = d3 * d6 - d5 * d4;
    if (d1 <= 0 && d2 <= 0) {
      // Vertex a.
    } else if (d3 >= 0 && d4 <= d3) v = 1;
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) v = d1 / (d1 - d3);
    else if (d6 >= 0 && d5 <= d6) w = 1;
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) w = d2 / (d2 - d6);
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      w = (d4 - d3) / (d4 - d3 + (d5 - d6));
      v = 1 - w;
    } else {
      const denom = 1 / (va + vb + vc);
      v = vb * denom;
      w = vc * denom;
    }
    hit[0] = ax + abx * v + acx * w;
    hit[1] = ay + aby * v + acy * w;
    hit[2] = az + abz * v + acz * w;
  }
  return (point: Readonly<IPoint>, out: IPoint) => {
    const { x, y, z } = point;
    let distance = Number.POSITIVE_INFINITY;
    function visit(node: INode) {
      const { box } = node;
      const dx = Math.max((box[0] as number) - x, 0, x - (box[3] as number));
      const dy = Math.max((box[1] as number) - y, 0, y - (box[4] as number));
      const dz = Math.max((box[2] as number) - z, 0, z - (box[5] as number));
      if (dx * dx + dy * dy + dz * dz >= distance) return;
      if (node.children) {
        for (const child of node.children) visit(child);
        return;
      }
      for (const face of node.faces as readonly number[]) {
        closest(face, x, y, z);
        const ex = (hit[0] as number) - x;
        const ey = (hit[1] as number) - y;
        const ez = (hit[2] as number) - z;
        const squared = ex * ex + ey * ey + ez * ez;
        if (squared < distance) {
          out.x = hit[0] as number;
          out.y = hit[1] as number;
          out.z = hit[2] as number;
          distance = squared;
        }
      }
    }
    visit(root);
    return distance;
  };
}

/** Face normals as (c - b) x (a - b), unnormalized: a flip check needs only the sign. */
function faceNormal(positions: Float32Array, triangles: Uint32Array, face: number, out: number[]) {
  const a = 3 * (triangles[face] as number);
  const b = 3 * (triangles[face + 1] as number);
  const c = 3 * (triangles[face + 2] as number);
  const bx = positions[b] as number;
  const by = positions[b + 1] as number;
  const bz = positions[b + 2] as number;
  const cx = (positions[c] as number) - bx;
  const cy = (positions[c + 1] as number) - by;
  const cz = (positions[c + 2] as number) - bz;
  const ax = (positions[a] as number) - bx;
  const ay = (positions[a + 1] as number) - by;
  const az = (positions[a + 2] as number) - bz;
  out[0] = cy * az - cz * ay;
  out[1] = cz * ax - cx * az;
  out[2] = cx * ay - cy * ax;
  return out;
}

export function foldGuard(mesh: IConformMesh) {
  const normal = [0, 0, 0];
  const faces: { face: number; normal: number[] }[] = [];
  for (let face = 0; face < mesh.triangles.length; face += 3) {
    const reference = faceNormal(mesh.positions, mesh.triangles, face, [0, 0, 0]);
    if (reference.some((value) => value !== 0)) faces.push({ face, normal: reference });
  }
  if (!faces.length) throw new Error("Template has no nondegenerate triangles");
  return (positions: Float32Array) =>
    faces.every(({ face, normal: [x, y, z] }) => {
      const [a, b, c] = faceNormal(positions, mesh.triangles, face, normal) as [
        number,
        number,
        number,
      ];
      return a * (x as number) + b * (y as number) + c * (z as number) > 0;
    });
}
