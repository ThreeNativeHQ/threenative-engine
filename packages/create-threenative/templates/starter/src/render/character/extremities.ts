// Editable hand, foot and nail look. The skin detail layers onto the dermal skin graph; the nail
// plate is its own keratin material. Every value is a named option on the call.
import {
  BRDF_Lambert,
  Fn,
  Loop,
  attribute,
  cameraViewMatrix,
  clamp,
  diffuseColor,
  dot,
  exp,
  float,
  max,
  mix,
  modelViewMatrix,
  normalView,
  normalize,
  positionView,
  positionViewDirection,
  pow,
  reflectVector,
  smoothstep,
  uniform,
  uniformArray,
  vec3,
  vec4,
} from "three/tsl";
import {
  Color,
  type ColorRepresentation,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshPhysicalNodeMaterial,
  type Node,
  RepeatWrapping,
  type Texture,
  Vector2,
  Vector4,
} from "three/webgpu";

/** Look defaults; each one is overridable on the call that reads it. */
export const EXTREMITY_LOOK = {
  /** Blue-shifted absorption of dorsal blood, per unit vein absorb. */
  veinStrength: 0.9,
  /** Height gain of the vein crest in the normal (dimensionless chart slope). */
  veinRelief: 0.32,
  /** Gain on the analytic tendon, ankle and lateral slopes. */
  reliefGain: 1,
  /** Darkening of the nail-groove pad crevice (nail contact field). */
  contactShade: 0.62,
  /** Darkening between neighbouring toes (oriented-disk occlusion). */
  occlusionShade: 0.5,
  /** Yellowing and pallor where the sole presses on the floor. */
  pressureBlanch: 0.45,
  nailBed: "#c4766c",
  nailEdge: "#efe4d6",
  nailScatter: "#d8b5a6",
  nailRoughness: 0.32,
  /** Keratin clear sheen: weight and roughness of the coat lobe. */
  sheen: 0.9,
  sheenRoughness: 0.07,
  /** Fraction of background seen through the free edge beyond the fingertip. */
  clarity: 0.45,
} as const;

const rgb = (value: ColorRepresentation) => {
  const { r, g, b } = new Color(value);
  return vec3(r, g, b);
};

// Effective keratin extinction including scatter, mm^-1; longer wavelengths reach the bed.
const KERATIN_LOSS = vec3(0.35, 0.55, 0.73);

interface IDirectInput {
  readonly lightDirection: Node<"vec3">;
  readonly lightColor: Node<"vec3">;
  readonly reflectedLight: { readonly directDiffuse: Node<"vec3"> };
}

interface ILightingModel {
  direct(input: IDirectInput, builder: unknown): void;
}

export interface IExtremityDetailOptions {
  readonly veinStrength?: number;
  readonly veinRelief?: number;
  readonly reliefGain?: number;
  readonly contactShade?: number;
  readonly occlusionShade?: number;
  readonly pressureBlanch?: number;
}

/**
 * Layer hand and foot detail onto a skin material. Reads three packed vertex attributes:
 * `extremityField` (toe occlusion, nail-groove contact, plantar pressure, unused),
 * `extremityVein` (object-space vein height gradient, absorb) and
 * `extremityRelief` (object-space tendon and ankle slope, recess).
 * @situation give hands and feet veins, analytic contours, nail-groove AO and plantar blanching
 * @example applyExtremityDetail(skin, { veinStrength: 0.6 });
 */
export function applyExtremityDetail(
  material: MeshPhysicalNodeMaterial,
  options: IExtremityDetailOptions = {},
) {
  const look = { ...EXTREMITY_LOOK, ...options };
  const field = attribute("extremityField", "vec4");
  const vein = attribute("extremityVein", "vec4");
  const relief = attribute("extremityRelief", "vec4");

  // Analytic height slopes tilt the shading normal: n' = normalize(n - (g - n (g . n))).
  const slope = relief.xyz.mul(look.reliefGain).add(vein.xyz.mul(look.veinRelief));
  const slopeView = modelViewMatrix.mul(vec4(slope, 0)).xyz;
  const base = (material.normalNode as Node<"vec3"> | null) ?? normalView;
  const tangential = slopeView.sub(base.mul(dot(slopeView, base)));
  material.normalNode = normalize(base.sub(tangential)) as Node<"vec3">;

  // Buried blood absorbs red most; the vein reads blue-grey, never a drawn line.
  const absorb = vein.w.mul(look.veinStrength);
  const veinTint = exp(vec3(0.153, 0.068, 0.047).mul(absorb).negate());
  const shade = float(1)
    .sub(field.y.mul(look.contactShade))
    .mul(float(1).sub(field.x.mul(look.occlusionShade)));
  const recess = float(1).sub(relief.w.mul(0.5));
  const blanch = clamp(field.z, 0, 1).mul(look.pressureBlanch);
  const surface = (material.colorNode as Node<"vec4"> | null) ?? vec4(material.color, 1);
  material.colorNode = vec4(
    surface.rgb
      .mul(veinTint)
      .mul(mix(float(1), shade, 0.55))
      .mul(mix(vec3(1), vec3(1.07, 1.01, 0.88), blanch)),
    surface.a,
  );
  material.aoNode = shade.mul(recess);
  const rough = (material.roughnessNode as Node<"float"> | null) ?? float(material.roughness);
  material.roughnessNode = clamp(rough.add(blanch.mul(0.12)), 0.1, 0.96);
  return material;
}

/**
 * Upload the 128² keratin normal or finish bytes as a repeating linear texture.
 * @situation give nail plates the procedural keratin ridges and roughness
 * @example const normalMap = createKeratinTexture(keratinMaps().normal, 128);
 */
export function createKeratinTexture(data: Uint8Array, size: number): Texture {
  const map = new DataTexture(data, size, size);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

export interface INailMaterialOptions {
  readonly normalMap: Texture;
  readonly roughnessMap: Texture;
  /** Four studio cards as twelve vec4 values (direction/radiance, right/width, up/height). */
  readonly cards: Float32Array;
  readonly bed?: ColorRepresentation;
  readonly edge?: ColorRepresentation;
  readonly scatter?: ColorRepresentation;
  readonly roughness?: number;
  readonly sheen?: number;
  readonly sheenRoughness?: number;
  readonly clarity?: number;
  /** Opposite palm as a diffuse sphere: world centre and radius in metres; radius 0 disables. */
  readonly palm?: Vector4;
  readonly palmColor?: ColorRepresentation;
}

/**
 * Keratin nail plate: Beer-Lambert bed transmission along the view path, an air-backed free
 * edge, profilometry ridges, a clear sheen, palm bounce and elliptical studio catchlights.
 * Reads the plate's `nailFilm` vec4 (free-edge distance mm, top mask, tip, thickness mm).
 * @situation shade raised finger and toe nails from `nailFilmAttributes` and `enamelCards`
 * @example const { material } = createNailMaterial({ normalMap, roughnessMap, cards });
 */
export function createNailMaterial(options: INailMaterialOptions) {
  if (options.cards.length !== 48) throw new Error("Nail shading requires 12 card vec4 values");
  const clarity = options.clarity ?? EXTREMITY_LOOK.clarity;
  const sheenRoughness = options.sheenRoughness ?? EXTREMITY_LOOK.sheenRoughness;
  const material = new MeshPhysicalNodeMaterial({
    name: "Nail plate",
    normalMap: options.normalMap,
    normalScale: new Vector2(0.6, 0.6),
    roughnessMap: options.roughnessMap,
    roughness: options.roughness ?? EXTREMITY_LOOK.nailRoughness,
    metalness: 0,
    ior: 1.55,
    clearcoat: options.sheen ?? EXTREMITY_LOOK.sheen,
    clearcoatRoughness: sheenRoughness,
    transparent: clarity > 0,
  });
  const film = attribute("nailFilm", "vec4");
  const bed = rgb(options.bed ?? EXTREMITY_LOOK.nailBed);
  const edge = rgb(options.edge ?? EXTREMITY_LOOK.nailEdge);
  const scatter = rgb(options.scatter ?? EXTREMITY_LOOK.nailScatter);
  const palm = uniform(options.palm ?? new Vector4(0, 0, 0, 0));
  const palmColor = rgb(options.palmColor ?? "#b98571");
  const cards = uniformArray<"vec4">(
    Array.from(
      { length: 12 },
      (_, i) =>
        new Vector4(
          options.cards[4 * i],
          options.cards[4 * i + 1],
          options.cards[4 * i + 2],
          options.cards[4 * i + 3],
        ),
    ),
    "vec4",
  );

  // The free-edge transition measures about a millimetre on the living bed.
  const air = smoothstep(-0.88, 0.88, film.x)
    .mul(0.69)
    .add(smoothstep(-3.2, 3.2, film.x).mul(0.31))
    .mul(film.y);
  // Round trip through the plate, lengthened at grazing view.
  const facing = clamp(dot(normalView, positionViewDirection), 0.25, 1);
  const path = film.w.mul(2).div(facing);
  const body = scatter.add(bed.sub(scatter).mul(exp(KERATIN_LOSS.mul(path).negate())));
  material.colorNode = vec4(body.add(edge.sub(body).mul(air)), 1);
  const pass = film.y.mul(0.48 * clarity).mul(smoothstep(1, 1.15, film.z));
  material.opacityNode = float(1).sub(pass);

  // Studio catchlights: each card is an elliptical Gaussian in world reflection directions.
  const radiance = Fn(() => {
    const R = reflectVector;
    const width = float(1.38 * sheenRoughness * sheenRoughness);
    const energy = float(0).toVar();
    Loop(4, ({ i }) => {
      const source = cards.element(i.mul(3));
      const x = cards.element(i.mul(3).add(1));
      const y = cards.element(i.mul(3).add(2));
      const cosine = dot(R, source.xyz);
      const dx = dot(R, x.xyz);
      const dy = dot(R, y.xyz);
      const vx = x.w.mul(x.w).add(width.mul(width));
      const vy = y.w.mul(y.w).add(width.mul(width));
      const peak = x.w.mul(y.w).div(vx.mul(vy).sqrt());
      const falloff = exp(dx.mul(dx).div(vx).add(dy.mul(dy).div(vy)).mul(-0.5));
      energy.addAssign(
        source.w
          .mul(smoothstep(0, 0.35, cosine))
          .mul(peak)
          .mul(falloff),
      );
    });
    return energy;
  })();
  const fresnel = float(0.04).add(pow(float(1).sub(facing), 5).mul(0.96));
  material.emissiveNode = vec3(0.92, 0.96, 1).mul(radiance.mul(fresnel).mul(film.y));

  // Light scattered from the opposite palm, a diffuse sphere seen through the plate.
  const palmPhase = (toNail: Node<"vec3">, light: Node<"vec3">) => {
    const c = clamp(dot(toNail, light), -1, 1);
    return float(2 / 3 / Math.PI).mul(
      max(float(1).sub(c.mul(c)), 0)
        .sqrt()
        .add(float(Math.PI).sub(c.acos()).mul(c)),
    );
  };
  const shaded = material as unknown as { setupLightingModel(builder: unknown): ILightingModel };
  const setup = shaded.setupLightingModel.bind(material);
  shaded.setupLightingModel = (builder) => {
    const model = setup(builder);
    const direct = model.direct;
    model.direct = function (input, callBuilder) {
      direct.call(this, input, callBuilder);
      const centre = cameraViewMatrix.mul(vec4(palm.xyz, 1)).xyz;
      const delta = positionView.sub(centre);
      const d2 = dot(delta, delta).max(1e-9);
      const coverage = palm.w.mul(palm.w).div(palm.w.mul(palm.w).add(d2));
      const toNail = delta.div(d2.sqrt());
      const r = coverage.sqrt();
      const c = dot(toNail, normalView);
      const view = max(r.sub(c), 0)
        .add(mix(0.72, 0.96, air).mul(max(r.add(c), 0)))
        .div(r.add(1));
      const lambert = BRDF_Lambert({ diffuseColor: diffuseColor.rgb }) as unknown as Node<"vec3">;
      input.reflectedLight.directDiffuse.addAssign(
        input.lightColor
          .mul(palmPhase(toNail, input.lightDirection))
          .mul(palmColor)
          .mul(lambert)
          .mul(coverage.mul(view)),
      );
    };
    return model;
  };
  return { material, cards, palm };
}
