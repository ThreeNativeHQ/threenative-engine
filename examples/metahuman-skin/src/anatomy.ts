import { decodeSkinOptics, packSkinOptics } from "@threenative/metahuman/skin";
import {
  BufferAttribute,
  type BufferGeometry,
  CapsuleGeometry,
  Matrix4,
  Quaternion,
  SphereGeometry,
  Vector3,
} from "three";

/** One generated skin part: metre-scale rest geometry carrying the packed `skinOptics` attribute. */
export interface ISkinPart {
  readonly name: string;
  readonly geometry: BufferGeometry;
}

// Tissue chord along the inward normal, in millimetres, and the rest curvature it implies.
type Optics = (local: Vector3) => { curvature: number; thicknessMm: number };

function part(name: string, geometry: BufferGeometry, optics: Optics, place: Matrix4): ISkinPart {
  const position = geometry.getAttribute("position");
  const local = new Vector3();
  const vertices = [];
  for (let i = 0; i < position.count; i += 1)
    vertices.push(optics(local.fromBufferAttribute(position, i)));
  // Through the shipped 2-byte path: encode (curvature, thickness) per vertex, decode to floats.
  geometry.setAttribute(
    "skinOptics",
    new BufferAttribute(decodeSkinOptics(packSkinOptics(vertices)), 2),
  );
  // Bake the placement so `positionGeometry` stays rest space in metres for the micro relief.
  geometry.applyMatrix4(place);
  geometry.computeVertexNormals();
  geometry.name = name;
  return { name, geometry };
}

/** An ellipsoid whose chord along its thin `x` axis is the tissue thickness. */
function ellipsoid(radii: Vector3, segments: number): { geometry: BufferGeometry; optics: Optics } {
  const geometry = new SphereGeometry(1, segments, Math.round(segments * 0.75));
  geometry.scale(radii.x, radii.y, radii.z);
  const optics: Optics = (p) => {
    const inside = Math.max(0, 1 - (p.y / radii.y) ** 2 - (p.z / radii.z) ** 2);
    const thicknessMm = Math.min(32, 2000 * radii.x * Math.sqrt(inside));
    return { thicknessMm, curvature: Math.min(1.5, 1 / (0.5 * thicknessMm + 0.6)) };
  };
  return { geometry, optics };
}

function at(x: number, y: number, z: number, rotation = new Quaternion()): Matrix4 {
  return new Matrix4().compose(new Vector3(x, y, z), rotation, new Vector3(1, 1, 1));
}

const yaw = (radians: number) => new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), radians);
const roll = (radians: number) => new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), radians);

/**
 * A head with two thin ears and a raised open hand, generated in code: no binary asset. Head
 * tissue is capped at the 32 mm shader domain, ear cartilage runs 0..5 mm and fingers 17 mm.
 */
export function buildSkinSubject(): readonly ISkinPart[] {
  const parts: ISkinPart[] = [];
  const head = new SphereGeometry(1, 96, 72);
  head.scale(0.075, 0.1, 0.09);
  parts.push(part("head", head, () => ({ curvature: 0.0125, thicknessMm: 32 }), at(0, 1.65, 0)));

  for (const side of [-1, 1]) {
    const ear = ellipsoid(new Vector3(0.0025, 0.031, 0.019), 48);
    parts.push(
      part(
        `ear-${side < 0 ? "left" : "right"}`,
        ear.geometry,
        ear.optics,
        at(0.077 * side, 1.655, -0.008, yaw(-0.35 * side)),
      ),
    );
  }

  // Palm faces the camera (+z): its thin axis is z, so swap the chord axis.
  const palmRadii = new Vector3(0.042, 0.05, 0.013);
  const palm = new SphereGeometry(1, 48, 36);
  palm.scale(palmRadii.x, palmRadii.y, palmRadii.z);
  const palmOptics: Optics = (p) => {
    const inside = Math.max(0, 1 - (p.x / palmRadii.x) ** 2 - (p.y / palmRadii.y) ** 2);
    const thicknessMm = Math.min(32, 2000 * palmRadii.z * Math.sqrt(inside));
    return { thicknessMm, curvature: Math.min(1.5, 1 / (0.5 * thicknessMm + 0.6)) };
  };
  const wrist = new Vector3(0.21, 1.6, 0.04);
  parts.push(part("palm", palm, palmOptics, at(wrist.x, wrist.y, wrist.z)));

  const fingerRadius = 0.0085;
  const fingerOptics: Optics = () => ({ curvature: 1 / (fingerRadius * 1000), thicknessMm: 17 });
  const fingers: readonly (readonly [number, number, number])[] = [
    [-0.03, 0.058, 0.16],
    [-0.01, 0.07, 0.05],
    [0.01, 0.075, -0.03],
    [0.03, 0.062, -0.13],
  ];
  for (const [index, [x, length, splay]] of fingers.entries()) {
    const finger = new CapsuleGeometry(fingerRadius, length, 8, 24);
    finger.translate(0, length / 2 + fingerRadius, 0);
    parts.push(
      part(
        `finger-${index}`,
        finger,
        fingerOptics,
        at(wrist.x + x, wrist.y + 0.04, wrist.z, roll(splay)),
      ),
    );
  }
  const thumb = new CapsuleGeometry(0.0095, 0.045, 8, 24);
  thumb.translate(0, 0.0325, 0);
  parts.push(
    part(
      "thumb",
      thumb,
      () => ({ curvature: 1 / 9.5, thicknessMm: 19 }),
      at(wrist.x - 0.035, wrist.y - 0.005, wrist.z + 0.004, roll(0.95)),
    ),
  );
  return parts;
}
