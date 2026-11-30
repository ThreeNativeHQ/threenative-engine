import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  type Group,
  LatheGeometry,
  Shape,
  SphereGeometry,
  Vector2,
} from "three";
import {
  type IReferenceDimensions,
  type ReferenceSlot,
  finishReferenceKit,
  referenceAnchor,
} from "./desert-reference-materials.js";
import { StaticKitMesh, type XYZ } from "./static-kit-mesh.js";

export const fortificationIds = ["rampart", "watchtower", "gatehouse", "glazed-dome"] as const;
export type FortificationId = (typeof fortificationIds)[number];

type Kit = StaticKitMesh<ReferenceSlot>;
type XY = [x: number, y: number];
type Stone = "masonry" | "sandstone";
const tau = 2 * Math.PI;

function stoneUV(shape: BufferGeometry, offset = 0): BufferGeometry {
  const { position, normal, uv } = shape.attributes;
  if (!position || !normal || !uv)
    throw new Error("Fortification stone requires textured geometry");
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const nx = Math.abs(normal.getX(i));
    const ny = Math.abs(normal.getY(i));
    const nz = Math.abs(normal.getZ(i));
    const u = nx > nz && nx > ny ? z : x;
    const v = ny > nx && ny > nz ? z : y;
    uv.setXY(i, u * 0.48 + offset, v * 0.48 + offset * 0.73);
  }
  return shape;
}

function stone(kit: Kit, slot: Stone, size: XYZ, center: XYZ, turn = 0, bevel = 0) {
  const [width, height, depth] = size;
  const edge = Math.min(bevel, Math.min(...size) * 0.4);
  let box: BufferGeometry;
  if (edge) {
    const x = width / 2 - edge;
    const y = height / 2 - edge;
    const shape = new Shape([
      new Vector2(-x, -y),
      new Vector2(x, -y),
      new Vector2(x, y),
      new Vector2(-x, y),
    ]);
    box = new ExtrudeGeometry(shape, {
      depth: depth - 2 * edge,
      bevelSize: edge,
      bevelThickness: edge,
      bevelSegments: 1,
    }).translate(0, 0, edge - depth / 2);
  } else {
    box = new BoxGeometry(...size);
  }
  const offset = Math.sin(center[0] * 6.1 + center[1] * 9.3 + center[2] * 3.7);
  kit.add(
    slot,
    stoneUV(box, offset)
      .translate(...center)
      .rotateY(turn),
  );
}

function course(
  kit: Kit,
  left: number,
  right: number,
  y: number,
  lift: number,
  z: number,
  row: number,
  turn = 0,
) {
  for (let start = left, i = 0; start < right - 0.07; i++) {
    const run = i === 0 && row % 2 === 1 ? 0.35 : 0.64 + 0.18 * Math.sin(i * 8.17 + row * 5.79);
    const end = right - start - run < 0.17 ? right : start + run;
    const relief = 0.075 + 0.026 * Math.cos(row * 4.72 + i * 17.15);
    stone(
      kit,
      "masonry",
      [end - start - 0.016, lift - 0.019, relief],
      [(start + end) / 2, y, z + relief / 2],
      turn,
      0.019,
    );
    start = end;
  }
}

function merlons(kit: Kit, width: number, crest: number, height: number, depth: number, z = 0) {
  const count = Math.max(3, Math.round(width / 0.8));
  const pitch = width / count;
  for (let i = 0; i < count; i++) {
    const x = (i + 0.5) * pitch - width / 2;
    stone(
      kit,
      "masonry",
      [pitch * 0.56, height - 0.075, depth],
      [x, crest + (height - 0.075) / 2, z],
      0,
      0.026,
    );
    stone(
      kit,
      "sandstone",
      [pitch * 0.65, 0.075, depth + 0.04],
      [x, crest + height - 0.0375, z],
      0,
      0.022,
    );
  }
}

function rampart(kit: Kit, { width, height, depth }: IReferenceDimensions) {
  const merlon = Math.min(0.57, height * 0.14);
  const crest = height - merlon;
  const body = depth - 0.21;
  stone(kit, "masonry", [width, crest - 0.14, body], [0, (crest - 0.14) / 2, 0]);
  stone(kit, "sandstone", [width, 0.21, depth - 0.05], [0, 0.105, 0], 0, 0.032);
  stone(kit, "sandstone", [width, 0.15, depth], [0, crest - 0.075, 0], 0, 0.026);
  const rows = Math.ceil((crest - 0.33) / 0.36);
  const lift = (crest - 0.36) / rows;
  for (const turn of [0, Math.PI]) {
    for (let row = 0; row < rows; row++) {
      course(
        kit,
        -width / 2,
        width / 2,
        0.205 + (row + 0.5) * lift,
        lift,
        body / 2 - 0.015,
        row,
        turn,
      );
    }
  }
  merlons(kit, width, crest, merlon, depth - 0.14);
}

const octagon = Math.PI / 8;

function stoneRing(kit: Kit, size: number, height: number, y: number, slot: Stone, segments = 8) {
  const radius = size / (2 * Math.cos(Math.PI / segments));
  const cylinder = new CylinderGeometry(radius, radius, height, segments);
  kit.add(
    slot,
    stoneUV(cylinder)
      .rotateY(Math.PI / segments)
      .translate(0, y, 0),
  );
}

function tower(kit: Kit, { width, height }: IReferenceDimensions): number {
  const roof = height - 1.29;
  const crown = height - 0.53;
  const edge = width / 2;
  const body = edge - 0.15;
  const flank = body * Math.tan(octagon);
  const rows = Math.round((roof - 0.48) / 0.36);
  const lift = (roof - 0.48) / rows;
  const slit = Math.floor(rows * 0.69);
  stoneRing(kit, body * 2 - 0.04, roof, roof / 2, "masonry");
  stoneRing(kit, width, 0.23, 0.115, "sandstone");
  stoneRing(kit, width - 0.08, 0.25, 0.355, "masonry");
  stoneRing(kit, width, 0.14, roof - 0.07, "sandstone");
  const sill = 0.48 + slit * lift;
  const slitHeight = lift * 2;
  for (let face = 0; face < 8; face++) {
    const turn = (face * Math.PI) / 4;
    for (let row = 0; row < rows; row++) {
      const y = 0.48 + (row + 0.5) * lift;
      if (row === slit || row === slit + 1) {
        course(kit, -flank, -0.082, y, lift, body - 0.032, row, turn);
        course(kit, 0.082, flank, y, lift, body - 0.032, row, turn);
      } else {
        course(kit, -flank, flank, y, lift, body - 0.032, row, turn);
      }
    }
    kit.add(
      "iron",
      new BoxGeometry(0.17, slitHeight, 0.024)
        .translate(0, sill + slitHeight / 2, body - 0.014)
        .rotateY(turn),
    );
    for (const y of [sill, sill + slitHeight]) {
      stone(kit, "sandstone", [0.29, 0.085, 0.12], [0, y, body], turn, 0.022);
    }
    const parapet = crown - roof;
    stone(
      kit,
      "masonry",
      [2 * flank + 0.14, parapet - 0.11, 0.29],
      [0, roof + (parapet - 0.11) / 2, edge - 0.18],
      turn,
    );
    stone(
      kit,
      "sandstone",
      [2 * flank + 0.17, 0.11, 0.33],
      [0, crown - 0.055, edge - 0.175],
      turn,
      0.025,
    );
    const count = Math.max(2, Math.round((flank * 2) / 0.85));
    for (let i = 0; i < count; i++) {
      const x = ((i + 0.5) / count - 0.5) * 2 * flank;
      const span = (1.2 * flank) / count;
      stone(kit, "masonry", [span, 0.45, 0.31], [x, crown + 0.225, edge - 0.18], turn, 0.027);
      stone(
        kit,
        "sandstone",
        [span + 0.06, 0.08, 0.36],
        [x, height - 0.04, edge - 0.18],
        turn,
        0.022,
      );
    }
  }
  stone(kit, "sandstone", [1.45, 0.15, 1.1], [0, roof + 0.075, -0.58], 0, 0.026);
  for (let i = 0; i < 5; i++) {
    kit.block("wood", [0.248, 0.075, 0.91], [(i - 2) * 0.26, roof + 0.16, -0.58], 0.018);
  }
  for (const z of [-0.85, -0.3]) {
    kit.block("iron", [1.31, 0.026, 0.052], [0, roof + 0.202, z], 0);
  }
  return roof;
}

function stonePolygon(kit: Kit, slot: Stone, points: readonly XY[], depth: number, z = 0) {
  const shape = new Shape(points.map(([x, y]) => new Vector2(x, y)));
  const geometry = new ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  kit.add(slot, stoneUV(geometry).translate(0, 0, z - depth / 2));
}

function gatehouse(kit: Kit, { width, height, depth, opening }: IReferenceDimensions) {
  const radius = opening / 2;
  const shoulders = (width - opening) / 2;
  const merlon = Math.min(0.59, height * 0.09);
  const crest = height - merlon;
  const rise = Math.min(radius * 0.94, crest - 3.42);
  const spring = Math.min(crest - rise - 0.62, Math.max(2.8, 0.46 * height));
  const trim = Math.min(0.36, shoulders * 0.38);
  const voussoirs = 15;
  const archPoint = (i: number, setback = 0): XY => {
    const angle = Math.PI * (1 - i / voussoirs);
    return [(radius + setback) * Math.cos(angle), spring + (rise + setback) * Math.sin(angle)];
  };
  const arch = Array.from({ length: voussoirs + 1 }, (_, i) => archPoint(i));
  const body = depth - 0.25;
  stonePolygon(
    kit,
    "masonry",
    [
      [-width / 2, crest],
      [-width / 2, 0],
      [-radius, 0],
      ...arch,
      [radius, 0],
      [width / 2, 0],
      [width / 2, crest],
    ],
    body,
  );
  stone(kit, "sandstone", [width, 0.15, depth], [0, crest - 0.075, 0], 0, 0.025);
  const courseCount = Math.ceil((crest - 0.17) / 0.36);
  const lift = (crest - 0.17) / courseCount;
  for (const sign of [1, -1]) {
    const turn = ((1 - sign) * Math.PI) / 2;
    const z = body / 2 - 0.02;
    for (let row = 0; row < courseCount; row++) {
      const bottom = row * lift;
      const y = bottom + lift / 2;
      if (bottom > spring + rise + trim) {
        course(kit, -width / 2, width / 2, y, lift, z, row, turn);
      } else {
        const a = Math.max(0, (bottom - spring) / (rise + trim));
        const cut = (radius + trim) * Math.sqrt(Math.max(0, 1 - a * a));
        course(kit, -width / 2, -cut, y, lift, z, row, turn);
        course(kit, cut, width / 2, y, lift, z, row, turn);
      }
    }
    for (let i = 0; i < voussoirs; i++) {
      const border = i === Math.floor(voussoirs / 2) ? trim + 0.037 : trim;
      stonePolygon(
        kit,
        "sandstone",
        [
          archPoint(i + 0.022),
          archPoint(i + 0.022, border),
          archPoint(i + 0.978, border),
          archPoint(i + 0.978),
        ],
        0.144,
        sign * (depth / 2 - 0.072),
      );
    }
    const posts = Math.ceil(spring / 0.37);
    for (const side of [-1, 1]) {
      for (let row = 0; row < posts; row++) {
        const step = spring / posts;
        stone(
          kit,
          "sandstone",
          [trim, step - 0.012, 0.162],
          [side * (radius + trim / 2), (row + 0.5) * step, depth / 2 - 0.081],
          turn,
          0.019,
        );
      }
      const pilaster = radius + trim + (shoulders - trim) * 0.47;
      const footing = Math.min(0.51, (shoulders - trim) * 0.63);
      const pilasterTop = spring + rise + trim + 0.042;
      stone(
        kit,
        "sandstone",
        [footing * 0.76, pilasterTop - 0.25, 0.16],
        [side * pilaster, pilasterTop / 2, depth / 2 - 0.083],
        turn,
        0.025,
      );
      for (const y of [0.115, pilasterTop - 0.08]) {
        stone(
          kit,
          "sandstone",
          [footing, 0.15, 0.2],
          [side * pilaster, y, depth / 2 - 0.1],
          turn,
          0.025,
        );
      }
    }
  }
  merlons(kit, width, crest, merlon, 0.35, depth / 2 - 0.2);
  merlons(kit, width, crest, merlon, 0.35, 0.2 - depth / 2);
}

function dome(kit: Kit, { width, height }: IReferenceDimensions) {
  const radius = width / 2;
  const drum = height * 0.22;
  const finial = height * 0.17;
  const rise = height - drum - finial;
  const flank = radius * 0.94;
  const segments = 16;
  stoneRing(kit, width, drum * 0.16, drum * 0.08, "sandstone", segments);
  stoneRing(kit, width * 0.965, drum * 0.86, drum * 0.5, "masonry", segments);
  stoneRing(kit, width, drum * 0.15, drum * 0.925, "sandstone", segments);
  for (let face = 0; face < segments; face += 2) {
    const turn = (face * tau) / segments;
    const slitWidth = Math.min(0.16 * radius, 0.23);
    kit.add(
      "iron",
      new BoxGeometry(slitWidth, drum * 0.49, 0.059)
        .translate(0, drum * 0.51, radius * 0.965 - 0.01)
        .rotateY(turn),
    );
    for (const y of [0.23 * drum, 0.78 * drum]) {
      stone(
        kit,
        "sandstone",
        [slitWidth + 0.11, 0.055, radius * 0.08],
        [0, y, radius * 0.95],
        turn,
        0.019,
      );
    }
  }
  const shoulder = Array.from({ length: 33 }, (_, i) => {
    const lat = (i * Math.PI) / 64;
    return new Vector2(flank * Math.cos(lat), drum + rise * Math.sin(lat));
  });
  kit.add("tile", new LatheGeometry(shoulder, 128));
  const vertices: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  function point(theta: number, lat: number, offset: number) {
    const x = Math.cos(lat) * Math.sin(theta);
    const y = Math.sin(lat);
    const z = Math.cos(lat) * Math.cos(theta);
    const normal = Math.hypot(x / flank, y / rise, z / flank);
    vertices.push((flank + offset) * x, drum + (rise + offset) * y, (flank + offset) * z);
    normals.push(x / flank / normal, y / rise / normal, z / flank / normal);
    uvs.push(theta / tau, (2 * lat) / Math.PI);
  }
  function ribbon(
    theta: number,
    lat: number,
    endTheta: number,
    endLat: number,
    halfWidth: number,
    offset: number,
  ) {
    point(theta - halfWidth, lat, offset);
    point(theta + halfWidth, lat, offset);
    point(endTheta - halfWidth, endLat, offset);
    point(endTheta - halfWidth, endLat, offset);
    point(theta + halfWidth, lat, offset);
    point(endTheta + halfWidth, endLat, offset);
  }
  const columns = 24;
  const patternHeight = 1.31;
  for (const slope of [-1, 1]) {
    for (let i = 0; i < columns; i++) {
      const theta = (i * tau) / columns;
      for (let row = 0; row < 40; row++) {
        const a = row / 40;
        const b = (row + 1) / 40;
        ribbon(
          theta + a * slope,
          0.11 + a * patternHeight,
          theta + b * slope,
          0.11 + b * patternHeight,
          0.011,
          0.004 + slope * 0.001,
        );
      }
    }
  }
  const pattern = new BufferGeometry();
  pattern.setAttribute("position", new Float32BufferAttribute(vertices, 3));
  pattern.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  pattern.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  kit.add("tile-trim", pattern);
  for (const lat of [0.034, 0.09, 1.425]) {
    const band = [lat - 0.009, lat + 0.009].map(
      (angle) =>
        new Vector2((flank + 0.012) * Math.cos(angle), drum + (rise + 0.012) * Math.sin(angle)),
    );
    kit.add("tile-trim", new LatheGeometry(band, 128));
  }
  const crown = drum + rise;
  kit.add(
    "bronze",
    new CylinderGeometry(radius * 0.026, radius * 0.075, finial * 0.22, 16).translate(
      0,
      crown + finial * 0.07,
      0,
    ),
  );
  kit.add(
    "bronze",
    new CylinderGeometry(radius * 0.0045, radius * 0.016, finial * 0.84, 12).translate(
      0,
      crown + finial * 0.54,
      0,
    ),
  );
  for (const t of [0.26, 0.52, 0.78]) {
    const ball = finial * (0.185 - t * 0.12);
    kit.add("bronze", new SphereGeometry(ball, 12, 8).translate(0, crown + finial * t, 0));
  }
  kit.add(
    "bronze",
    new SphereGeometry(finial * 0.04, 10, 6).translate(0, height - finial * 0.04, 0),
  );
}

export async function buildFortification(
  id: FortificationId,
  dimensions: IReferenceDimensions,
  solid: boolean,
): Promise<Group> {
  const kit = new StaticKitMesh<ReferenceSlot>();
  const stoneSlots = ["masonry", "sandstone"] as const;
  if (id === "watchtower") {
    const roof = tower(kit, dimensions);
    const group = await finishReferenceKit(id, kit, [...stoneSlots, "wood", "iron"], solid);
    referenceAnchor(group, "roof-surface", [0, roof, 0]);
    return group;
  }
  if (id === "glazed-dome") {
    dome(kit, dimensions);
    const group = await finishReferenceKit(
      id,
      kit,
      [...stoneSlots, "iron", "tile", "tile-trim", "bronze"],
      solid,
    );
    referenceAnchor(group, "roof-mount", [0, 0, 0]);
    return group;
  }
  if (id === "rampart") rampart(kit, dimensions);
  else gatehouse(kit, dimensions);
  const group = await finishReferenceKit(id, kit, stoneSlots, solid);
  referenceAnchor(group, "snap-left", [-dimensions.width / 2, 0, 0], -Math.PI / 2);
  referenceAnchor(group, "snap-right", [dimensions.width / 2, 0, 0], Math.PI / 2);
  if (id === "gatehouse") {
    referenceAnchor(group, "snap-front", [0, 0, dimensions.depth / 2]);
    referenceAnchor(group, "snap-back", [0, 0, -dimensions.depth / 2], Math.PI);
  }
  return group;
}
