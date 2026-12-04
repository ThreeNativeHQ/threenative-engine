import {
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DodecahedronGeometry,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Shape,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import Arbor from "../vendor/arbor.js";
import { faces, rubble } from "./narva-buildings.js";
import {
  type INarvaDimensions,
  type NarvaMesh,
  type NarvaSlot,
  narvaGrid,
  readNarvaInput,
} from "./narva-kit.js";
import { staticKitTexture } from "./static-kit-materials.js";
import { StaticKitMesh } from "./static-kit-mesh.js";

export function canopy(kit: NarvaMesh, { width, height, depth }: INarvaDimensions, mode: string) {
  const gas = mode === "fuel-canopy";
  const roofY = height - 0.25;
  kit.box("roof", [width, 0.24, depth], [0, roofY, 0]);
  for (const side of [-1, 1]) {
    kit.box("paint", [width, 0.27, 0.115], [0, roofY, side * (depth / 2 - 0.045)]);
    kit.box("marking", [width, 0.075, 0.12], [0, roofY + 0.14, side * (depth / 2 - 0.044)]);
    kit.box("steel", [0.09, 0.37, depth], [side * (width / 2 - 0.045), roofY, 0]);
  }
  for (const side of [-1, 1]) {
    for (const z of [-depth * 0.29, depth * 0.29]) {
      const x = side * width * 0.36;
      kit.box("concrete", [0.8, 0.2, 0.82], [x, 0.1, z]);
      kit.box("steel", [0.24, roofY - 0.2, 0.29], [x, (roofY + 0.2) / 2, z]);
      kit.box("marking", [0.74, 0.044, 0.23], [x, roofY - 0.14, z]);
    }
    const x = side * width * 0.21;
    if (gas) {
      kit.box("concrete", [1.1, 0.17, depth * 0.64], [x, 0.085, 0]);
      for (const z of [-depth * 0.19, depth * 0.19]) {
        kit.box("paint", [0.5, 1.29, 0.72], [x, 0.81, z]);
        kit.box("void", [0.036, 0.26, 0.54], [x - 0.256, 1.1, z]);
        kit.box("steel", [0.54, 0.09, 0.77], [x, 1.49, z]);
        kit.beam("rubber", [x, 1.12, z + 0.36], [x, 0.39, z + 0.49], 0.036);
      }
    } else {
      kit.box("concrete", [0.5, 0.18, depth * 0.94], [x, 0.09, 0]);
      kit.box("steel", [0.7, 0.18, 0.26], [x, roofY - 0.19, -depth * 0.22]);
      kit.box("void", [0.5, 0.11, 0.05], [x, roofY - 0.19, -depth * 0.36]);
    }
  }
  kit.anchor("canopy-center", [0, roofY - 0.12, 0]);
  kit.anchor("entry", [0, 0, depth / 2]);
}

export function track(kit: NarvaMesh, mode: string) {
  const length = narvaGrid;
  const count = 64;
  for (const center of mode === "track-double" ? [-2.1, 2.1] : [0]) {
    kit.box("ground", [3.12, 0.22, length], [center, -0.11, 0]);
    for (let i = 0; i < count; i++) {
      const z = ((i + 0.5) / count - 0.5) * length;
      kit.box("wood", [2.54, 0.14, 0.235], [center, 0.028, z], 0, 0.78 + kit.next() * 0.22);
      for (const side of [-1, 1]) {
        kit.box("rust", [0.26, 0.035, 0.24], [center + side * 0.765, 0.103, z]);
      }
    }
    for (const side of [-1, 1]) {
      const x = center + side * 0.765;
      kit.box("rust", [0.12, 0.12, length], [x, 0.167, 0]);
      kit.box("steel", [0.084, 0.055, length], [x, 0.239, 0]);
    }
    const label = center === 0 ? "" : center < 0 ? "-west" : "-east";
    kit.anchor(`track${label}-north`, [center, 0.2665, length / 2]);
    kit.anchor(`track${label}-south`, [center, 0.2665, -length / 2], Math.PI);
  }
}

function wheel(
  kit: NarvaMesh,
  x: number,
  y: number,
  z: number,
  radius: number,
  width: number,
  slot: NarvaSlot,
) {
  kit.add(
    slot,
    new CylinderGeometry(radius, radius, width, 16).rotateZ(Math.PI / 2).translate(x, y, z),
    1.72,
  );
  kit.add(
    "steel",
    new CylinderGeometry(radius * 0.45, radius * 0.45, width + 0.026, 10)
      .rotateZ(Math.PI / 2)
      .translate(x, y, z),
    1.5,
  );
}

function railBogie(kit: NarvaMesh, center: number) {
  for (const offset of [-0.78, 0.78]) {
    const z = center + offset;
    kit.add(
      "steel",
      new CylinderGeometry(0.065, 0.065, 1.92, 12).rotateZ(Math.PI / 2).translate(0, 0.38, z),
    );
    for (const side of [-1, 1]) {
      wheel(kit, side * 0.765, 0.38, z, 0.38, 0.12, "steel");
      kit.add(
        "rust",
        new CylinderGeometry(0.407, 0.407, 0.035, 24)
          .rotateZ(Math.PI / 2)
          .translate(side * 0.69, 0.38, z),
      );
      kit.box("steel", [0.22, 0.27, 0.24], [side * 0.96, 0.47, z]);
    }
  }
  kit.box("steel", [1.92, 0.2, 0.34], [0, 0.71, center]);
  for (const side of [-1, 1]) {
    kit.box("steel", [0.16, 0.19, 2.05], [side * 0.98, 0.66, center]);
    kit.box("rust", [0.17, 0.09, 1.5], [side * 0.98, 0.32, center]);
    for (const offset of [-0.3, 0.3]) {
      for (let ring = 0; ring < 4; ring++) {
        kit.add(
          "rust",
          new TorusGeometry(0.095, 0.021, 5, 12)
            .rotateX(Math.PI / 2)
            .translate(side * 0.98, 0.39 + ring * 0.055, center + offset),
        );
      }
    }
  }
}

function gantryPipes(kit: NarvaMesh, width: number, height: number, depth: number) {
  // Reference panel G is a pipe rack, not a lifting crane.
  for (const [index, z] of [-depth * 0.24, 0, depth * 0.24].entries()) {
    const radius = 0.14 + index * 0.07;
    const y = height - 0.42;
    kit.box("steel", [width, 0.15, 0.26], [0, height - 0.78, z]);
    kit.add(
      "steel",
      new CylinderGeometry(radius, radius, width, 24, 1, true)
        .rotateZ(Math.PI / 2)
        .translate(0, y, z),
    );
    for (const x of [-width / 2, -width * 0.18, width * 0.18, width / 2]) {
      kit.add(
        "rust",
        new TorusGeometry(radius + 0.03, 0.045, 8, 24).rotateY(Math.PI / 2).translate(x, y, z),
      );
      for (let bolt = 0; bolt < 8; bolt++) {
        const angle = (bolt / 8) * Math.PI * 2;
        kit.add(
          "steel",
          new CylinderGeometry(0.024, 0.024, 0.13, 6)
            .rotateZ(Math.PI / 2)
            .translate(
              x,
              y + Math.cos(angle) * (radius + 0.04),
              z + Math.sin(angle) * (radius + 0.04),
            ),
        );
      }
    }
    for (const x of [-width * 0.32, width * 0.32])
      kit.box("rust", [0.22, 0.34 - radius, 0.35], [x, y - radius - (0.34 - radius) / 2, z]);
    kit.cylinder("steel", radius * 0.56, 0.28, [width * 0.07, y + radius + 0.07, z], 16);
    kit.add(
      "rust",
      new TorusGeometry(0.18, 0.022, 8, 20)
        .rotateX(Math.PI / 2)
        .translate(width * 0.07, height - 0.09, z),
    );
    kit.box("steel", [0.32, 0.022, 0.025], [width * 0.07, height - 0.09, z]);
  }
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) {
      kit.beam(
        "rust",
        [side * (width / 2 - 0.16), height - 1.75, end * (depth / 2 - 0.16)],
        [side * (width / 2 - 1.3), height - 0.08, end * (depth / 2 - 0.16)],
        0.12,
      );
    }
  }
}

function boxcarShell(kit: NarvaMesh, width: number, height: number, depth: number) {
  const roof = new Shape();
  roof.moveTo(-width / 2 - 0.03, height - 0.28);
  roof.quadraticCurveTo(0, height + 0.28, width / 2 + 0.03, height - 0.28);
  roof.lineTo(width / 2 + 0.03, height - 0.325);
  roof.quadraticCurveTo(0, height + 0.235, -width / 2 - 0.03, height - 0.325);
  roof.closePath();
  kit.add(
    "roof",
    new ExtrudeGeometry(roof, {
      depth: depth - 0.51,
      bevelEnabled: false,
      curveSegments: 16,
    }).translate(0, 0, -(depth - 0.51) / 2),
  );
  for (let rib = -5; rib <= 5; rib++)
    kit.add(
      "steel",
      new ExtrudeGeometry(roof, { depth: 0.045, bevelEnabled: false, curveSegments: 16 }).translate(
        0,
        0.012,
        (rib * (depth - 0.7)) / 10,
      ),
    );
  const end = new Shape();
  end.moveTo(-width / 2, 1.04);
  end.lineTo(width / 2, 1.04);
  end.lineTo(width / 2, height - 0.28);
  end.quadraticCurveTo(0, height + 0.28, -width / 2, height - 0.28);
  end.closePath();
  for (const side of [-1, 1]) {
    const z = side * (depth / 2 - 0.3);
    kit.add(
      "paint",
      new ExtrudeGeometry(end, { depth: 0.065, bevelEnabled: false, curveSegments: 16 }).translate(
        0,
        0,
        z - 0.0325,
      ),
    );
    for (let rib = 0; rib < 6; rib++)
      kit.box(
        "rust",
        [width - 0.22, 0.065, 0.065],
        [0, 1.3 + (rib * (height - 1.8)) / 6, z + side * 0.06],
      );
    kit.box("steel", [0.075, height - 1.42, 0.085], [0, (height + 1.04) / 2, z + side * 0.09]);
    kit.box("steel", [0.075, 0.09, depth - 0.54], [side * (width / 2 + 0.02), height - 0.29, 0]);
  }
}

function tankSaddle(kit: NarvaMesh, radius: number, bodyY: number, z: number) {
  const plate = new Shape();
  plate.moveTo(-radius * 0.82, 1.04);
  for (let i = 0; i <= 20; i++) {
    const x = radius * (-0.82 + (i * 1.64) / 20);
    plate.lineTo(x, bodyY - Math.sqrt(radius ** 2 - x ** 2) + 0.012);
  }
  plate.lineTo(radius * 0.82, 1.04);
  plate.closePath();
  kit.add(
    "rust",
    new ExtrudeGeometry(plate, { depth: 0.44, bevelEnabled: false }).translate(0, 0, z - 0.22),
  );
  kit.box("steel", [radius * 1.85, 0.09, 0.68], [0, 1.055, z]);
}

export function industrial(
  kit: NarvaMesh,
  { width, height, depth }: INarvaDimensions,
  mode: string,
) {
  if (mode === "storage-tank" || mode === "chimney") {
    const chimney = mode === "chimney";
    const rad = width / 2;
    kit.cylinder("concrete", rad + 0.22, 0.31, [0, 0.155, 0], 32);
    kit.cylinder(
      chimney ? "brick" : "steel",
      rad,
      height - 0.31,
      [0, (height + 0.31) / 2, 0],
      32,
      chimney ? rad * 0.68 : rad,
    );
    const rings = chimney ? 8 : 5;
    for (let i = 1; i <= rings; i++) {
      const y = (i / rings) * height;
      const r = chimney ? rad * (1 - (0.32 * y) / height) : rad;
      kit.cylinder(
        i % 2 === 0 ? "rust" : "steel",
        r + 0.03,
        chimney ? 0.22 : 0.045,
        [0, y - 0.09, 0],
        32,
      );
    }
    for (let y = 0.5; y < height; y += 0.28) {
      const x = chimney ? rad * (1 - (0.32 * y) / height) : rad;
      kit.box("rust", [0.055, 0.036, 0.44], [x + 0.055, y, 0]);
    }
    kit.anchor("top", [0, height, 0]);
    return;
  }
  if (mode === "gantry") {
    for (const x of [-width / 2 + 0.16, width / 2 - 0.16]) {
      for (const z of [-depth / 2 + 0.16, depth / 2 - 0.16]) {
        kit.box("concrete", [0.62, 0.31, 0.63], [x, 0.155, z]);
        kit.box("rust", [0.22, height - 0.31, 0.24], [x, (height + 0.31) / 2, z]);
      }
      kit.beam("rust", [x, height, -depth / 2], [x, height, depth / 2], 0.21);
      kit.beam("steel", [x, height - 0.7, -depth / 2], [x, height - 0.7, depth / 2], 0.12);
      for (let i = 0; i < 7; i++) {
        const z = (i / 7 - 0.5) * depth;
        kit.beam("rust", [x, height - 0.7, z], [x, height, z + depth / 7], 0.082);
      }
    }
    for (const z of [-depth / 2, depth / 2]) kit.box("steel", [width, 0.21, 0.22], [0, height, z]);
    gantryPipes(kit, width, height, depth);
    kit.anchor("beam-top", [0, height + 0.105, 0]);
    return;
  }
  const tanker = mode === "tank-car";
  kit.box("steel", [tanker ? 0.42 : width * 0.86, 0.36, depth], [0, 0.86, 0]);
  for (const side of [-1, 1]) {
    railBogie(kit, side * depth * 0.29);
    kit.box("rust", [0.18, 0.26, depth * 0.92], [side * width * 0.37, 0.71, 0]);
    kit.box("steel", [0.21, 0.18, 0.53], [0, 0.82, side * (depth / 2 - 0.17)]);
    kit.box("rust", [0.38, 0.25, 0.22], [0, 0.82, side * (depth / 2 - 0.015)]);
    kit.box("void", [0.12, 0.12, 0.23], [0.095, 0.82, side * (depth / 2 - 0.015)]);
  }
  if (tanker) {
    const radius = width * 0.43;
    const bodyY = 1.19 + radius;
    kit.add(
      "steel",
      new CylinderGeometry(radius, radius, depth - 1.5, 32, 1, true)
        .rotateX(Math.PI / 2)
        .translate(0, bodyY, 0),
      2.25,
    );
    for (const side of [-1, 1]) {
      const z = side * (depth / 2 - 0.75);
      kit.add(
        "steel",
        new SphereGeometry(radius, 32, 14, 0, Math.PI * 2, 0, Math.PI / 2)
          .rotateX((side * Math.PI) / 2)
          .scale(1, 1, 0.45)
          .translate(0, bodyY, z),
        2.25,
      );
      kit.add(
        "rust",
        new CylinderGeometry(radius + 0.018, radius + 0.018, 0.16, 32)
          .rotateX(Math.PI / 2)
          .translate(0, bodyY, depth * side * 0.27),
      );
      tankSaddle(kit, radius, bodyY, depth * side * 0.27);
      kit.add("steel", new TorusGeometry(radius + 0.004, 0.018, 6, 32).translate(0, bodyY, z));
      kit.box("steel", [width * 0.82, 0.07, 0.85], [0, 1.02, side * (depth / 2 - 0.45)]);
    }
    kit.cylinder("steel", 0.36, 0.19, [0, bodyY + radius, -depth * 0.09], 20);
    kit.cylinder("rust", 0.39, 0.055, [0, bodyY + radius + 0.12, -depth * 0.09], 20);
    kit.box("steel", [0.28, 0.055, 0.045], [0, bodyY + radius + 0.17, -depth * 0.09]);
    kit.box("steel", [0.72, 0.045, depth * 0.21], [0, bodyY + radius + 0.025, 0]);
    for (const side of [-1, 1]) {
      kit.beam(
        "steel",
        [radius + 0.12, 1.21, side * 0.24],
        [radius + 0.12, bodyY + radius - 0.06, side * 0.24],
        0.045,
      );
      kit.beam(
        "steel",
        [radius + 0.12, bodyY + radius - 0.06, side * 0.24],
        [0.34, bodyY + radius + 0.03, side * 0.24],
        0.045,
      );
    }
    for (let y = 1.21; y < bodyY + radius; y += 0.25)
      kit.box("steel", [0.039, 0.04, 0.42], [radius + 0.088, y, 0]);
  } else {
    const carHeight = height - 1.32;
    kit.box("paint", [width, carHeight, depth - 0.61], [0, 1.04 + carHeight / 2, 0]);
    boxcarShell(kit, width, height, depth);
    for (const side of [-1, 1]) {
      for (let i = -5; i <= 5; i++) {
        if (Math.abs(i) < 2) continue;
        kit.box(
          "rust",
          [0.076, carHeight, 0.091],
          [(side * width) / 2, 1.04 + carHeight / 2, (i * (depth - 0.95)) / 11],
        );
      }
      kit.box(
        "void",
        [0.058, carHeight - 0.22, depth * 0.24],
        [side * (width / 2 + 0.04), 1.04 + carHeight / 2, 0],
      );
      kit.box(
        "paint",
        [0.075, carHeight - 0.32, depth * 0.23],
        [side * (width / 2 + 0.085), 1.04 + carHeight / 2, 0],
      );
      for (const y of [1.16, height - 0.36])
        kit.box("steel", [0.1, 0.075, depth * 0.49], [side * (width / 2 + 0.1), y, depth * 0.08]);
      for (let rib = -2; rib <= 2; rib++)
        kit.box(
          "rust",
          [0.035, carHeight - 0.34, 0.035],
          [side * (width / 2 + 0.132), 1.04 + carHeight / 2, rib * depth * 0.044],
        );
      kit.box("steel", [0.035, 0.38, 0.045], [side * (width / 2 + 0.19), 1.95, depth * 0.085]);
      for (const y of [1.76, 2.14])
        kit.box("steel", [0.12, 0.045, 0.045], [side * (width / 2 + 0.15), y, depth * 0.085]);
      for (const end of [-1, 1])
        kit.box(
          "steel",
          [0.11, carHeight, 0.12],
          [side * (width / 2 - 0.01), 1.04 + carHeight / 2, end * (depth / 2 - 0.35)],
        );
    }
  }
  kit.anchor("coupler-north", [0, 0.82, depth / 2]);
  kit.anchor("coupler-south", [0, 0.82, -depth / 2], Math.PI);
}

let sackDonor: Promise<BufferGeometry> | undefined;

async function loadSackGeometry() {
  // Poly Haven compost_bags standing scan, CC0; authored folds retained, print removed.
  const bytes = await readNarvaInput("narva-sack.bin");
  if (bytes.byteLength !== 120568) throw new Error("Invalid Narva sack geometry");
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const geometry = new BufferGeometry()
    .setAttribute("position", new BufferAttribute(new Float32Array(buffer, 0, 8556), 3))
    .setAttribute("normal", new BufferAttribute(new Float32Array(buffer, 34224, 8556), 3))
    .setAttribute("uv", new BufferAttribute(new Float32Array(buffer, 68448, 5704), 2))
    .setIndex(new BufferAttribute(new Uint16Array(buffer, 91264, 14652), 1))
    .rotateZ(-Math.PI / 2);
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  if (!bounds) throw new Error("Missing Narva sack bounds");
  const size = bounds.getSize(new Vector3());
  const center = bounds.getCenter(new Vector3());
  return geometry
    .translate(-center.x, -bounds.min.y, -center.z)
    .scale(1 / size.x, 1 / size.y, 1 / size.z);
}

function sandbag(
  kit: NarvaMesh,
  donor: BufferGeometry,
  length: number,
  height: number,
  depth: number,
  center: [number, number, number],
  turn: number,
  load: number,
) {
  const body = donor.clone().scale(length, height, depth);
  const positions = body.getAttribute("position");
  const phase = kit.next() * Math.PI * 2;
  const tint = 0.82 + kit.next() * 0.16;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const y = positions.getY(i) / height;
    const z = positions.getZ(i);
    // The scan's empty upper third becomes a compact folded closure; the filled belly
    // occupies most of the length, while its local crease topology remains intact.
    const along = x / length + 0.5;
    const lip = Math.max(0, (along - 0.65) / 0.35);
    const folded = lip * lip * (3 - 2 * lip);
    const filledX = (along <= 0.65 ? (along / 0.65) * 0.88 : 0.88 + lip * 0.12) - 0.5;
    const filledY = 0.5 + (y - 0.5) * (1 - folded * 0.65);
    const lower = 0.21;
    const upper = load > 0 ? 0.79 : 0.94;
    const settled = Math.min(1, Math.max(0, (filledY - lower) / (upper - lower)));
    positions.setXYZ(
      i,
      filledX * length,
      settled * height * (load > 0 ? 0.86 : 1),
      z * (1 - folded * 0.65) * (1 + load * 0.07 * Math.sin(y * Math.PI)),
    );
  }
  body.computeVertexNormals();
  const surface = body.toNonIndexed();
  body.dispose();
  const p = surface.getAttribute("position");
  const uv = surface.getAttribute("uv");
  const origin = new Vector3();
  const ab = new Vector3();
  const ac = new Vector3();
  for (let i = 0; i < p.count; i += 3) {
    origin.fromBufferAttribute(p, i);
    ab.fromBufferAttribute(p, i + 1).sub(origin);
    ac.fromBufferAttribute(p, i + 2).sub(origin);
    const face = ab.cross(ac);
    const nx = Math.abs(face.x);
    const ny = Math.abs(face.y);
    const nz = Math.abs(face.z);
    // One projection per triangle prevents interpolating incompatible vertex UV axes.
    for (let j = i; j < i + 3; j++) {
      const u = nx > ny && nx > nz ? p.getZ(j) : p.getX(j);
      const v = ny >= nx && ny >= nz ? p.getZ(j) : p.getY(j);
      uv.setXY(j, u / 0.269, v / 0.269);
    }
  }
  kit.add(
    "canvas",
    surface.rotateY(turn).translate(...center),
    0.269,
    (x, y, z) => {
      const damp = Math.max(0, 1 - (y - center[1]) / (height * 0.35));
      return tint - 0.12 * damp - 0.05 * (0.5 + 0.5 * Math.sin(x * 10 + z * 8 + phase));
    },
    true,
  );
}

export async function prop(
  kit: NarvaMesh,
  { width, height, depth }: INarvaDimensions,
  mode: string,
) {
  switch (mode) {
    case "barrier": {
      const vertices = [
        -depth / 2,
        0,
        -depth * 0.32,
        height * 0.29,
        -depth * 0.19,
        height,
        depth * 0.19,
        height,
        depth * 0.32,
        height * 0.29,
        depth / 2,
        0,
      ];
      const w = width / 2;
      const pts: number[] = [];
      for (let i = 0; i < 6; i++) {
        const j = ((i + 1) % 6) * 2;
        const [z, y] = vertices.slice(i * 2, i * 2 + 2) as [number, number];
        const [q, t] = vertices.slice(j, j + 2) as [number, number];
        pts.push(-w, y, z, w, y, z, w, t, q, -w, y, z, w, t, q, -w, t, q);
        if (i > 0 && i < 5)
          pts.push(-w, 0, -depth / 2, -w, y, z, -w, t, q, w, 0, -depth / 2, w, t, q, w, y, z);
      }
      kit.add("concrete", faces(pts, true));
      kit.anchor("left", [-w, 0, 0], -Math.PI / 2);
      kit.anchor("right", [w, 0, 0], Math.PI / 2);
      break;
    }
    case "sandbags": {
      sackDonor ??= loadSackGeometry().catch((error: unknown) => {
        sackDonor = undefined;
        throw error;
      });
      const donor = await sackDonor;
      const rows = Math.max(1, Math.round(height / 0.19));
      const sackHeight = height / (1 + (rows - 1) * 0.86);
      const lift = sackHeight * 0.86;
      for (let row = 0; row < rows; row++) {
        const count = Math.max(2, Math.round(width / 0.6) - (row % 2));
        const span = width / count;
        for (let i = 0; i < count; i++) {
          const x = ((i + 0.5) / count - 0.5) * width;
          const angle = (kit.next() - 0.5) * 0.16 + ((i + row) % 2) * Math.PI;
          const bagDepth = depth * (0.83 + kit.next() * 0.12);
          sandbag(
            kit,
            donor,
            span * 1.035,
            sackHeight,
            bagDepth,
            [x, row * lift, (kit.next() - 0.5) * depth * 0.11],
            angle,
            (rows - row - 1) / Math.max(1, rows - 1),
          );
        }
      }
      kit.anchor("left", [-width / 2, 0, 0], -Math.PI / 2);
      kit.anchor("right", [width / 2, 0, 0], Math.PI / 2);
      break;
    }
    case "pipe": {
      const outer = height / 2;
      const inner = outer - Math.min(0.115, outer * 0.16);
      const vertices: number[] = [];
      const sections = 32;
      for (let i = 0; i < sections; i++) {
        const a = (i * Math.PI * 2) / sections;
        const b = ((i + 1) * Math.PI * 2) / sections;
        const at = (r: number, phi: number, z: number) => [
          Math.cos(phi) * r,
          outer + Math.sin(phi) * r,
          z,
        ];
        const front = depth / 2;
        const rear = -front;
        const quad = (p: number[], q: number[], r: number[], s: number[]) =>
          vertices.push(...p, ...q, ...r, ...p, ...r, ...s);
        quad(at(outer, a, front), at(outer, a, rear), at(outer, b, rear), at(outer, b, front));
        quad(at(inner, b, front), at(inner, b, rear), at(inner, a, rear), at(inner, a, front));
        quad(at(outer, a, front), at(outer, b, front), at(inner, b, front), at(inner, a, front));
        quad(at(outer, b, rear), at(outer, a, rear), at(inner, a, rear), at(inner, b, rear));
      }
      kit.add("concrete", faces(vertices), 1.4);
      kit.anchor("pipe-front", [0, outer, depth / 2]);
      kit.anchor("pipe-rear", [0, outer, -depth / 2], Math.PI);
      break;
    }
    case "bollard":
      kit.cylinder("concrete", 0.19, 0.11, [0, 0.055, 0], 12);
      kit.cylinder("steel", 0.075, height, [0, height / 2, 0], 12);
      for (const y of [height * 0.52, height * 0.78])
        kit.cylinder("paint", 0.077, 0.095, [0, y, 0], 12);
      break;
    case "pallet":
    case "crate": {
      const pallet = mode === "pallet";
      const board = Math.min(0.092, height * 0.2);
      if (!pallet) {
        kit.box("wood", [width - 0.054, height - 0.054, depth - 0.054], [0, height / 2, 0]);
        for (const z of [-depth / 2, depth / 2]) {
          for (const x of [-width * 0.43, width * 0.43])
            kit.box("wood", [0.11, height, 0.046], [x, height / 2, z], 0, 0.7);
          kit.beam(
            "wood",
            [-width * 0.4, height * 0.16, z],
            [width * 0.4, height * 0.84, z],
            0.091,
          );
        }
      } else {
        for (let i = 0; i < 7; i++)
          kit.box(
            "wood",
            [width / 7 - 0.018, board, depth],
            [((i + 0.5) / 7 - 0.5) * width, height - board / 2, 0],
          );
        for (const x of [-width * 0.37, 0, width * 0.37])
          kit.box("wood", [0.11, height - board, depth], [x, (height - board) / 2, 0], 0, 0.78);
      }
      kit.anchor("top", [0, height, 0]);
      break;
    }
    case "drum":
      kit.cylinder("paint", width / 2, height, [0, height / 2, 0], 24);
      for (const y of [0.05, height * 0.35, height * 0.65, height - 0.05])
        kit.cylinder("rust", width / 2 + 0.019, 0.046, [0, y, 0], 24);
      kit.cylinder("steel", 0.035, 0.021, [width * 0.27, height + 0.005, 0], 10);
      kit.anchor("top", [0, height + 0.015, 0]);
      break;
    case "manhole":
    case "drain": {
      if (mode === "manhole") {
        kit.cylinder("rust", width / 2, 0.096, [0, -0.043, 0], 32);
        kit.cylinder("steel", width * 0.45, 0.014, [0, 0.012, 0], 32);
        for (let i = -4; i <= 4; i++)
          kit.box("rust", [0.02, 0.011, width * 0.61], [i * width * 0.06, 0.021, 0]);
      } else {
        kit.box("void", [width, 0.08, depth], [0, -0.04, 0]);
        for (let i = 0; i < 13; i++)
          kit.box(
            "steel",
            [width * 0.9, 0.035, depth / 24],
            [0, -0.011, ((i + 0.5) / 13 - 0.5) * depth],
          );
        for (const x of [-width * 0.47, width * 0.47])
          kit.box("rust", [0.04, 0.045, depth], [x, -0.009, 0]);
      }
      break;
    }
    case "rubble":
      rubble(kit, 0, 0, width, depth, 94);
      for (let i = 0; i < 13; i++) {
        const stone = new DodecahedronGeometry(0.29 + kit.next() * 0.4);
        kit.add(
          "aggregate",
          stone
            .scale(1.2, 0.65, 0.72)
            .rotateY(kit.next() * 6.3)
            .translate((kit.next() - 0.5) * width * 0.43, 0.28, (kit.next() - 0.5) * depth * 0.45),
          1.3,
        );
      }
      break;
    default:
      throw new Error(`Unknown Narva prop ${mode}`);
  }
}

export function streetscape(
  kit: NarvaMesh,
  { width, height, depth }: INarvaDimensions,
  mode: string,
) {
  if (mode === "container" || mode === "kiosk") {
    const container = mode === "container";
    const slot = container ? "paint" : "concrete";
    kit.box(slot, [width, height, depth - 0.05], [0, height / 2, 0]);
    kit.box("roof", [width + 0.07, 0.13, depth + 0.08], [0, height - 0.045, 0]);
    for (const side of [-1, 1]) {
      if (container) {
        const count = Math.ceil(depth / 0.29);
        for (let i = 0; i < count; i++)
          kit.box(
            "rust",
            [0.055, height * 0.85, 0.046],
            [(side * width) / 2, height / 2, depth * ((i + 0.5) / count - 0.5)],
          );
        for (const x of [0.18, 0.35])
          kit.box(
            "steel",
            [0.034, height * 0.83, 0.058],
            [side * width * x, height / 2, depth / 2],
          );
      } else {
        kit.box(
          "void",
          [width * 0.31, height * 0.59, 0.055],
          [side * width * 0.23, height * 0.46, depth / 2],
        );
        kit.box(
          "glass",
          [width * 0.286, height * 0.38, 0.03],
          [side * width * 0.23, height * 0.58, depth / 2 + 0.036],
        );
        kit.box(
          "paint",
          [width * 0.34, 0.095, 0.15],
          [side * width * 0.23, height * 0.38, depth / 2 + 0.07],
        );
      }
    }
    kit.anchor("front", [0, 0, depth / 2]);
    kit.anchor("top", [0, height + 0.02, 0]);
    return;
  }
  if (mode === "fence" || mode === "guardrail") {
    const guard = mode === "guardrail";
    const posts = Math.ceil(width / 2.15);
    for (let i = 0; i <= posts; i++) {
      const x = (i / posts - 0.5) * width;
      kit.box("steel", [0.078, height, 0.088], [x, height / 2, 0]);
      kit.box("concrete", [0.23, 0.092, 0.26], [x, 0.046, 0]);
    }
    if (guard) {
      const profile = new Shape();
      const ridge = [
        [0.03, -0.155],
        [0.07, -0.115],
        [0.015, -0.06],
        [0.06, 0],
        [0.015, 0.06],
        [0.07, 0.115],
        [0.03, 0.155],
      ] as const;
      for (const [index, [z, y]] of ridge.entries()) {
        if (index === 0) profile.moveTo(-z, y);
        else profile.lineTo(-z, y);
      }
      for (const [z, y] of [...ridge].reverse()) profile.lineTo(-z + 0.008, y);
      profile.closePath();
      kit.add(
        "steel",
        new ExtrudeGeometry(profile, { depth: width, bevelEnabled: false, steps: 1 })
          .rotateY(Math.PI / 2)
          .translate(-width / 2, height * 0.75, depth / 2),
      );
      for (let i = 0; i <= posts; i++) {
        const x = (i / posts - 0.5) * width;
        kit.box("steel", [0.09, 0.23, depth / 2], [x, height * 0.75, depth / 4]);
        for (const offset of [-0.065, 0.065])
          kit.add(
            "frame",
            new CylinderGeometry(0.014, 0.014, 0.012, 6)
              .rotateX(Math.PI / 2)
              .translate(x, height * 0.75 + offset, depth / 2 + 0.026),
          );
      }
    } else {
      for (const y of [height * 0.14, height * 0.9])
        kit.box("steel", [width, 0.042, 0.051], [0, y, 0]);
      const bars = Math.ceil(width / 0.16);
      for (let i = 0; i < bars; i++)
        kit.box(
          "steel",
          [0.022, height * 0.8, 0.027],
          [width * ((i + 0.5) / bars - 0.5), height * 0.5, 0],
        );
    }
    kit.anchor("left", [-width / 2, 0, 0], -Math.PI / 2);
    kit.anchor("right", [width / 2, 0, 0], Math.PI / 2);
    return;
  }
  if (mode === "crater") {
    for (let i = 0; i < 36; i++) {
      const turn = (i / 36) * Math.PI * 2;
      const ring = width * (0.34 + kit.next() * 0.047);
      const span = 0.31 + kit.next() * 0.52;
      const g = new DodecahedronGeometry(span).scale(1.5, 0.65, 0.8).rotateY(turn);
      kit.add(
        "ground",
        g.translate(Math.cos(turn) * ring, span * 0.17, (Math.sin(turn) * ring * depth) / width),
      );
    }
    rubble(kit, 0, 0, width, depth, 38);
    kit.anchor("center", [0, 0, 0]);
    return;
  }
  if (mode === "arch-obstacle") {
    for (const angle of [0, Math.PI / 3, (Math.PI * 2) / 3]) {
      const x = (Math.cos(angle) * width) / 2;
      const z = (Math.sin(angle) * width) / 2;
      kit.beam("rust", [-x, 0.095, -z], [x, height, z], 0.13, 0.09);
    }
    return;
  }
  const signal = mode === "traffic-signal";
  const fuel = mode === "fuel-sign";
  kit.cylinder("steel", fuel ? 0.12 : 0.049, height, [0, height / 2, 0], 12);
  kit.box("concrete", [0.23, 0.09, 0.22], [0, 0.045, 0]);
  for (const y of [height - 0.18, height - 0.63]) {
    kit.box("steel", [width * 0.62, 0.035, 0.12], [0, y, 0.025]);
    for (const side of [-1, 1])
      kit.add(
        "frame",
        new CylinderGeometry(0.011, 0.011, 0.012, 6)
          .rotateX(Math.PI / 2)
          .translate(side * width * 0.23, y, -0.04),
      );
  }
  if (signal) {
    kit.box("steel", [width, 0.77, 0.22], [0, height - 0.37, 0.14]);
    const lenses = ["signal-red", "signal-amber", "signal-green"] as const;
    for (const [i, lens] of lenses.entries()) {
      const y = height - 0.16 - i * 0.224;
      kit.add("void", new TorusGeometry(0.078, 0.009, 8, 32).translate(0, y, 0.266));
      kit.add(lens, new SphereGeometry(0.069, 24, 12).scale(1, 1, 0.23).translate(0, y, 0.264));
      // Open lower half keeps the lens visible below its formed sheet-metal visor.
      kit.add(
        "steel",
        new CylinderGeometry(0.083, 0.083, 0.14, 24, 1, true, Math.PI / 2, Math.PI)
          .rotateX(Math.PI / 2)
          .translate(0, y, 0.32),
      );
    }
  } else {
    const center = height - 0.31;
    kit.box("steel", [width, fuel ? 1.45 : width, 0.045], [0, center, 0.06]);
    kit.box("sign-blue", [width * 0.95, fuel ? 1.39 : width * 0.95, 0.012], [0, center, 0.09]);
    if (fuel) {
      kit.box("marking", [width * 0.78, 0.5, 0.008], [0, center + 0.28, 0.102]);
      kit.box("void", [width * 0.25, 0.29, 0.009], [-width * 0.09, center + 0.26, 0.112]);
      kit.box("marking", [width * 0.16, 0.085, 0.008], [-width * 0.09, center + 0.32, 0.123]);
      kit.box("void", [width * 0.35, 0.035, 0.01], [-width * 0.09, center + 0.105, 0.12]);
      kit.beam(
        "void",
        [width * 0.05, center + 0.32, 0.12],
        [width * 0.22, center + 0.24, 0.12],
        0.025,
      );
      kit.beam(
        "void",
        [width * 0.22, center + 0.24, 0.12],
        [width * 0.22, center + 0.12, 0.12],
        0.025,
      );
      for (const y of [-0.16, -0.3, -0.44]) {
        kit.box("void", [width * 0.78, 0.1, 0.008], [0, center + y, 0.103]);
        for (const x of [-0.23, 0, 0.23]) {
          kit.box("marking", [width * 0.105, 0.008, 0.007], [width * x, center + y - 0.025, 0.112]);
          kit.box("marking", [width * 0.105, 0.008, 0.007], [width * x, center + y + 0.025, 0.112]);
        }
      }
    } else {
      const face = new Shape()
        .moveTo(-width * 0.39, -width * 0.34)
        .lineTo(width * 0.39, -width * 0.34)
        .lineTo(0, width * 0.37)
        .closePath();
      kit.add(
        "marking",
        new ExtrudeGeometry(face, { depth: 0.003, bevelEnabled: false }).translate(
          0,
          center,
          0.104,
        ),
      );
      const z = 0.138;
      kit.add(
        "void",
        new SphereGeometry(width * 0.047, 12, 8)
          .scale(1, 1, 0.12)
          .translate(0, center + width * 0.16, z),
      );
      const limb = (from: [number, number], to: [number, number]) =>
        kit.beam(
          "void",
          [from[0] * width, center + from[1] * width, z],
          [to[0] * width, center + to[1] * width, z],
          width * 0.038,
          0.004,
        );
      limb([0, 0.1], [-0.035, -0.07]);
      limb([-0.015, 0.06], [-0.16, -0.025]);
      limb([-0.015, 0.06], [0.12, -0.015]);
      limb([-0.035, -0.07], [-0.16, -0.22]);
      limb([-0.035, -0.07], [0.115, -0.21]);
      for (const x of [-0.24, -0.12, 0, 0.12, 0.24])
        kit.box(
          "void",
          [width * 0.075, width * 0.025, 0.004],
          [width * x, center - width * 0.28, z],
        );
    }
  }
}

/** Owned CC-BY donor geometry with authored UV atlases, normalized into the same bake contract. */
export async function donorWreck(
  dimensions: INarvaDimensions,
  id: "car-wreck" | "truck-wreck",
  scanned: boolean,
  tint: string,
): Promise<Group> {
  const name = id === "car-wreck" ? "car" : "van";
  const bytes = await readNarvaInput(`narva-${name}-wreck.glb`);
  const loader = new GLTFLoader();
  // Replace the browser-only WebP image path with the package's existing Node decoder.
  loader.register((parser) => ({
    name: "EXT_texture_webp",
    async loadTexture(index: number) {
      const texture = parser.json.textures[index];
      const image =
        parser.json.images[texture.extensions?.EXT_texture_webp?.source ?? texture.source];
      if (image.bufferView === undefined)
        throw new Error(`Narva ${name}: donor image must be embedded`);
      const encoded = await parser.getDependency("bufferView", image.bufferView);
      const map = await staticKitTexture(
        Buffer.from(encoded),
        true,
        image.name ?? `${name}-${index}`,
      );
      map.flipY = false;
      return map;
    },
  }));
  const donor = (
    await loader.parseAsync(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      "",
    )
  ).scene;
  donor.updateMatrixWorld(true);
  const bounds = new Box3().setFromObject(donor);
  const size = bounds.getSize(new Vector3());
  const center = bounds.getCenter(new Vector3());
  if (Math.min(size.x, size.y, size.z) <= 0) throw new Error(`Narva ${name}: empty donor bounds`);
  const group = new Group();
  group.name = `narva-${id}`;
  donor.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    if (!(node.material instanceof MeshStandardMaterial))
      throw new Error(`Narva ${name}: expected one PBR material per primitive`);
    const geometry = node.geometry
      .clone()
      .applyMatrix4(node.matrixWorld)
      .translate(-center.x, -bounds.min.y, -center.z)
      .scale(dimensions.width / size.x, dimensions.height / size.y, dimensions.depth / size.z);
    const material = node.material.clone();
    material.name = "paint";
    material.color.multiply(new Color(tint));
    if (!scanned) material.map = null;
    const part = new StaticKitMesh<"paint">();
    part.add("paint", geometry);
    group.add(part.finish(node.name, { paint: material }));
  });
  group.userData = {
    units: "m",
    up: "+Y",
    front: "+Z",
    source: {
      author: "Oleg Verenko / CG Vision",
      license: "CC-BY-4.0",
      url: "https://www.fab.com/listings/ed740921-9f30-4444-8c8e-c55db80c7304",
      modifications:
        "Imported static geometry; embedded color atlases compressed to WebP; centered, grounded and dimensioned. Original normal and roughness maps were not recovered by import.",
    },
  };
  return group;
}

// A side profile extruded across the vehicle; bevels catch light on thin metal edges.
function vehicleProfile(
  kit: NarvaMesh,
  slot: NarvaSlot,
  points: [number, number][],
  width: number,
  x = 0,
) {
  const profile = new Shape();
  points.forEach(([z, y], i) => (i ? profile.lineTo(z, y) : profile.moveTo(z, y)));
  profile.closePath();
  const geometry = new ExtrudeGeometry(profile, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 1,
    steps: 1,
  })
    .rotateY(-Math.PI / 2)
    .translate(x + width / 2, 0, 0);
  kit.add(slot, geometry);
}

function trackedWreck(kit: NarvaMesh, { width: w, height: h, depth: d }: INarvaDimensions) {
  const r = h * 0.198;
  const end = d * 0.35;
  const annulus = (outer: number, inner: number, depth: number) => {
    const shape = new Shape();
    shape.absarc(0, 0, outer, 0, Math.PI * 2, false);
    const hole = new Shape();
    hole.absarc(0, 0, inner, 0, Math.PI * 2, true);
    shape.holes.push(hole);
    return new ExtrudeGeometry(shape, { depth, bevelEnabled: false, steps: 1, curveSegments: 16 });
  };
  for (const side of [-1, 1]) {
    const x = side * w * 0.41;
    for (let i = 0; i < 7; i++) {
      const z = -end + (2 * end * i) / 6;
      const sprocket = i === 0 || i === 6;
      wheel(kit, x, r, z, r * (sprocket ? 0.74 : 0.88), w * 0.105, sprocket ? "rust" : "rubber");
      const face = x + side * w * 0.055;
      kit.add(
        "paint",
        annulus(r * 0.7, r * 0.39, w * 0.012)
          .rotateY((side * Math.PI) / 2)
          .translate(face, r, z),
      );
      kit.add(
        "steel",
        new CylinderGeometry(r * 0.24, r * 0.3, w * 0.04, 16)
          .rotateZ(Math.PI / 2)
          .translate(face, r, z),
      );
      for (let bolt = 0; bolt < 8; bolt++) {
        const angle = (bolt * Math.PI) / 4;
        kit.add(
          "steel",
          new CylinderGeometry(r * 0.045, r * 0.045, w * 0.018, 6)
            .rotateZ(Math.PI / 2)
            .translate(
              face + side * w * 0.016,
              r + Math.sin(angle) * r * 0.52,
              z + Math.cos(angle) * r * 0.52,
            ),
        );
      }
      if (sprocket)
        for (let tooth = 0; tooth < 14; tooth++) {
          const angle = (tooth * Math.PI) / 7;
          kit.add(
            "steel",
            new BoxGeometry(w * 0.1, r * 0.17, r * 0.16)
              .rotateX(angle)
              .translate(x, r + Math.cos(angle) * r * 0.79, z + Math.sin(angle) * r * 0.79),
          );
        }
      kit.beam("steel", [x * 0.75, r * 1.6, z - r * 0.35], [x, r, z], r * 0.14);
    }
    // Closed capsule path: upper/lower runs and circular wrap on both sprockets.
    for (const top of [-1, 1])
      for (let i = 0; i < 24; i++) {
        const z = -end + (i + 0.5) * ((end * 2) / 24);
        // One missing upper shoe and a loose sagging shoe expose the damaged running gear.
        if (side === -1 && top === 1 && i === 18) continue;
        kit.box("rust", [w * 0.16, r * 0.12, ((end * 2) / 24) * 0.95], [x, r + top * r * 0.98, z]);
      }
    for (const direction of [-1, 1])
      for (let i = 0; i <= 10; i++) {
        const angle = -Math.PI / 2 + (i * Math.PI) / 10;
        kit.add(
          "rust",
          new BoxGeometry(w * 0.16, r * 0.12, r * 0.3)
            .rotateX(-direction * angle + Math.PI / 2)
            .translate(x, r + Math.sin(angle) * r, direction * (end + Math.cos(angle) * r)),
          2,
        );
      }
    for (let panel = 0; panel < 4; panel++) {
      const z = -d * 0.31 + panel * d * 0.14;
      kit.box(
        "paint",
        [w * 0.19, 0.045, d * 0.135],
        [x, r * 2.12, z],
        side * (panel === 3 ? 0.11 : 0.025),
      );
      kit.beam("steel", [side * w * 0.33, h * 0.44, z], [side * w * 0.49, r * 2.1, z], 0.035);
    }
  }
  // Exposed deck seam and turret bearing separate the upper assembly from the hull.
  kit.cylinder("steel", w * 0.27, h * 0.045, [0, h * 0.649, -d * 0.025]);
  vehicleProfile(
    kit,
    "paint",
    [
      [-d * 0.43, h * 0.34],
      [-d * 0.36, h * 0.63],
      [d * 0.23, h * 0.63],
      [d * 0.45, h * 0.39],
      [d * 0.37, h * 0.28],
    ],
    w * 0.69,
  );
  vehicleProfile(
    kit,
    "paint",
    [
      [-d * 0.22, h * 0.66],
      [-d * 0.14, h * 0.86],
      [d * 0.1, h * 0.83],
      [d * 0.19, h * 0.67],
    ],
    w * 0.56,
  );
  for (const side of [-1, 1]) {
    kit.beam(
      "rust",
      [side * w * 0.347, h * 0.63, -d * 0.35],
      [side * w * 0.347, h * 0.63, d * 0.23],
      0.025,
    );
    for (let panel = 0; panel < 3; panel++) {
      kit.box(
        "paint",
        [0.035, h * 0.16, d * 0.16],
        [side * w * 0.35, h * 0.51, -d * 0.23 + panel * d * 0.18],
      );
    }
    kit.add(
      "steel",
      new BoxGeometry(w * 0.14, 0.065, d * 0.1)
        .rotateX(0.39)
        .translate(side * w * 0.19, h * 0.56, d * 0.3),
    );
    kit.add(
      "paint",
      new BoxGeometry(w * 0.13, 0.045, d * 0.09)
        .rotateX(0.39)
        .translate(side * w * 0.19, h * 0.578, d * 0.3),
    );
    kit.box("steel", [w * 0.085, 0.055, 0.08], [side * w * 0.19, h * 0.62, d * 0.26]);
    kit.box("void", [w * 0.06, 0.028, 0.012], [side * w * 0.19, h * 0.625, d * 0.268]);
  }
  kit.box("paint", [w * 0.25, h * 0.13, d * 0.08], [0, h * 0.73, d * 0.16]);
  // A thick coaming and a hinged lid replace the rounded decorative hatch ring.
  kit.add(
    "steel",
    annulus(w * 0.135, w * 0.108, h * 0.035)
      .rotateX(Math.PI / 2)
      .translate(-w * 0.08, h * 0.9, -d * 0.06),
    0.7,
  );
  kit.cylinder("void", w * 0.1, 0.018, [-w * 0.08, h * 0.855, -d * 0.06]);
  kit.box("steel", [w * 0.18, 0.06, 0.08], [-w * 0.08, h * 0.88, -d * 0.135]);
  kit.add(
    "paint",
    new CylinderGeometry(w * 0.13, w * 0.13, 0.04, 20)
      .rotateX(0.95)
      .translate(-w * 0.08, h * 0.95, -d * 0.17),
    1,
  );
  kit.add("steel", annulus(w * 0.045, w * 0.034, d * 0.25).translate(0, h * 0.73, d * 0.145), 0.7);
  kit.add(
    "void",
    new CylinderGeometry(w * 0.035, w * 0.035, 0.012, 12)
      .rotateX(Math.PI / 2)
      .translate(0, h * 0.73, d * 0.33),
    0.7,
  );
  for (let i = 0; i < 9; i++)
    kit.box("void", [w * 0.43, 0.018, 0.045], [0, h * 0.638, -d * 0.34 + i * d * 0.012]);
  kit.box("rust", [w * 0.16, 0.06, d * 0.16], [-w * 0.43, 0.07, d * 0.33], -0.21);
}

export function wreck(kit: NarvaMesh, dimensions: INarvaDimensions, mode: string) {
  if (mode !== "tracked-wreck") throw new Error(`Narva procedural wreck: unsupported ${mode}`);
  trackedWreck(kit, dimensions);
}

export function winterBirch(kit: NarvaMesh, height: number) {
  const preset = Arbor.PRESETS.birch;
  if (!preset) throw new Error("Arbor silver birch preset missing");
  const tree = Arbor.generate(
    { ...preset, height: [height, height] },
    { seed: Math.floor(kit.next() * 0xffffffff), lod: 2 },
  );
  const bark = new BufferGeometry()
    .setAttribute("position", new BufferAttribute(tree.bark.position, 3))
    .setAttribute("normal", new BufferAttribute(tree.bark.normal, 3))
    .setAttribute("uv", new BufferAttribute(tree.bark.uv, 2))
    .setIndex(new BufferAttribute(tree.bark.index, 1));
  kit.add("birch", bark, 1, 0.97, true);
}
