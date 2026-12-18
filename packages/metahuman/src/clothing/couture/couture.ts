import { Quaternion, Vector3 } from "three";
import { normals, smooth } from "../../dna/mesh.js";
import { MetaHumanAssetError } from "../../errors.js";
import { cutBuilder, cutSuntunic, trainGuide } from "./couture-cut.js";
import { type ICoutureLayer, type ICoutureSurface, validateSurface } from "./layer-light.js";
import { type IWrapGeometry, type IWrapPhysics, shawlSolve } from "./shawl-solve.js";
import { drapeShawl, fitShawlLayout } from "./shawl.js";
import { supportField } from "./support-field.js";
import { veilProfile } from "./veil-fit.js";
import { wrapInertia } from "./wrap-inertia.js";

export type CoutureSlot =
  | "bodice"
  | "shorts"
  | "peplum"
  | "pleat"
  | "cascade"
  | "belt"
  | "veil"
  | "mantle"
  | "wrap"
  | "lining"
  | "hood"
  | "train"
  | "chiffon"
  | "gold"
  | "sunstone";

export interface ICoutureMaterial {
  readonly color?: string | number;
  readonly roughness?: number;
  readonly metalness?: number;
  readonly opacity?: number;
  readonly maps?: Readonly<Record<string, string>>;
}

export interface ICoutureGroup {
  readonly slot: CoutureSlot;
  readonly start: number;
  readonly count: number;
}

export interface ICoutureMesh extends ICoutureSurface {
  readonly uv: Float32Array;
  readonly normals: Float32Array;
  readonly groups: readonly ICoutureGroup[];
  readonly materials: Readonly<Partial<Record<CoutureSlot, ICoutureMaterial>>>;
}

export interface ICouturePose {
  /** Posed skin points and joint anchors in the same metre frame. Rotations are deltas from rest. */
  readonly positions: Float32Array;
  readonly head: Vector3;
  readonly spine: Vector3;
  readonly pelvis: Vector3;
  readonly headRotation?: Quaternion;
  readonly spineRotation?: Quaternion;
  readonly pelvisRotation?: Quaternion;
}

/** Neutral body triangles and anchors in metres. */
export interface ICoutureBody
  extends Pick<ICouturePose, "head" | "spine" | "pelvis">,
    ICoutureSurface {}

interface ICoutureTrim {
  readonly pipingRadius?: number;
  readonly medallionRadius?: number;
  readonly materials?: Readonly<Partial<Record<CoutureSlot, ICoutureMaterial>>>;
}

export interface ISuntunicOptions extends ICoutureTrim {
  readonly bodiceHeight?: number;
  readonly shortsLength?: number;
  readonly peplumDrop?: number;
  readonly cascadeDrop?: number;
  readonly flare?: number;
}

export interface ISunveilOptions extends ICoutureTrim {
  readonly longWrap?: boolean;
  /** Straight-grain length and width in metres. */
  readonly length?: number;
  readonly width?: number;
  /** Face lift and suspended train dimensions in metres. */
  readonly veilHeight?: number;
  readonly trainDrop?: number;
  readonly trainFlare?: number;
  readonly physics?: Readonly<Partial<IWrapPhysics>>;
}

export interface ISunveil {
  readonly mesh: ICoutureMesh;
  /** Advance the wrap. A zero or discontinuous timestep settles a fresh pose. */
  update(pose: ICouturePose, dt: number, layers?: readonly ICoutureLayer[]): { maxStrain: number };
}

const identity = new Quaternion();

function dimension(name: string, value: number, lo: number, hi: number) {
  if (!Number.isFinite(value) || value < lo || value > hi) {
    throw new MetaHumanAssetError("TN_MH_BAD_DOMAIN", `${name} must be in [${lo}, ${hi}]`);
  }
  return value;
}

function validateMaterials(materials: ICoutureTrim["materials"]) {
  if (!materials) return {};
  for (const finish of Object.values(materials)) {
    if (!finish) continue;
    for (const key of ["roughness", "metalness", "opacity"] as const) {
      if (finish[key] !== undefined) dimension(key, finish[key], 0, 1);
    }
  }
  return materials;
}

function validatePose(pose: ICouturePose) {
  for (const v of [pose.head, pose.spine, pose.pelvis]) {
    if (![v.x, v.y, v.z].every(Number.isFinite)) {
      throw new MetaHumanAssetError("TN_MH_NON_FINITE", "Couture joint position must be finite");
    }
  }
  for (const q of [pose.headRotation, pose.spineRotation, pose.pelvisRotation]) {
    if (q && !(Math.abs(q.lengthSq() - 1) < 0.001)) {
      throw new MetaHumanAssetError(
        "TN_MH_BAD_DOMAIN",
        "Couture joint rotation must be a unit quaternion",
      );
    }
  }
  if (
    pose.positions.length % 3 ||
    !pose.positions.length ||
    !pose.positions.every(Number.isFinite)
  ) {
    throw new MetaHumanAssetError("TN_MH_SCHEMA", "Expected finite posed skin points");
  }
}

function bodyScale(body: ICoutureBody) {
  validateSurface(body);
  validatePose(body);
  return (
    dimension("head-to-pelvis distance in metres", body.head.y - body.pelvis.y, 0.2, 1.2) / 0.59
  );
}

export function createSuntunic(body: ICoutureBody, options: ISuntunicOptions = {}): ICoutureMesh {
  const scale = bodyScale(body);
  return cutSuntunic(
    body,
    scale,
    dimension("bodiceHeight", options.bodiceHeight ?? 0.294 * scale, 0.07, 0.6),
    dimension("shortsLength", options.shortsLength ?? 0.336 * scale, 0.07, 0.7),
    dimension("peplumDrop", options.peplumDrop ?? 0.257 * scale, 0.07, 0.65),
    dimension("cascadeDrop", options.cascadeDrop ?? 0.204 * scale, 0.06, 0.7),
    dimension("flare", options.flare ?? 0.095, 0.02, 0.35),
    dimension("pipingRadius", options.pipingRadius ?? 0.00165 * scale, 0.0004, 0.008),
    dimension("medallionRadius", options.medallionRadius ?? 0.02 * scale, 0.004, 0.065),
    validateMaterials(options.materials),
  );
}

export function createSunveil(body: ICoutureBody, options: ISunveilOptions = {}): ISunveil {
  const scale = bodyScale(body);
  const mm = scale * 0.001;
  const length = dimension(
    "length",
    options.length ?? (options.longWrap !== false ? 4.4 : 1.86) * scale,
    0.3,
    12,
  );
  const width = dimension(
    "width",
    options.width ?? (options.longWrap !== false ? 0.9 : 0.52) * scale,
    0.15,
    3,
  );
  const height = dimension("veilHeight", options.veilHeight ?? 0.05 * scale, 0, 0.3) / mm;
  const trainDrop = dimension("trainDrop", options.trainDrop ?? 0.837 * scale, 0.2, 1.8);
  const trainFlare = dimension("trainFlare", options.trainFlare ?? 1, 0.4, 2);
  const piping =
    dimension("pipingRadius", options.pipingRadius ?? 0.00144 * scale, 0.0004, 0.008) / mm;
  const medallion =
    dimension("medallionRadius", options.medallionRadius ?? 0.0171 * scale, 0.004, 0.065) / mm;
  const physics: IWrapPhysics = {
    bend: 35,
    weight: 92,
    damping: 22,
    warp: 72,
    weft: 58,
    shear: 45,
    thickness: 1,
    friction: 7,
    selfCollision: true,
    ...options.physics,
  };
  for (const name of ["bend", "damping", "warp", "weft", "shear", "friction"] as const) {
    dimension(name, physics[name], 0, 100);
  }
  dimension("weight", physics.weight, 10, 500);
  dimension("thickness", physics.thickness, 0.1, 10);
  if (typeof physics.selfCollision !== "boolean") {
    throw new MetaHumanAssetError("TN_MH_SCHEMA", "selfCollision must be a boolean");
  }

  const cut = cutBuilder();
  const { sample, end } = drapeShawl(veilProfile(body, scale), height);
  const courses = options.longWrap === false ? 20 : end;
  const w = courses * 4;
  const h = 24;
  const grain = fitShawlLayout(sample, courses, w, h, length, width, mm);
  cut.panel(
    w,
    h,
    grain.guide,
    (u, v) => {
      const t = u * grain.stations;
      const across = v * grain.cross;
      return t >= 25
        ? across < 0.625
          ? "veil"
          : "mantle"
        : t >= 18
          ? "mantle"
          : t < 2 || t >= 10
            ? "wrap"
            : across < 0.042
              ? "lining"
              : "hood";
    },
    grain,
  );
  const selvage = cut.count();
  const firstTrim = 1 / grain.stations;
  cut.cord((u) => grain.guide(firstTrim + u * (1 - firstTrim), 1), piping, w);
  const welt = cut.count();
  cut.cord((u) => grain.guide(1, 1 - u), piping * 0.83, h);
  const wrap: IWrapGeometry = {
    start: 0,
    end: cut.count(),
    w,
    h,
    cols: courses * 2,
    rows: 12,
    trim: [
      {
        start: selvage,
        spans: w,
        ring: 7,
        edge: (t) => [w * (firstTrim + (1 - firstTrim) * t), h],
      },
      { start: welt, spans: h, ring: 7, edge: (t) => [w, h * (1 - t)] },
    ],
    mobility: (y, facing) => smooth(0, 187, 1525 - y) * (1 - 0.54 * smooth(0.13, 0.73, facing)),
  };
  const headTrim = cut.count();
  const clasp = sample(grain.stations >= 34 ? 34 : 3, 0.045);
  clasp[2] += medallion * 0.14;
  cut.medallion(clasp, medallion);
  const trainStart = cut.count();
  const train = trainGuide(trainDrop / (0.837 * scale), trainFlare);
  cut.panel(
    36,
    48,
    train,
    (u, v) => (u > 0.13 && u < 0.87 && v < 0.81 ? "train" : "chiffon"),
    undefined,
    true,
  );
  for (const side of [0, 1]) cut.cord((v) => train(side, v), piping * 1.38, 48);
  cut.cord((u) => train(u, 1), piping * 1.31, 36);
  const mesh = cut.mesh(validateMaterials(options.materials));
  const rest = mesh.positions.slice();
  const slider = shawlSolve(rest, mesh.uv, wrap);
  const trainInertia = wrapInertia(rest, {
    start: trainStart,
    end: cut.count(),
    mobility: (y) => smooth(0, 250, 1355 - y),
  });
  const support = supportField();
  const trainLayer = {
    positions: mesh.positions.subarray(trainStart * 3),
    indices: new Uint32Array(0),
    thickness: physics.thickness * 0.001,
  };
  const restHead = body.head.clone();
  const restSpine = body.spine.clone();
  const restPelvis = body.pelvis.clone();
  const headPoint = new Vector3();
  const spinePoint = new Vector3();
  const pelvisPoint = new Vector3();
  const p = new Vector3();
  function update(pose: ICouturePose, dt: number, layers: readonly ICoutureLayer[] = []) {
    validatePose(pose);
    for (const layer of layers) {
      validateSurface(layer);
      dimension("layer thickness", layer.thickness ?? 0, 0, 0.2);
    }
    const { positions } = mesh;
    const qh = pose.headRotation ?? identity;
    const qs = pose.spineRotation ?? identity;
    const qp = pose.pelvisRotation ?? identity;
    for (let i = 0; i < rest.length; i += 3) {
      const y = rest[i + 1] as number;
      const blend = i / 3 >= trainStart ? 1 : i / 3 >= headTrim ? 0 : smooth(0, 162, 1494 - y);
      p.set((rest[i] as number) * mm, 0, (rest[i + 2] as number) * mm);
      headPoint
        .copy(p)
        .setY((y - 1525) * mm)
        .applyQuaternion(qh)
        .add(pose.head);
      spinePoint
        .copy(p)
        .setY((y - 1281) * mm)
        .applyQuaternion(qs)
        .add(pose.spine);
      if (i / 3 >= trainStart) {
        pelvisPoint
          .copy(p)
          .setY((y - 935) * mm)
          .applyQuaternion(qp)
          .add(pose.pelvis);
        spinePoint.lerp(pelvisPoint, smooth(0, 490, 1370 - y));
        // The top course shares the nape motion. The lower bias hangs from the torso.
        spinePoint.lerp(headPoint, 0.42 * smooth(0, 60, y - 1295));
      }
      headPoint.lerp(spinePoint, blend).toArray(positions, i);
    }

    trainInertia.step(positions, physics, dt, scale);
    support.fit(pose.spine, qs, pose.positions, layers, physics.thickness * 0.001);
    support.resolve(positions, trainStart, cut.count(), pose.spine, qs);
    slider.solve(positions, physics, dt, pose.positions, scale, pose.spine, qs, [
      trainLayer,
      ...layers,
    ]);
    normals(positions, mesh.indices, mesh.normals);
    let maxStrain = 0;
    for (const { i, j, length: restLength } of slider.links) {
      const length = p
        .fromArray(positions, 3 * i)
        .distanceTo(headPoint.fromArray(positions, 3 * j));
      maxStrain = Math.max(maxStrain, length / restLength - 1);
    }
    return { maxStrain };
  }
  update({ positions: body.positions, head: restHead, spine: restSpine, pelvis: restPelvis }, 0);
  return { mesh, update };
}
