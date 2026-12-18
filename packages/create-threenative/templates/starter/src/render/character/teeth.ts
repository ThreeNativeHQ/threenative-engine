import type { Texture, Vector2, Vector3, Vector4 } from "three";
import {
  Fn,
  Loop,
  attribute,
  cameraWorldMatrix,
  clamp,
  dot,
  exp,
  float,
  modelWorldMatrixInverse,
  normalLocal,
  normalView,
  positionLocal,
  positionViewDirection,
  smoothstep,
  step,
  transformDirection,
  uniform,
  uniformArray,
  varying,
  vec3,
} from "three/tsl";
import { DoubleSide, MeshPhysicalNodeMaterial, type Node } from "three/webgpu";

interface ITeethMaps {
  readonly map: Texture;
  readonly normalMap: Texture;
  readonly roughnessMap: Texture;
}

interface IOralLighting {
  /** Lip aperture and crown spheres use the same head-local space as the posed vertices. */
  readonly centre: Vector3;
  readonly opening: Vector2;
  readonly crowns: Vector4[];
}

interface IDirectInput {
  readonly lightDirection: Node<"vec3">;
  readonly lightColor: Node<"vec3">;
  readonly reflectedLight: { readonly directDiffuse: Node<"vec3"> };
}

interface ILightingModel {
  direct(input: IDirectInput, builder: unknown): void;
}

/**
 * Editable enamel and gingiva shading. Supply the surface atlas for pigment, striae, pits
 * and roughness, and the posed surface's color, tissue and crownId vertex attributes.
 */
export function createTeethMaterial(maps: ITeethMaps, light: IOralLighting) {
  if (light.crowns.length !== 28) throw new Error("Oral shading requires 28 crown spheres");
  const material = new MeshPhysicalNodeMaterial({
    name: "Enamel and gingiva",
    map: maps.map,
    normalMap: maps.normalMap,
    roughnessMap: maps.roughnessMap,
    vertexColors: true,
    side: DoubleSide,
    roughness: 1,
    ior: 1.48,
    metalness: 0,
  });

  const centre = uniform(light.centre);
  const opening = uniform(light.opening);
  const spheres = uniformArray<"vec4">(light.crowns, "vec4");
  const crownId = attribute("crownId", "float");
  const tissue = attribute("tissue", "vec4");
  const point = positionLocal.sub(centre);
  const blocking = varying(
    Fn(() => {
      const total = float(0).toVar();
      const row = step(13.5, crownId);
      const column = crownId.sub(row.mul(14));
      Loop(28, ({ i }) => {
        const id = float(i);
        const otherRow = step(13.5, id);
        const distance = column.sub(id.sub(otherRow.mul(14))).abs();
        const adjacent = step(0.5, distance).mul(float(1).sub(step(1.5, distance)));
        const opposing = float(1).sub(step(2.5, distance));
        const otherArch = row.sub(otherRow).abs();
        const candidate = adjacent.mul(float(1).sub(otherArch)).add(opposing.mul(otherArch));
        const sphere = spheres.element(i);
        const offset = sphere.xyz.sub(positionLocal);
        const d2 = dot(offset, offset).max(1e-10);
        const coverage = sphere.w.mul(sphere.w).div(d2).min(1);
        const facing = clamp(dot(offset, normalLocal).div(d2.sqrt()).mul(0.703).add(0.297), 0, 1);
        total.addAssign(coverage.mul(coverage).mul(facing).mul(candidate));
      });
      return float(1)
        .sub(exp(total.mul(-2.8)))
        .mul(step(0, crownId));
    })(),
  );

  const oralLight = (direction: Node<"vec3">) => {
    const local = transformDirection(
      transformDirection(direction, cameraWorldMatrix),
      modelWorldMatrixInverse,
    );
    const travel = point.z.negate().max(0).div(local.z.max(0.0001));
    const hit = point.xy.add(local.xy.mul(travel));
    return float(1)
      .sub(smoothstep(0.55, 1.45, hit.div(opening.max(0.0001)).length()))
      .mul(smoothstep(0.03, 0.4, local.z));
  };
  const teeth = float(1).sub(step(0.5, tissue.x));
  const incisal = float(1)
    .sub(smoothstep(0.08, 0.47, tissue.y))
    .mul(teeth);
  const collar = float(1)
    .sub(smoothstep(0.025, 1.31, tissue.w))
    .mul(teeth);
  material.clearcoatNode = teeth.mul(0.38).mul(float(1).sub(collar.mul(0.65)));
  material.clearcoatRoughnessNode = float(0.22);
  material.aoNode = float(1)
    .sub(blocking.mul(0.68))
    .mul(smoothstep(-0.046, -0.002, point.z).mul(0.51).add(0.29));

  const shaded = material as unknown as { setupLightingModel(builder: unknown): ILightingModel };
  const setup = shaded.setupLightingModel.bind(material);
  shaded.setupLightingModel = (builder) => {
    const model = setup(builder);
    const direct = model.direct;
    model.direct = function (input, callBuilder) {
      const attenuation = oralLight(input.lightDirection).mul(float(1).sub(blocking.mul(0.68)));
      const incoming = input.lightColor.mul(attenuation);
      direct.call(this, { ...input, lightColor: incoming }, callBuilder);
      const grazing = float(1).sub(smoothstep(0.05, 0.86, dot(normalView, positionViewDirection)));
      const through = dot(normalView, input.lightDirection).negate().max(0);
      input.reflectedLight.directDiffuse.addAssign(
        incoming.mul(vec3(0.84, 0.91, 1)).mul(incisal.mul(grazing).mul(through).mul(0.21)),
      );
    };
    return model;
  };
  return { material };
}
