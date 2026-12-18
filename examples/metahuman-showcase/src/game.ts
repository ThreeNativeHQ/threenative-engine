import { type ICtx, Scene, type SceneFrame, defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import { type IMomentumBody, loadMomentumBody } from "@threenative/metahuman/body";
import {
  bakeMandrelJewelry,
  fitTailoredGarment,
  garmentBinder,
  silverJewelry,
} from "@threenative/metahuman/clothing";
import { conformScan } from "@threenative/metahuman/conform";
import { hairGuides, hairStations, hairStride, preset } from "@threenative/metahuman/hair";
import { createHeadSculpt } from "@threenative/metahuman/head";
import { buildCornealSphere } from "@threenative/metahuman/head/portrait";
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshNormalMaterial,
} from "three";
import { faceFixture } from "./face-fixture.js";

interface IShowcaseState extends Record<string, unknown> {
  bodyMetres: number;
  faceMetres: number;
  eyeVertices: number;
  hairSegments: number;
  wardrobeParts: number;
  jewelryTriangles: number;
  fitRmsMetres: number;
  exportBytes: number;
}

function difference(a: Float32Array, b: Float32Array) {
  return a.reduce(
    (largest, value, index) => Math.max(largest, Math.abs(value - (b[index] as number))),
    0,
  );
}

function surface(positions: Float32Array, triangles: Uint32Array, color?: string) {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(triangles, 1));
  geometry.computeVertexNormals();
  return new Mesh(
    geometry,
    color
      ? new MeshBasicMaterial({ color, side: DoubleSide })
      : new MeshNormalMaterial({ side: DoubleSide }),
  );
}

class Showcase extends Scene<IShowcaseState> {
  static override readonly initialState: IShowcaseState = {
    bodyMetres: 0,
    faceMetres: 0,
    eyeVertices: 0,
    hairSegments: 0,
    wardrobeParts: 0,
    jewelryTriangles: 0,
    fitRmsMetres: 1,
    exportBytes: 0,
  };

  #body?: IMomentumBody;
  #fitRms = 1;

  override async load() {
    this.#body = await loadMomentumBody({ url: "./assets/momentum.fmr" });
    const triangles = Uint32Array.of(0, 1, 2);
    const positions = Float32Array.of(-0.5, 0, 0, 0.5, 0, 0, 0, 1, 0);
    const fit = conformScan({
      mode: "template",
      template: { positions, triangles },
      scan: { positions: Float32Array.of(-0.5, 0, 0, 0.5, 0, 0, 0, 1.25, 0), triangles },
      evaluate: (values) =>
        positions.map((value, i) => (i === 7 ? value + (values[0] as number) : value)),
      jacobian: () => [Float64Array.of(0, 0, 0, 0, 0, 0, 0, 1, 0)],
      initial: Float64Array.of(0),
    });
    this.#fitRms = fit.rmsMetres;
  }

  override enter(ctx: ICtx<IShowcaseState>): SceneFrame<IShowcaseState> {
    const body = this.#body;
    if (!body) throw new Error("Character body did not load");
    ctx.camera.position.set(0.4, 1.25, 3.2);
    ctx.camera.lookAt(0, 0.91, 0);
    const neutral = body.evaluate({ height: 170 }).positions.slice();
    ctx.add(surface(neutral, body.indices));

    const sculpt = body.evaluate({ height: 182, muscle: 35, frame: -20 });
    const posed = surface(sculpt.positions, body.indices);
    posed.position.x = -0.5;
    ctx.add(posed);
    const face = faceFixture();
    const head = createHeadSculpt(face);
    const baseFace = head.fit().positions.slice();
    const fittedFace = head.fit({
      precision: { version: 1, points: { 279: [0, 0, 2, 8] } },
    }).positions;
    ctx.add(surface(fittedFace, face.triangles, "#b48d79"));

    let eyeVertices = 0;
    for (const side of [-1, 1]) {
      const cornea = buildCornealSphere([-0.37 * side, -1.18]);
      cornea.translate(0.031 * side, 1.645, 0.112);
      eyeVertices += cornea.getAttribute("position").count;
      ctx.add(new Mesh(cornea, new MeshBasicMaterial({ color: "#a4bfb4" })));
    }
    const hair = preset("bob");
    const segments: number[] = [];
    for (let guide = 0; guide < hairGuides; guide += 8) {
      const start = guide * hairStride;
      for (let station = 1; station < hairStations; station++) {
        const i = start + 3 * station;
        segments.push(...hair.src.subarray(i - 3, i + 3));
      }
    }
    const strands = new BufferGeometry();
    strands.setAttribute("position", new BufferAttribute(Float32Array.from(segments), 3));
    ctx.add(new LineSegments(strands, new LineBasicMaterial({ color: "#39271c" })));

    const garmentBody = {
      positions: sculpt.positions,
      triangles: body.indices,
      joints: new Uint16Array((sculpt.positions.length / 3) * 4),
      weights: Float32Array.from({ length: (sculpt.positions.length / 3) * 4 }, (_, i) =>
        i % 4 === 0 ? 1 : 0,
      ),
    };
    const garment = fitTailoredGarment("jacket", garmentBody);
    for (const part of garment.parts)
      ctx.add(surface(part.positions, part.triangles, part.material.color));
    const design = silverJewelry.designs[0];
    if (!design) throw new Error("No jewelry recipe");
    const jewel = bakeMandrelJewelry(design);
    const metal = surface(jewel.positions, jewel.indices, jewel.material.color);
    metal.position.set(0.13, 1.36, 0.15);
    ctx.add(metal);
    const glb = garmentBinder(garmentBody, garment.parts, [
      { name: "Root", parent: -1, matrix: new Matrix4() },
    ]);
    if (new DataView(glb.buffer, glb.byteOffset).getUint32(0, true) !== 0x46546c67)
      throw new Error("Invalid wardrobe GLB");
    const metrics = {
      bodyMetres: difference(neutral, sculpt.positions),
      faceMetres: difference(baseFace, fittedFace),
      eyeVertices,
      hairSegments: segments.length / 6,
      wardrobeParts: garment.parts.length,
      jewelryTriangles: jewel.indices.length / 3,
      fitRmsMetres: this.#fitRms,
      exportBytes: glb.length,
    };
    return (frame) => {
      if (!frame.input.justPressed("showcase")) return;
      frame.state.set(metrics);
    };
  }
}

export default defineGame<IShowcaseState>({
  input: { showcase: { keys: ["Space"] } },
  plugins: [playtest()],
  renderer: { preferWebGPU: true },
  scenes: { showcase: Showcase },
  start: "showcase",
});
