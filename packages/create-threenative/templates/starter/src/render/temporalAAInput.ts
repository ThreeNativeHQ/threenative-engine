// The actual input raster and its pre-draw jitter; independent of display history storage.
import { type Camera, DepthTexture, Matrix4, Vector2 } from "three";
import type TRAANode from "three/addons/tsl/display/TRAANode.js";
import { texture, uniform } from "three/tsl";
import type { Node, RenderTarget, Renderer } from "three/webgpu";
import type { ITemporalAANode } from "./temporalAAFrame.js";
import type { TemporalResolveNode } from "./temporalResolveDepth.js";
export function createTemporalAAInput(internals: ITemporalAANode, isDisposed: () => boolean) {
  const input = new Vector2();
  /** The scene pass raster, from its real GPU target and never from a canvas label. */
  function measureInput(): RenderTarget | undefined {
    const target = internals.beautyNode.isRTTNode
      ? internals.beautyNode.renderTarget
      : internals.beautyNode.passNode?.renderTarget;
    if (target === undefined) return undefined;
    if (!Number.isFinite(target.width) || target.width < 1) return undefined;
    if (!Number.isFinite(target.height) || target.height < 1) return undefined;
    input.set(target.width, target.height);
    return target;
  }

  /** Establish jitter before the pass sizes and draws its raster in updateBefore. Its raster is
   * the drawing buffer scaled by the pass's own resolution scale, rather than the canvas alone. */
  function jitterInput(renderer: Renderer): void {
    if (isDisposed()) return;
    const colour = internals.beautyNode;
    // A fixed RTT owns its raster; an automatic RTT and a pass size themselves from the buffer.
    if (colour.isRTTNode && colour.autoResize === false) {
      if (measureInput() !== undefined) internals.setViewOffset(input.x, input.y);
      return;
    }
    const scale = (colour.isRTTNode ? colour : colour.passNode)?.getResolutionScale?.() ?? 1;
    renderer.getDrawingBufferSize(input);
    if (scale !== 1) input.set(Math.floor(input.x * scale), Math.floor(input.y * scale));
    internals.setViewOffset(input.x, input.y);
  }

  return { input, measureInput, jitterInput };
}

/** Three 0.188 moved TRAANode's depth and camera history into a Reprojection that only its own
 * `updateBefore` drives. The resolve that replaces it owns the history it reads: install it here. */
export function pinTemporalHistory(node: TRAANode): TemporalResolveNode {
  const pinned = node as TemporalResolveNode;
  pinned._previousDepthNode = texture(new DepthTexture(1, 1));
  pinned._cameraWorldMatrix = uniform(new Matrix4());
  pinned._cameraWorldMatrixInverse = uniform(new Matrix4());
  pinned._cameraProjectionMatrixInverse = uniform(new Matrix4());
  pinned._previousCameraWorldMatrix = uniform(new Matrix4());
  pinned._previousCameraProjectionMatrixInverse = uniform(new Matrix4());
  return pinned;
}

const translation = new Matrix4();
const jitter = new Vector2();
/** The input-pixel offset of the applied jitter, as `camera.setViewOffset` would take it: the
 * translation T in projection = T * original, scaled from clip space to the input raster. */
export function appliedJitter(internals: ITemporalAANode, camera: Camera, input: Vector2): Vector2 {
  translation
    .copy(internals._originalProjectionMatrix)
    .invert()
    .premultiply(camera.projectionMatrix);
  return jitter.set(
    (-translation.elements[12] * input.x) / 2,
    (translation.elements[13] * input.y) / 2,
  );
}

/** Release the upstream input conversion and restore only the projection this helper owns. */
export function disposeTemporalAAInput(
  internals: ITemporalAANode,
  colour: Node,
  ownsView: boolean,
  dispose: () => void,
) {
  if (internals._velocityNode?.projectionMatrix === internals._originalProjectionMatrix) {
    if (ownsView) internals.clearViewOffset();
    else internals._velocityNode.setProjectionMatrix(null);
  }
  dispose();
  if (internals.beautyNode !== colour && internals.beautyNode.isRTTNode) {
    internals.beautyNode.renderTarget?.dispose();
    (
      internals.beautyNode as unknown as { _quadMesh: { material: { dispose(): void } } }
    )._quadMesh.material.dispose();
  }
}
