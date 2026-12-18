import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  DoubleSide,
  FloatType,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  RGBAFormat,
  Vector3,
} from "three";
import {
  Fn,
  attribute,
  cameraProjectionMatrix,
  element,
  float,
  int,
  ivec2,
  log,
  max,
  mix,
  modelViewMatrix,
  screenSize,
  select,
  texture,
  textureLoad,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import type { Node, NodeMaterial } from "three/webgpu";
import { N, stride } from "../curves.js";
import { maxLockCoverage, solidLockCoverage, virtualCardChildren } from "./cards-atlas.js";
import type { IGroomLock } from "./cluster.js";
import { closestHairView, sectionsPerFiber, spansPerSection } from "./exposure.js";
import type { ILockFrames } from "./frames.js";
import type { PreparedHairGroom } from "./prepare.js";
import { fitSection } from "./strand-spans.js";

export type HairGroomPass = "solid" | "fringe" | "fine";

export interface IHairGroomSurface {
  readonly pass: HairGroomPass;
  readonly tangent: Node<"vec3">;
  readonly station: Node<"float">;
  readonly reach: Node<"float">;
}

export interface IHairGroomRenderOptions {
  /** Total number of fine line segments. Cards retain the other fibers. */
  spanBudget?: number;
  /** Fiber diameter in metres. */
  diameter?: number;
}

function cardGeometry(groom: PreparedHairGroom): BufferGeometry {
  const positions: number[] = [];
  const sheen: number[] = [];
  const tangent = new Vector3();
  const normal = new Vector3();
  const binormal = new Vector3();
  const direction = new Vector3();
  const bindings: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  groom.locks.forEach((lock, id) => {
    for (let side = 0; side < 2; side++) {
      for (let j = 0; j < N; j++) {
        const width = (side ? (lock.depths[j] as number) : (lock.widths[j] as number)) + 0.00015;
        const base = positions.length / 3;
        const k = j * 3;
        tangent.fromArray(lock.tangents, k);
        normal.fromArray(lock.normals, k).applyAxisAngle(tangent, lock.roll[j] as number);
        binormal.crossVectors(tangent, normal);
        direction.fromArray(groom.lighting[id]?.sheen ?? lock.tangents, k);
        for (let u = 0; u <= 1; u++) {
          positions.push(0, 0, 0);
          sheen.push(direction.dot(normal), direction.dot(binormal), direction.dot(tangent));
          bindings.push(j, id, side ? 0 : (2 * u - 1) * width, side ? (2 * u - 1) * width : 0);
          uvs.push(...groom.atlas.uv(id * 2 + side, u, j / (N - 1)));
        }
        if (j > 0) indices.push(base - 2, base - 1, base, base, base - 1, base + 1);
      }
    }
  });
  return new BufferGeometry()
    .setAttribute("position", new BufferAttribute(new Float32Array(positions), 3))
    .setAttribute("uv", new BufferAttribute(new Float32Array(uvs), 2))
    .setAttribute("hairSheen", new BufferAttribute(new Float32Array(sheen), 3))
    .setAttribute("hairBinding", new BufferAttribute(new Float32Array(bindings), 4))
    .setIndex(indices);
}

/** Three meshes share one moving frame texture. Call updateView with a groom-local direction. */
export class HairGroom3D extends Group {
  readonly solid: Mesh<BufferGeometry, NodeMaterial>;
  readonly fringe: Mesh<BufferGeometry, NodeMaterial>;
  readonly fine: Mesh<InstancedBufferGeometry, NodeMaterial>;
  readonly framesMap: DataTexture;
  readonly #atlas: DataTexture;
  readonly #represented: DataTexture;
  readonly #frames: Float32Array;
  readonly #fractions: Float32Array;
  readonly #groom: PreparedHairGroom;
  readonly #budget: number;
  readonly #fiberLocks: Uint16Array;
  readonly #bindings: InstancedBufferAttribute;
  readonly #points: InstancedBufferAttribute[];
  readonly #viewDirection = new Vector3(0, 0, 1);
  #view = -1;
  #suspended = false;

  constructor(
    groom: PreparedHairGroom,
    makeMaterial: (surface: IHairGroomSurface) => NodeMaterial,
    options: IHairGroomRenderOptions = {},
  ) {
    super();
    this.name = "HairGroom3D";
    this.#groom = groom;
    this.#budget = options.spanBudget ?? 149000;
    const radius = (options.diameter ?? 0.000055) / 2;
    if (
      !Number.isInteger(this.#budget) ||
      this.#budget < 0 ||
      this.#budget > 249000 ||
      !Number.isFinite(radius) ||
      radius <= 0
    ) {
      throw new Error("Invalid HairGroom3D span budget or fiber diameter.");
    }
    const atlasBase = groom.atlas.levels[0] as {
      width: number;
      height: number;
      data: Uint8Array<ArrayBufferLike>;
    };
    this.#atlas = new DataTexture(atlasBase.data, atlasBase.width, atlasBase.height, RGBAFormat);
    this.#atlas.mipmaps = groom.atlas.levels;
    this.#atlas.minFilter = LinearMipmapLinearFilter;
    this.#atlas.magFilter = LinearFilter;
    this.#atlas.needsUpdate = true;
    this.#frames = new Float32Array(N * 3 * groom.locks.length * 4);
    this.framesMap = new DataTexture(
      this.#frames,
      N * 3,
      groom.locks.length,
      RGBAFormat,
      FloatType,
    );
    this.#fractions = new Float32Array(sectionsPerFiber * groom.locks.length * 4);
    this.#represented = new DataTexture(
      this.#fractions,
      sectionsPerFiber,
      groom.locks.length,
      RGBAFormat,
      FloatType,
    );
    this.updateFrames(groom.locks);
    const card = cardGeometry(groom);
    const binding = attribute("hairBinding", "vec4");
    const frame = (station: Node<"float">, id: Node<"float">, axis: number) =>
      textureLoad(this.framesMap, ivec2(int(station).mul(3).add(axis), int(id)));
    const cardCenter = frame(binding.x, binding.y, 0);
    const across = frame(binding.x, binding.y, 1);
    const through = frame(binding.x, binding.y, 2);
    const cardPosition = cardCenter.xyz
      .add(across.xyz.mul(binding.z).mul(across.w))
      .add(through.xyz.mul(binding.w).mul(through.w));
    const data = texture(this.#atlas);
    const alpha = data.r.min(maxLockCoverage);
    const sheenLocal = attribute("hairSheen", "vec3");
    const cardTangent = varying(
      across.xyz
        .mul(sheenLocal.x)
        .add(through.xyz.mul(sheenLocal.y))
        .add(across.xyz.cross(through.xyz).mul(sheenLocal.z)),
    );
    const section = int(binding.x.div(spansPerSection).clamp(0, sectionsPerFiber - 1));
    const lockIndex = int(binding.y.round().clamp(0, groom.locks.length - 1));
    const represented = textureLoad(this.#represented, ivec2(section, lockIndex)).r.clamp();
    const restTransmission = log(float(1).sub(alpha));
    const solid = makeMaterial({
      pass: "solid",
      tangent: cardTangent,
      station: data.g,
      reach: varying(cardCenter.w),
    });
    solid.positionNode = cardPosition;
    solid.opacityNode = float(1);
    solid.maskNode = alpha.greaterThanEqual(solidLockCoverage);
    solid.maskShadowNode = solid.maskNode;
    solid.side = DoubleSide;
    solid.depthWrite = true;
    solid.transparent = false;
    this.solid = new Mesh(card, solid);
    this.solid.castShadow = true;
    this.solid.name = "Lock coverage";
    const fringe = makeMaterial({
      pass: "fringe",
      tangent: cardTangent,
      station: data.g,
      reach: varying(cardCenter.w),
    });
    fringe.positionNode = cardPosition;
    fringe.opacityNode = float(1).sub(restTransmission.mul(float(1).sub(represented)).exp());
    fringe.maskNode = alpha.lessThan(solidLockCoverage);
    fringe.transparent = true;
    fringe.depthWrite = false;
    fringe.side = DoubleSide;
    this.fringe = new Mesh(card, fringe);
    this.fringe.name = "Lock fringe";
    this.fringe.renderOrder = 1;

    const geometry = new InstancedBufferGeometry();
    const ribbon: number[] = [];
    const uv: number[] = [];
    const indices: number[] = [];
    // Two lanes per sample, nine samples for the four consecutive Hermite spans.
    for (let j = 0; j <= 8; j++) {
      ribbon.push(0, 0, 0, 0, 0, 0);
      uv.push(-1, j / 8, 1, j / 8);
      const k = j * 2;
      if (j > 0) indices.push(k - 2, k - 1, k, k, k - 1, k + 1);
    }
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(ribbon), 3));
    geometry.setAttribute("hairStripUv", new BufferAttribute(new Float32Array(uv), 2));
    geometry.setIndex(indices);
    const fiberCount = groom.paths.length / stride;
    const capacity = Math.min(fiberCount * sectionsPerFiber, this.#budget);
    this.#bindings = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.#points = Array.from({ length: 5 }, (_, i) => {
      const attribute = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      geometry.setAttribute(`hairPoint${i}`, attribute);
      return attribute;
    });
    geometry.setAttribute("hairSection", this.#bindings);
    this.#fiberLocks = new Uint16Array(fiberCount);
    groom.locks.forEach((lock, id) => {
      for (const fiber of lock.members) this.#fiberLocks[fiber] = id;
    });
    const strip = attribute("hairStripUv", "vec2");
    const strand = attribute("hairSection", "vec4");
    const points = this.#points.map((_, i) => {
      const local = attribute(`hairPoint${i}`, "vec4");
      const origin = frame(local.w, strand.x, 0);
      const n = frame(local.w, strand.x, 1).xyz;
      const b = frame(local.w, strand.x, 2).xyz;
      return origin.xyz
        .add(n.mul(local.x))
        .add(b.mul(local.y))
        .add(n.cross(b).mul(local.z))
        .toVar();
    });
    const t = strip.y.mul(4);
    const center = Fn(() => {
      const value = (points[4] as Node<"vec3">).toVar();
      for (let i = 3; i >= 0; i--) {
        const a = points[i] as Node<"vec3">;
        const b = points[i + 1] as Node<"vec3">;
        const ma = b.sub(points[Math.max(0, i - 1)] as Node<"vec3">).mul(0.5);
        const mb = (points[Math.min(4, i + 2)] as Node<"vec3">).sub(a).mul(0.5);
        const u = t.sub(i).clamp();
        const u2 = u.mul(u);
        const u3 = u2.mul(u);
        const hermite = a
          .mul(u3.mul(2).sub(u2.mul(3)).add(1))
          .add(ma.mul(u3.sub(u2.mul(2)).add(u)))
          .add(b.mul(u2.mul(3).sub(u3.mul(2))))
          .add(mb.mul(u3.sub(u2)));
        value.assign(select(t.lessThan(i + 1), hermite, value));
      }
      return value;
    })();
    let tangent = (points[4] as Node<"vec3">).sub(points[3] as Node<"vec3">);
    for (let i = 2; i >= 0; i--)
      tangent = select(
        t.lessThan(i + 1),
        (points[i + 1] as Node<"vec3">).sub(points[i] as Node<"vec3">),
        tangent,
      );
    const centerView = modelViewMatrix.mul(vec4(center, 1));
    const projectionY = (element(cameraProjectionMatrix as never, 1) as Node<"vec4">).y;
    const clip = cameraProjectionMatrix.mul(centerView);
    const direction = vec3(0, 0, 1).transformDirection(modelViewMatrix.inverse());
    const right = tangent
      .cross(direction)
      .add(vec3(1e-8, 0, 0))
      .normalize();
    const pixelRadius = clip.w
      .abs()
      .mul(0.5)
      .div(max(screenSize.y.mul(projectionY.abs()), 1));
    const strandMaterial = makeMaterial({
      pass: "fine",
      tangent: varying(tangent.add(vec3(0, 1e-8, 0)).normalize()),
      station: mix(strand.y, strand.z, strip.y),
      reach: varying(frame(strand.y.mul(N - 1).round(), strand.x, 0).w),
    });
    if (new Set([solid, fringe, strandMaterial]).size !== 3) {
      throw new Error("Create one material per HairGroom3D pass.");
    }
    strandMaterial.positionNode = center.add(right.mul(max(radius, pixelRadius).mul(strip.x)));
    strandMaterial.opacityNode = varying(float(radius).div(max(radius, pixelRadius)).mul(strand.w));
    strandMaterial.depthWrite = false;
    strandMaterial.transparent = true;
    strandMaterial.side = DoubleSide;
    this.fine = new Mesh(geometry, strandMaterial);
    this.fine.name = "Fine hairs";
    this.fine.renderOrder = 2;
    for (const mesh of [this.solid, this.fringe, this.fine]) {
      mesh.frustumCulled = false;
      this.add(mesh);
    }
    const eye = new Vector3();
    const groomCenter = new Vector3().fromArray(groom.locks[0]?.centers ?? [0, 0, 0]);
    this.solid.onBeforeRender = (_renderer, scene, camera) => {
      if (scene.overrideMaterial) return;
      camera.getWorldPosition(eye);
      this.worldToLocal(eye).sub(groomCenter);
      if (eye.lengthSq() > 1e-12) this.updateView(eye);
    };
    this.updateView(this.#viewDirection);
  }

  updateFrames(locks: readonly ILockFrames[]): void {
    if (locks.length !== this.#groom.locks.length)
      throw new Error("Motion changed the groom lock count.");
    const normal = new Vector3();
    const binormal = new Vector3();
    const tangent = new Vector3();
    locks.forEach((lock, id) => {
      for (let j = 0; j < N; j++) {
        const p = j * 3;
        const k = (id * N + j) * 12;
        tangent.fromArray(lock.tangents, p);
        normal.fromArray(lock.normals, p).applyAxisAngle(tangent, lock.roll[j] as number);
        binormal.crossVectors(tangent, normal);
        const reach = (
          this.#groom.lighting[id] as {
            visibility: Float32Array<ArrayBuffer>;
            sheen: Float32Array<ArrayBuffer>;
          }
        ).visibility;
        this.#frames.set(
          [
            lock.centers[p] as number,
            lock.centers[p + 1] as number,
            lock.centers[p + 2] as number,
            ((reach[j * 4] as number) +
              (reach[j * 4 + 1] as number) +
              (reach[j * 4 + 2] as number) +
              (reach[j * 4 + 3] as number)) /
              4,
            normal.x,
            normal.y,
            normal.z,
            ((lock.widths[j] as number) + 0.00015) /
              ((this.#groom.locks[id]?.widths[j] ?? 0) + 0.00015),
            binormal.x,
            binormal.y,
            binormal.z,
            ((lock.depths[j] as number) + 0.00015) /
              ((this.#groom.locks[id]?.depths[j] ?? 0) + 0.00015),
          ],
          k,
        );
      }
    });
    this.framesMap.needsUpdate = true;
  }

  updateView(direction: Vector3): void {
    if (!(direction.lengthSq() > 0) || !Number.isFinite(direction.lengthSq()))
      throw new Error("Invalid groom view direction.");
    this.#viewDirection.copy(direction);
    if (this.#suspended) return;
    const view = closestHairView(direction);
    if (view === this.#view) return;
    this.#view = view;
    const mask = this.#groom.exposure[view] as Uint32Array<ArrayBufferLike>;
    const { paths, locks } = this.#groom;
    let instances = 0;
    let remaining = this.#budget;
    this.#fractions.fill(0);
    const p = new Vector3();
    const center = new Vector3();
    const axis = new Vector3();
    const tangent = new Vector3();
    const count = this.#fiberLocks.length * sectionsPerFiber;
    for (let id = 0; id < count && remaining > 0; id++) {
      if (!((mask[id >>> 5] as number) & (1 << (id & 31)))) continue;
      const fiber = Math.floor(id / sectionsPerFiber);
      const section = id % sectionsPerFiber;
      const lockId = this.#fiberLocks[fiber] as number;
      const lock = locks[lockId] as IGroomLock;
      const start = section * spansPerSection;
      const end = Math.min(N - 1, start + spansPerSection);
      const points = Array.from({ length: end - start + 1 }, (_, i) =>
        new Vector3().fromArray(paths, fiber * stride + (start + i) * 3),
      );
      const fit = fitSection(points, Math.min(end - start, remaining));
      for (let i = 0; i <= 4; i++) {
        const sample = (i * (end - start)) / 4;
        let upper = 1;
        while (upper < fit.length - 1 && sample > (fit[upper] as number)) upper++;
        const lo = fit[upper - 1] as number;
        const hi = fit[upper] as number;
        const j = start + Math.round(sample);
        const k = j * 3;
        p.lerpVectors(points[lo] as Vector3, points[hi] as Vector3, (sample - lo) / (hi - lo)).sub(
          center.fromArray(lock.centers, k),
        );
        tangent.fromArray(lock.tangents, k);
        axis.fromArray(lock.normals, k).applyAxisAngle(tangent, lock.roll[j] as number);
        const x = p.dot(axis);
        axis.crossVectors(tangent, axis);
        (this.#points[i] as InstancedBufferAttribute).setXYZW(
          instances,
          x,
          p.dot(axis),
          p.dot(tangent),
          j,
        );
      }
      this.#bindings.setXYZW(instances++, lockId, start / (N - 1), end / (N - 1), 1);
      this.#fractions[4 * (lockId * sectionsPerFiber + section)] =
        (this.#fractions[4 * (lockId * sectionsPerFiber + section)] as number) +
        1 / (lock.members.length * virtualCardChildren);
      remaining -= fit.length - 1;
    }
    for (const points of this.#points) points.needsUpdate = true;
    this.#bindings.needsUpdate = true;
    this.fine.geometry.instanceCount = instances;
    this.#represented.needsUpdate = true;
  }

  suspend(): void {
    this.#suspended = true;
    this.fine.visible = false;
    this.#fractions.fill(0);
    this.#represented.needsUpdate = true;
  }

  resume(): void {
    if (!this.#suspended) return;
    this.#suspended = false;
    this.#view = -1;
    this.fine.visible = true;
    this.updateView(this.#viewDirection);
  }

  override dispose(): void {
    for (const material of new Set([this.solid.material, this.fringe.material, this.fine.material]))
      material.dispose();
    this.solid.geometry.dispose();
    this.fine.geometry.dispose();
    this.#atlas.dispose();
    this.#represented.dispose();
    this.framesMap.dispose();
    this.clear();
  }
}
