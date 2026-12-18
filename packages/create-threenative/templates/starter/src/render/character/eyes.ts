// Editable portrait lighting and optical controls for the starter kit.
import {
  abs,
  attribute,
  cameraProjectionMatrix,
  clamp,
  dot,
  exp,
  float,
  floor,
  fract,
  fwidth,
  int,
  length,
  max,
  mix,
  modelViewMatrix,
  normalMap,
  normalViewGeometry,
  positionGeometry,
  positionLocal,
  positionViewDirection,
  refract,
  sin,
  smoothstep,
  sqrt,
  step,
  texture,
  transformNormalToView,
  uniform,
  uniformArray,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
  viewportSize,
} from "three/tsl";
import {
  Color,
  type ColorRepresentation,
  DataTexture,
  DoubleSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial,
  type Node,
  SRGBColorSpace,
  type Texture,
  Vector2,
  Vector3,
} from "three/webgpu";

export interface IPortraitEyeMaterial {
  readonly atlas: Texture;
  readonly detail?: Texture;
  readonly creator?: boolean;
  readonly centreMm?: Vector2;
  readonly radiusMm?: number;
  readonly depth?: number;
  readonly wetness?: number;
  readonly lidSpanMm?: Vector2;
  readonly lightDirection?: Vector3;
  readonly causticStrength?: number;
}

/**
 * Upload portrait atlas planes with sRGB pigment and linear optical detail.
 * @situation bind a procedural or Creator bake to the editable cornea material
 * @example const maps = createPortraitEyeTextures(baked); const eye = createEyeMaterial(maps);
 */
export function createPortraitEyeTextures(baked: {
  readonly size: number;
  readonly pigment: Uint8Array;
  readonly detail?: Uint8Array;
  readonly centreMm: readonly [number, number];
  readonly irisRadiusMm: number;
}) {
  const { size, pigment, detail, centreMm, irisRadiusMm } = baked;
  if (
    !Number.isInteger(size) ||
    size <= 0 ||
    pigment.length !== size * size * 4 ||
    (detail && detail.length !== pigment.length) ||
    centreMm.length !== 2 ||
    !centreMm.every(Number.isFinite) ||
    !Number.isFinite(irisRadiusMm) ||
    irisRadiusMm <= 0
  )
    throw new RangeError("Invalid portrait eye atlas");
  function upload(bytes: Uint8Array, srgb: boolean): DataTexture {
    const map = new DataTexture(Uint8Array.from(bytes), size, size);
    if (srgb) map.colorSpace = SRGBColorSpace;
    map.magFilter = LinearFilter;
    map.minFilter = LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    map.needsUpdate = true;
    return map;
  }
  return {
    atlas: upload(pigment, true),
    detail: detail ? upload(detail, false) : undefined,
    creator: detail !== undefined,
    centreMm: new Vector2(...centreMm),
    radiusMm: irisRadiusMm,
  };
}

const one = float(1);
const gaussian = (x: Node<"float">): Node<"float"> => exp(x.mul(x).negate());

/**
 * Build a physical eye graph with independently moving pupil and 33 lid samples.
 * @situation shade a corneal globe with refracted iris, socket shadow and tear film
 * @example const { material, pupil } = createEyeMaterial({ atlas }); pupil.value = 0.015;
 */
export function createEyeMaterial(options: IPortraitEyeMaterial) {
  const {
    atlas,
    detail,
    creator = false,
    centreMm = new Vector2(0.37, -1.18),
    radiusMm = 6.04,
    depth = 0.5,
    wetness = 0.8,
    lidSpanMm = new Vector2(-12, 24),
    lightDirection = new Vector3(-0.4, 0.65, 0.65),
    causticStrength = 0.34,
  } = options;
  if (
    ![
      centreMm.x,
      centreMm.y,
      lidSpanMm.x,
      lidSpanMm.y,
      radiusMm,
      depth,
      wetness,
      lightDirection.x,
      lightDirection.y,
      lightDirection.z,
      causticStrength,
    ].every(Number.isFinite) ||
    radiusMm <= 0 ||
    lidSpanMm.y <= 0 ||
    lightDirection.lengthSq() === 0
  )
    throw new RangeError("Invalid portrait eye material settings");
  const material = new MeshPhysicalNodeMaterial();
  material.name = "Cornea and iris";
  material.ior = creator ? 1.41 : 1.336;
  material.roughness = 0.34;
  const pupil = uniform(0);
  const blink = uniform(0);
  const coordinates = uv();
  const q = coordinates.sub(0.5).mul(26.18).sub(vec2(centreMm));
  const radius = length(q).div(radiusMm);
  const front = step(0, positionGeometry.z);
  const dome = q.div(radiusMm * 1.39);
  const cap = vec3(dome, sqrt(max(0.01, one.sub(dot(dome, dome))))).normalize();
  const basisX = transformNormalToView(vec3(1, 0, 0));
  const basisY = transformNormalToView(vec3(0, 1, 0));
  const basisZ = transformNormalToView(vec3(0, 0, 1));
  const view = vec3(
    dot(positionViewDirection, basisX),
    dot(positionViewDirection, basisY),
    dot(positionViewDirection, basisZ),
  );
  const eta = one.div(float(material.ior));
  const ray = refract(view.negate(), cap, eta);
  const axial = refract(vec3(0, 0, -1), cap, eta);
  const chamber = max(0, one.sub(radius.mul(radius)))
    .mul(1.05 + 3.1 * Math.max(0, Math.min(1, depth)))
    .mul(front);
  const travel = ray.xy
    .div(max(0.32, ray.z.negate()))
    .sub(axial.xy.div(max(0.32, axial.z.negate())))
    .mul(chamber);
  const inner = q.add(travel);
  const pulse = inner
    .mul(clamp(pupil, -0.45, 0.45))
    .mul(one.sub(smoothstep(0.33, 0.94, length(inner).div(radiusMm))))
    .mul(front);
  const through = coordinates.add(travel.sub(pulse).div(26.18));
  const stroma = texture(atlas, through);
  const fibres = texture(atlas, through.sub(travel.mul(0.105 / 26.18)));
  const corneal = one.sub(smoothstep(0.78, 1.12, radius)).mul(front);
  const tissue = mix(stroma.rgb, fibres.rgb, fibres.a.mul(0.33)).mul(
    stroma.a
      .sub(0.5)
      .mul(creator ? 0.08 : 0.39)
      .add(1),
  );

  const lidRows = Array.from({ length: 33 }, (_, i) => {
    const d = (i / 16 - 1) ** 2;
    return new Vector2(5.3 - 3.6 * d, -4 + 2.1 * d);
  });
  const lids = uniformArray<"vec2">(lidRows, "vec2");
  const lidPoint = positionGeometry.xy.mul(1000);
  const across = clamp(lidPoint.x.sub(lidSpanMm.x).div(lidSpanMm.y), 0, 0.99999);
  const slot = across.mul(32);
  const row = int(floor(slot));
  const lid = mix(lids.element(row), lids.element(row.add(1)), fract(slot));
  const closure = clamp(blink, 0, 1);
  const upper = mix(lid.x, lid.y, closure);
  const above = upper.sub(lidPoint.y);
  const below = lidPoint.y.sub(lid.y);
  const open = smoothstep(0.12, 2.8, upper.sub(lid.y)).mul(front);
  const corners = smoothstep(0.02, 0.31, across).mul(one.sub(smoothstep(0.76, 1, across)));
  const contact = smoothstep(-0.6, 4.8, above)
    .mul(0.84)
    .add(0.16)
    .mul(smoothstep(-0.13, 1.87, below).mul(0.67).add(0.33))
    .mul(mix(0.47, 1, corners));
  material.colorNode = vec4(
    tissue
      .mul(mix(1, contact, front))
      .mul(mix(vec3(1.23, 0.77, 0.74), vec3(1), mix(1, corners, front))),
    1,
  );
  const tangent = detail ? texture(detail, through).xy.mul(2).sub(1) : vec2(0);
  const irisNormal = transformNormalToView(vec3(q.mul(-0.049).add(tangent), 1).normalize());
  material.normalNode = mix(normalViewGeometry, irisNormal, corneal).normalize();
  material.clearcoatNormalNode = mix(
    normalViewGeometry,
    transformNormalToView(cap),
    corneal,
  ).normalize();
  const visible = smoothstep(-0.27, 0.66, above)
    .mul(smoothstep(-0.19, 0.67, below))
    .mul(open);
  const wet = Math.max(0, Math.min(1, wetness));
  material.clearcoatNode = visible.mul(mix(0.18, 1, corneal)).mul(wet);
  material.clearcoatRoughness = 0.12;

  const source = vec3(lightDirection.clone().normalize());
  const irisPoint = inner.div(radiusMm);
  const crescent = smoothstep(0.08, 0.48, dot(irisPoint, source.xy).negate())
    .mul(max(0, source.z))
    .mul(gaussian(length(irisPoint).sub(0.68).div(0.21)));
  const line = below.sub(0.25).sub(sin(across.mul(41)).mul(0.035));
  const aa = max(0.04, fwidth(below).mul(0.55));
  const meniscus = gaussian(line.div(aa.add(0.065)))
    .mul(0.11)
    .div(aa.add(0.065))
    .add(gaussian(line.sub(0.12).div(aa.add(0.24))).mul(0.14));
  material.emissiveNode = tissue
    .mul(crescent.mul(corneal).mul(visible).mul(Math.max(0, causticStrength)))
    .add(vec3(0.075, 0.098, 0.12).mul(meniscus.mul(open).mul(corners).mul(wet)));
  return {
    material,
    pupil,
    blink,
    lids: {
      get value() {
        return lidRows;
      },
      set value(samples: readonly Vector2[]) {
        if (
          samples.length !== 33 ||
          !samples.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
        )
          throw new RangeError("Eye opening requires 33 finite samples");
        for (const [i, point] of lidRows.entries()) {
          const sample = samples[i];
          if (!sample) throw new RangeError("Missing eye opening sample");
          point.copy(sample);
        }
      },
    },
  };
}

/**
 * Build the eye shell's four-edge occlusion with a 16-tap Vogel disk.
 * @situation shade the perimeter of the eyeball against the eyelid opening
 * @example const shell = createEyeShellMaterial(mask);
 */
export function createEyeShellMaterial(mask: Texture, blurRadius = 0.007, opacity = 0.72) {
  const material = new MeshBasicNodeMaterial({
    color: 0x503337,
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
  });
  const point = uv();
  let blurred: Node<"float"> = float(0);
  for (let tap = 0; tap < 16; tap++) {
    const turn = tap * 2.3999632297;
    const radius = blurRadius * Math.sqrt((tap + 0.5) / 16);
    blurred = blurred.add(
      texture(mask, point.add(vec2(Math.cos(turn) * radius, Math.sin(turn) * radius))).r,
    );
  }
  const edge = smoothstep(0.06, 0.31, point.x)
    .mul(smoothstep(0.06, 0.31, one.sub(point.x)))
    .mul(smoothstep(0.01, 0.3, point.y))
    .mul(smoothstep(0.01, 0.28, one.sub(point.y)));
  material.opacityNode = one.sub(edge).mul(blurred.div(16)).mul(opacity);
  return material;
}

/**
 * Build a narrow glossy tear-film material using repeating tangent normals.
 * @situation shade a lacrimal fluid strip on the posed lower lid
 * @example const film = createLacrimalMaterial(tearNormal);
 */
export function createLacrimalMaterial(map: Texture, roughness = 0.07) {
  const material = new MeshPhysicalNodeMaterial({
    color: 0x997477,
    roughness,
    ior: 1.336,
    clearcoat: 1,
    clearcoatRoughness: roughness,
    transparent: true,
    side: DoubleSide,
    depthWrite: false,
  });
  material.normalNode = normalMap(texture(map, uv().mul(vec2(3, 1))), vec2(0.38));
  material.opacityNode = smoothstep(0, 0.17, uv().y)
    .mul(one.sub(smoothstep(0.58, 1, uv().y)))
    .mul(smoothstep(0, 0.16, uv().x))
    .mul(one.sub(smoothstep(0.84, 1, uv().x)))
    .mul(0.7);
  return material;
}

/**
 * Build an antialiased portrait ribbon material with subpixel brow width compensation.
 * @situation shade brow or lash strands without hard alpha-test shimmer
 * @example const lash = createPortraitFibreMaterial("lash", 0x34211d);
 */
export function createPortraitFibreMaterial(
  kind: "brow" | "lash",
  color: ColorRepresentation = 0x34211d,
) {
  const material = new MeshPhysicalNodeMaterial({
    color: new Color(color),
    roughness: kind === "brow" ? 0.67 : 0.77,
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
  });
  const across = abs(uv().x.sub(0.5)).mul(2);
  const aa = clamp(fwidth(across), 0.025, 1);
  const edge = one.sub(smoothstep(one.sub(aa), one.add(aa), across));
  const tips = one.sub(smoothstep(0.59, 1, uv().y).mul(0.84));
  let expansion: Node<"float"> = float(1);
  if (kind === "brow") {
    const offset = attribute<"vec3">("browOffset", "vec3");
    const centre = positionLocal.sub(offset);
    const transform = cameraProjectionMatrix.mul(modelViewMatrix);
    const a = transform.mul(vec4(centre, 1));
    const b = transform.mul(vec4(positionLocal, 1));
    const width = length(
      a.xy
        .div(max(0.0001, abs(a.w)))
        .sub(b.xy.div(max(0.0001, abs(b.w))))
        .mul(viewportSize),
    );
    const factor = clamp(one.div(max(0.001, width)), 1, 12);
    expansion = varying(factor);
    material.positionNode = centre.add(offset.mul(factor));
  }
  material.opacityNode = edge.mul(tips).div(expansion);
  return material;
}
