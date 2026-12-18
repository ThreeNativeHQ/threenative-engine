// Editable makeup layered onto the existing skin graph.
import {
  abs,
  attribute,
  clamp,
  dFdx,
  dFdy,
  dot,
  exp,
  float,
  length,
  max,
  mix,
  positionGeometry,
  positionView,
  pow,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  Color,
  type ColorRepresentation,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  type MeshPhysicalNodeMaterial,
  type Node,
  RGFormat,
  RedFormat,
  type Texture,
} from "three/webgpu";

export interface IPortraitMakeupMaterial {
  readonly foundation?: Texture;
  readonly blush?: Texture;
  readonly eyes?: Texture;
  readonly lipstick?: Texture;
  readonly relief?: Texture;
  readonly foundationTint?: ColorRepresentation;
  readonly concealerTint?: ColorRepresentation;
  readonly blushTint?: ColorRepresentation;
  readonly shadowTint?: ColorRepresentation;
  readonly linerTint?: ColorRepresentation;
  readonly lipstickTint?: ColorRepresentation;
  readonly coverage?: number;
  readonly metallic?: number;
  readonly gloss?: number;
  readonly lipReliefStrength?: number;
  readonly useLipBand?: boolean;
  readonly usePeriocular?: boolean;
}

/**
 * Upload a painter's R or RG byte mask as a linear texture.
 * @situation use the procedural makeup painter output directly on skin
 * @example const lipstick = createMakeupMask(await paintMakeup("Cupid"));
 */
export function createMakeupMask(mask: {
  readonly size: number;
  readonly channels: number;
  readonly data: Uint8Array;
}): DataTexture {
  const { size, channels, data } = mask;
  if (
    !Number.isInteger(size) ||
    size <= 0 ||
    (channels !== 1 && channels !== 2) ||
    data.length !== size * size * channels
  )
    throw new RangeError("Invalid makeup mask");
  const map = new DataTexture(
    Uint8Array.from(data),
    size,
    size,
    channels === 1 ? RedFormat : RGFormat,
  );
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

const one = float(1);
function tint(value: ColorRepresentation) {
  const { r, g, b } = new Color(value);
  return vec3(r, g, b);
}

/**
 * Apply painter masks and a finite-layer Kubelka–Munk lip coating to a skin graph.
 * @situation apply editable foundation, blush, eye pigment, and lipstick on dermal skin
 * @example applyPortraitMakeup(skin, { lipstick, lipstickTint: "#9b3140" });
 */
export function applyPortraitMakeup(
  material: MeshPhysicalNodeMaterial,
  options: IPortraitMakeupMaterial,
): void {
  const {
    foundation,
    blush,
    eyes,
    lipstick,
    relief,
    foundationTint = 0xb6806e,
    concealerTint = 0xc9917e,
    blushTint = 0xa6434a,
    shadowTint = 0x75414e,
    linerTint = 0x2d2024,
    lipstickTint = 0x973749,
    coverage = 0.75,
    metallic = 0,
    gloss = 0.6,
    lipReliefStrength = 0.35,
    useLipBand = false,
    usePeriocular = false,
  } = options;
  if (![coverage, metallic, gloss, lipReliefStrength].every(Number.isFinite))
    throw new RangeError("Invalid portrait makeup settings");
  const point = uv();
  const strength = float(Math.min(1, Math.max(0, coverage)));
  const baseColor = material.colorNode
    ? vec4(material.colorNode as Node<"vec4">)
    : vec4(tint(material.color), 1);
  let surface: Node<"vec3"> = baseColor.rgb;
  let powder: Node<"float"> = float(0);
  if (foundation) {
    const mask = texture(foundation, point).rg.mul(strength);
    surface = mix(mix(surface, tint(foundationTint), mask.r), tint(concealerTint), mask.g);
    powder = max(mask.r, mask.g);
  }
  if (blush) {
    const mask = texture(blush, point).r.mul(strength);
    surface = mix(surface, tint(blushTint), mask);
    powder = max(powder, mask);
  }
  if (eyes) {
    const mask = texture(eyes, point).rg.mul(strength);
    surface = mix(mix(surface, tint(shadowTint), mask.r), tint(linerTint), mask.g);
    powder = max(powder, max(mask.r, mask.g));
  }
  const band = useLipBand ? attribute<"vec3">("lipBand", "vec3") : vec3(2, 0.5, 1);
  const vermilion = useLipBand ? smoothstep(-0.8, 1.2, band.x).mul(band.z) : float(0);
  surface = surface.mul(mix(vec3(1), vec3(0.99, 0.52, 0.59), vermilion));
  const layer = lipstick
    ? texture(lipstick, point)
        .r.mul(strength)
        .mul(useLipBand ? vermilion : 1)
    : float(0);
  if (lipstick) {
    const dye = clamp(
      tint(lipstickTint).mul(
        dot(surface, vec3(0.59, 0.31, 0.1))
          .mul(0.45)
          .add(0.61),
      ),
      0.001,
      0.985,
    );
    const optical = pow(max(vec3(1e-5), vec3(one.sub(layer))), vec3(0.48, 0.84, 0.71));
    const dyeSquared = dye.mul(dye);
    const opticalSquared = optical.mul(optical);
    const denominator = vec3(1).sub(dyeSquared.mul(opticalSquared));
    const reflectance = dye.mul(vec3(1).sub(opticalSquared)).div(denominator);
    const transmittance = vec3(1).sub(dyeSquared).mul(optical).div(denominator);
    surface = reflectance.add(
      transmittance
        .mul(transmittance)
        .mul(surface)
        .div(max(vec3(0.001), vec3(1).sub(surface.mul(reflectance)))),
    );
  }
  let roughness: Node<"float"> = mix(
    (material.roughnessNode as Node<"float"> | null) ?? float(material.roughness),
    0.64,
    powder.mul(0.56),
  );
  if (relief) {
    const lipUV = useLipBand
      ? vec2(positionGeometry.x.div(0.0508).add(0.5), band.y.mul(-0.5).add(0.5))
      : point;
    const furrow = texture(relief, lipUV).r.sub(128 / 255);
    const dx = dFdx(band.y);
    const dy = dFdy(band.y);
    const rest = dFdx(positionGeometry).mul(dy).sub(dFdy(positionGeometry).mul(dx));
    const posed = dFdx(positionView).mul(dy).sub(dFdy(positionView).mul(dx));
    const stretch = length(posed).div(max(0.00000001, length(rest)));
    const gain = useLipBand ? clamp(one.sub(stretch).mul(1.35), -0.56, 0.45).add(1) : float(1);
    const contrast = furrow.mul(gain).mul(lipReliefStrength).mul(max(layer, vermilion));
    surface = surface.mul(contrast.add(1));
    roughness = clamp(roughness.add(abs(contrast)), 0.1, 1);
  }
  if (usePeriocular) {
    const shade = clamp(attribute<"float">("periocularAO", "float"), 0, 1);
    surface = surface.mul(vec3(1).sub(vec3(0.52, 0.68, 0.63).mul(shade)));
    const px = abs(positionGeometry.x).mul(1000);
    const py = positionGeometry.y.mul(1000).sub(1600);
    const dx = px.sub(34);
    const lower = dx
      .mul(dx)
      .mul(smoothstep(35, 43, px).mul(0.002).add(0.019))
      .add(3.1);
    const distance = py.sub(lower).div(0.45);
    const wet = exp(distance.mul(distance).negate())
      .mul(smoothstep(20, 25, px))
      .mul(one.sub(smoothstep(42, 46, px)))
      .mul(smoothstep(0.093, 0.096, positionGeometry.z));
    roughness = mix(roughness, 0.318, wet);
  }
  material.colorNode = vec4(surface, baseColor.a);
  material.roughnessNode = mix(roughness, clamp(float(0.74 - 0.49 * gloss), 0.1, 0.9), layer);
  material.metalnessNode = mix(
    (material.metalnessNode as Node<"float"> | null) ?? float(material.metalness),
    clamp(float(metallic), 0, 1),
    max(powder, layer),
  );
  material.clearcoatNode = max(
    (material.clearcoatNode as Node<"float"> | null) ?? float(material.clearcoat),
    layer.mul(clamp(float(gloss), 0, 1)),
  );
  material.sheenNode = ((material.sheenNode as Node<"vec3"> | null) ?? vec3(material.sheen)).mul(
    one.sub(max(powder, layer).mul(0.7)),
  );
}
