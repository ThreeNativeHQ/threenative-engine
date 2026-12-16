// IanCadle/Ultra-Water 30ea65e, water/Caustics.js. MIT, see ULTRA-WATER-LICENSE.txt.
// Pack the three depth slices in one mipmapped target. Use the engine's short FFT cascade.
import {
  AdditiveBlending,
  DoubleSide,
  HalfFloatType,
  LinearMipMapLinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RenderTarget,
  RepeatWrapping,
  Scene,
} from "three";
import {
  attribute,
  dFdx,
  dFdy,
  float,
  mix,
  refract,
  texture,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { MeshBasicNodeMaterial, type Node, RendererUtils, type WebGPURenderer } from "three/webgpu";
import { type SeaMaps, sampleBilinear } from "./realisticSeaMaps.js";

export function waveCaustics(maps: SeaMaps, size: number, patch: number, sun: Node<"vec3">) {
  const scene = new Scene();
  const camera = new OrthographicCamera();
  const resolution = 512;
  const target = new RenderTarget(resolution, resolution, {
    samples: 4,
    type: HalfFloatType,
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: LinearMipMapLinearFilter,
    wrapS: RepeatWrapping,
    wrapT: RepeatWrapping,
  });
  const flat = refract(sun.negate(), vec3(0, 1, 0), float(1 / 1.33));
  const meshes: Mesh<PlaneGeometry, MeshBasicNodeMaterial>[] = [];
  for (const [depth, cells, margin, mask] of [
    [1.5, 128, 6, vec3(1, 0, 0)],
    [4, 64, 7, vec3(0, 1, 0)],
    [10, 32, 8, vec3(0, 0, 1)],
  ] as const) {
    const count = cells + 2 * margin;
    const geometry = new PlaneGeometry(count, count, count, count);
    const material = new MeshBasicNodeMaterial({
      transparent: true,
      forceSinglePass: true,
      side: DoubleSide,
      blending: AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    const t = attribute<"vec3">("position", "vec3")
      .xy.add(0.5 * cells + 0.5)
      .div(cells);
    const p = t.mul(patch);
    // A box filter over four bilinear taps smooths facet slopes at each slice's spacing.
    const h = patch / (cells * 2);
    const read = (x: number, y: number) =>
      sampleBilinear(maps.slope(2), size, patch, p.x.add(x), p.y.add(y)).xy;
    const slope = read(-h, -h).add(read(-h, h)).add(read(h, -h)).add(read(h, h)).mul(0.25);
    const ray = refract(
      sun.negate(),
      vec3(slope.x.negate(), 1, slope.y.negate()).normalize(),
      float(1 / 1.33),
    );
    const d = ray.xz
      .div(ray.y.negate().max(0.05))
      .sub(flat.xz.div(flat.y.negate()))
      .mul(depth / patch)
      .clamp(-margin / cells, margin / cells);
    const old = varying(t.mul(resolution));
    const a = dFdx(old);
    const b = dFdy(old);
    material.vertexNode = vec4(t.add(d).mul(2).sub(1).mul(vec2(1, -1)), 0, 1);
    material.fragmentNode = vec4(mask.mul(a.x.mul(b.y).sub(a.y.mul(b.x)).abs().min(16)), 1);
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    meshes.push(mesh);
    scene.add(mesh);
  }
  const image = texture(target.texture);
  return {
    render(renderer: WebGPURenderer) {
      const state = RendererUtils.resetRendererState(
        renderer,
        RendererUtils.saveRendererState(renderer),
      );
      try {
        renderer.setMRT(null);
        renderer.setRenderTarget(target);
        renderer.setClearColor(0, 0);
        renderer.autoClear = true;
        renderer.render(scene, camera);
      } finally {
        RendererUtils.restoreRendererState(renderer, state);
      }
    },
    at(point: Node<"vec3">, depth: Node<"float">) {
      const entry = point.xz.sub(flat.xz.mul(depth.div(flat.y.negate())));
      const v = image.sample(entry.div(patch));
      const shallow = mix(v.r, v.g, depth.sub(1.5).div(2.5).clamp());
      return mix(shallow, v.b, depth.sub(4).div(6).clamp())
        .sub(1)
        .mul(depth.div(1.5).clamp())
        .mul(sun.y.clamp())
        .mul(0.65);
    },
    dispose() {
      target.dispose();
      for (const m of meshes) {
        m.geometry.dispose();
        m.material.dispose();
      }
    },
  };
}
