import {
  Box3,
  CustomBlending,
  DoubleSide,
  MaxEquation,
  Mesh,
  OneFactor,
  OrthographicCamera,
  PlaneGeometry,
  RenderTarget,
  type Scene,
  Vector2,
  Vector3,
} from "three";
import { float, positionWorld, texture, uniform, uv, vec4 } from "three/tsl";
import {
  MeshBasicNodeMaterial,
  type Node,
  NodeMaterial,
  QuadMesh,
  type Renderer,
  RendererUtils,
} from "three/webgpu";

/** Draws a height-decay contact mask for a caster-only scene, including the current footwear sweep. */
export function createStudioFloor(resolution: 768 | 1536 = 768, strength = 0.55) {
  const mask = new RenderTarget(resolution, resolution, { depthBuffer: false });
  const scratch = new RenderTarget(resolution, resolution, { depthBuffer: false });
  const camera = new OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0.01, 10);
  camera.up.set(0, 0, -1);
  const ground = uniform(0);
  const capture = new NodeMaterial();
  capture.fragmentNode = vec4(positionWorld.y.sub(ground).max(0).mul(-12).exp());
  capture.side = DoubleSide;
  capture.toneMapped = capture.depthTest = capture.depthWrite = false;
  capture.transparent = capture.forceSinglePass = true;
  capture.blending = CustomBlending;
  capture.blendEquation = MaxEquation;
  capture.blendSrc = capture.blendDst = OneFactor;

  const direction = uniform(new Vector2(1, 0));
  const source = texture(mask.texture);
  const blur = new NodeMaterial();
  blur.depthTest = blur.depthWrite = blur.toneMapped = false;
  const weights = Array.from({ length: 25 }, (_, tap) => Math.exp(-((tap - 12) ** 2) / 32));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const filtered = weights.reduce<Node<"float">>(
    (sum, weight, i) =>
      sum.add(source.sample(uv().add(direction.mul((i - 12) / resolution))).r.mul(weight / total)),
    float(0),
  );
  blur.fragmentNode = vec4(filtered);
  const quad = new QuadMesh(blur);
  const display = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  display.color.set(0);
  display.opacityNode = texture(mask.texture).r.mul(strength);
  const floor = new Mesh(new PlaneGeometry(1, 1), display);
  floor.rotation.x = -Math.PI / 2;
  floor.visible = false;
  const sweep = new Box3();
  const centre = new Vector3();
  const span = new Vector3();

  return {
    floor,
    refresh(renderer: Renderer, casters: Scene, bounds: Box3, floorY = 0, footwear?: Box3) {
      sweep.copy(bounds);
      if (footwear) sweep.union(footwear);
      if (sweep.isEmpty() || !Number.isFinite(floorY))
        throw new Error("Invalid portrait floor sweep");
      sweep.getCenter(centre);
      sweep.getSize(span);
      const width = Math.max(0.3, span.x + 0.28);
      const length = Math.max(0.3, span.z + 0.28);
      Object.assign(camera, {
        left: -width / 2,
        right: width / 2,
        bottom: -length / 2,
        top: length / 2,
        far: Math.max(span.y + 2, 2),
      });
      camera.position.set(centre.x, Math.max(sweep.max.y, floorY) + 1, centre.z);
      camera.lookAt(centre.x, floorY, centre.z);
      camera.updateProjectionMatrix();
      ground.value = floorY;
      floor.position.set(centre.x, floorY + 0.001, centre.z);
      floor.scale.set(width, length, 1);
      const sceneState = RendererUtils.resetSceneState(
        casters,
        RendererUtils.saveSceneState(casters),
      );
      const rendererState = RendererUtils.resetRendererState(
        renderer,
        RendererUtils.saveRendererState(renderer),
      );
      try {
        casters.overrideMaterial = capture;
        renderer.setClearColor(0, 0);
        renderer.setScissorTest(false);
        renderer.setRenderTarget(mask);
        renderer.render(casters, camera);
        // Ping-pong horizontal/vertical blur twice, keeping the final map in the original target.
        for (const axis of [0, 1, 0, 1]) {
          direction.value.set(1 - axis, axis);
          source.value = axis === 0 ? mask.texture : scratch.texture;
          renderer.setRenderTarget(axis === 0 ? scratch : mask);
          quad.render(renderer);
        }
        floor.visible = true;
      } finally {
        RendererUtils.restoreSceneState(casters, sceneState);
        RendererUtils.restoreRendererState(renderer, rendererState);
      }
    },
    dispose() {
      floor.removeFromParent();
      mask.dispose();
      scratch.dispose();
      floor.geometry.dispose();
      display.dispose();
      blur.dispose();
      capture.dispose();
    },
  };
}
