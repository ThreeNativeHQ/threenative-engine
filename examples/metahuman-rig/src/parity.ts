import { applyMultiWeightBoneTransform, enableFullSkin } from "@threenative/core";
import {
  type Camera,
  Float32BufferAttribute,
  FloatType,
  type PerspectiveCamera,
  RenderTarget,
  type Scene,
  SkinnedMesh,
  Vector3,
} from "three";
import { attribute, positionWorld, vec4 } from "three/tsl";
import { MeshBasicNodeMaterial } from "three/webgpu";

/**
 * GPU skinning parity: the renderer draws `positionWorld - reference` in millimetres into a float
 * target, where `reference` is the TypeScript CPU multi-weight skin (core's
 * `applyMultiWeightBoneTransform`) of the same pose, carried as a vertex attribute. Both values are
 * interpolated with the same barycentrics, so every covered pixel bounds the per-vertex GPU-vs-CPU
 * difference. The probe mesh shares the character's geometry and skeleton on its own layer.
 */

const LAYER = 5;
const SIZE = 384;

interface IReadableRenderer {
  getClearAlpha(): number;
  setClearAlpha(alpha: number): void;
  setRenderTarget(target: RenderTarget | null): void;
  getRenderTarget(): RenderTarget | null;
  render(scene: Scene, camera: Camera): void;
  readRenderTargetPixelsAsync(
    target: RenderTarget,
    x: number,
    y: number,
    width: number,
    height: number,
  ): Promise<ArrayLike<number>>;
}

export interface IParityResult {
  /** Largest |GPU - CPU| over covered pixels, millimetres. */
  readonly maxMm: number;
  readonly coveredPixels: number;
  /** Largest per-vertex CPU distance between full and top-four-renormalised skinning, millimetres. */
  readonly truncatedMm: number;
  /** Farthest CPU-skinned vertex from the character origin, metres: an exploded vertex shows here. */
  readonly extentM: number;
  readonly finite: boolean;
}

export interface IParityProbe {
  measure(renderer: unknown, scene: Scene, camera: PerspectiveCamera): Promise<IParityResult>;
}

/** Top-four renormalised skin of one vertex: what a four-weight skinning path would draw. */
function truncatedSkin(mesh: SkinnedMesh, vertex: number, bind: Vector3, out: Vector3): Vector3 {
  const geometry = mesh.geometry;
  const rows: [number, number][] = [];
  for (let set = 0; ; set++) {
    const joints = geometry.getAttribute(set === 0 ? "skinIndex" : `joints_${set}`);
    const weights = geometry.getAttribute(set === 0 ? "skinWeight" : `weights_${set}`);
    if (joints === undefined || weights === undefined) break;
    for (let c = 0; c < 4; c++) {
      const weight = weights.getComponent(vertex, c);
      if (weight > 0) rows.push([joints.getComponent(vertex, c), weight]);
    }
  }
  rows.sort((a, b) => b[1] - a[1]);
  const top = rows.slice(0, 4);
  const sum = top.reduce((total, [, weight]) => total + weight, 0);
  const local = bind.clone().applyMatrix4(mesh.bindMatrix);
  const sumVector = new Vector3();
  const { bones, boneInverses } = mesh.skeleton;
  for (const [joint, weight] of top) {
    const bone = bones[joint];
    const inverse = boneInverses[joint];
    if (bone === undefined || inverse === undefined) throw new Error(`Bad joint ${joint}`);
    const matrix = bone.matrixWorld.clone().multiply(inverse);
    sumVector.addScaledVector(local.clone().applyMatrix4(matrix), weight / sum);
  }
  return out.copy(sumVector.applyMatrix4(mesh.bindMatrixInverse));
}

export function createParityProbe(character: SkinnedMesh): IParityProbe {
  const geometry = character.geometry;
  const count = geometry.getAttribute("position").count;
  const reference = new Float32BufferAttribute(new Float32Array(count * 3), 3);
  geometry.setAttribute("tnParityRef", reference);
  const material = new MeshBasicNodeMaterial();
  material.colorNode = vec4(positionWorld.sub(attribute("tnParityRef", "vec3")).mul(1000), 1);
  const probe = new SkinnedMesh(geometry, material);
  probe.frustumCulled = false;
  probe.layers.set(LAYER);
  probe.bind(character.skeleton, character.bindMatrix);
  character.parent?.add(probe);
  enableFullSkin(probe);
  const target = new RenderTarget(SIZE, SIZE, { type: FloatType });
  const position = geometry.getAttribute("position");
  const morphs = geometry.morphAttributes.position ?? [];
  const bind = new Vector3();
  const skinned = new Vector3();
  const truncated = new Vector3();

  return {
    async measure(rendererLike, scene, camera) {
      const renderer = rendererLike as IReadableRenderer;
      const influences = character.morphTargetInfluences ?? [];
      probe.morphTargetInfluences = [...influences];
      scene.updateMatrixWorld(true);
      let truncatedMm = 0;
      let extentM = 0;
      let finite = true;
      const origin = new Vector3().setFromMatrixPosition(character.matrixWorld);
      for (let i = 0; i < count; i++) {
        bind.fromBufferAttribute(position, i);
        for (const [k, morph] of morphs.entries()) {
          const weight = influences[k] ?? 0;
          if (weight !== 0)
            bind.set(
              bind.x + morph.getX(i) * weight,
              bind.y + morph.getY(i) * weight,
              bind.z + morph.getZ(i) * weight,
            );
        }
        skinned.copy(bind);
        applyMultiWeightBoneTransform(character, i, skinned);
        skinned.applyMatrix4(character.matrixWorld);
        reference.setXYZ(i, skinned.x, skinned.y, skinned.z);
        finite &&= Number.isFinite(skinned.x + skinned.y + skinned.z);
        extentM = Math.max(extentM, skinned.distanceTo(origin));
        truncatedSkin(character, i, bind, truncated).applyMatrix4(character.matrixWorld);
        truncatedMm = Math.max(truncatedMm, truncated.distanceTo(skinned) * 1000);
      }
      reference.needsUpdate = true;
      const view = camera.clone();
      view.aspect = 1;
      view.updateProjectionMatrix();
      view.layers.set(LAYER);
      const background = scene.background;
      const previous = renderer.getRenderTarget();
      const clearAlpha = renderer.getClearAlpha();
      // A clear alpha of 0 marks the pixels the probe mesh did not cover (an opaque draw writes 1).
      scene.background = null;
      renderer.setClearAlpha(0);
      // Upstream three uploads a skeleton's bone matrices once per animation frame; the probe draws
      // mid-tick, after the pose moved, so it refreshes them first (the owned engine reads them live).
      character.skeleton.update();
      renderer.setRenderTarget(target);
      renderer.render(scene, view);
      renderer.setRenderTarget(previous);
      renderer.setClearAlpha(clearAlpha);
      scene.background = background;
      const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, SIZE, SIZE);
      let maxMm = 0;
      let coveredPixels = 0;
      for (let p = 0; p < pixels.length; p += 4) {
        if ((pixels[p + 3] as number) < 0.5) continue;
        coveredPixels++;
        const error = Math.hypot(
          pixels[p] as number,
          pixels[p + 1] as number,
          pixels[p + 2] as number,
        );
        maxMm = Math.max(maxMm, Number.isFinite(error) ? error : Number.POSITIVE_INFINITY);
      }
      return { maxMm, coveredPixels, truncatedMm, extentM, finite };
    },
  };
}
