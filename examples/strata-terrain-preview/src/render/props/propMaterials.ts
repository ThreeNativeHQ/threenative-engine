import type { IAssetLoader } from "@threenative/core";
// The surfaces the starter props draw with, and the wind that moves them.
//
// All of it is appearance and all of it is this game's: which CC0 map goes on the bark, how the
// rock is projected onto three axes, how hard the wind pushes and how fast it cycles. ThreeNative
// supplies the instancing, the lighting and the alpha test's discard; nothing here is a preset the
// engine chose.
//
// Two decisions are worth stating because they are the ones a screenshot proves or refuses:
//
//   1. Foliage is alpha-tested, never blended. A cutout writes depth and casts a real shadow; a
//      blended card sorts against every other card in the crown and the tree turns to soup the
//      moment two branches cross on screen.
//   2. The wind is a vertex-stage displacement weighted by the baked `sway` attribute, so a branch
//      card and the trunk it hangs from move as one and the base of the tree never moves at all.
import { bakedNoise } from "@threenative/core/world";
import {
  Color,
  DataTexture,
  DataUtils,
  DoubleSide,
  FrontSide,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  type Material,
  RedFormat,
  RepeatWrapping,
  type Texture,
  Vector3,
} from "three";
import {
  abs,
  attribute,
  bumpMap,
  cameraPosition,
  cameraProjectionMatrix,
  color,
  dFdx,
  dFdy,
  dot,
  element,
  float,
  length,
  log2,
  max,
  mix,
  normalMap,
  normalViewGeometry,
  normalWorld,
  normalWorldGeometry,
  normalize,
  positionLocal,
  positionView,
  positionWorld,
  pow,
  renderGroup,
  rotateUV,
  sign,
  smoothstep,
  texture,
  textureSize,
  transformNormalToView,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { MeshStandardNodeMaterial } from "three/webgpu";
import {
  DRY_STONE_MAPS,
  FERN_MAPS,
  FIR_MAPS,
  GROUND_MAPS,
  IMPOSTOR_CARD,
  type ISurfaceMaps,
  NEEDLE_ATLAS,
  NEEDLE_SURFACE,
  PINE_ATLAS,
  PROP_MAPS,
  ROCKFACE_MAPS,
  SOIL_MAP,
} from "../../world/terrainAssets.js";
import {
  BIOMES,
  type IWorldBiome,
  alpineRockAlbedo,
  alpineRockColor,
  alpineSnowCover,
  biomeWeights,
} from "../biomes.js";
import {
  groundLayer,
  groundTurf,
  stoneAlbedo,
  stoneColor,
  stoneRelief,
  tiledUV,
} from "../ground/terrain.js";
import type { IPropMaterials } from "./props.js";

/** How much a mip level shrinks a needle card's alpha; see {@link mipCompensatedCutoff}. */
const MIP_ALPHA_SCALE = 0.25;

/** The wind, in metres and seconds. Its direction is world space. */
export const WIND = {
  direction: [0.82, 0.57] as const,
  /** Peak displacement at a full sway weight, in metres. A boulder does not move. */
  amplitude: { bark: 0.05, crown: 0.34, grass: 0.14, petal: 0.2, stem: 0.16, stone: 0 },
  /** Cycles per second. A tree in a stiff breeze is around one cycle every two seconds. */
  rate: 0.42,
} as const;

/**
 * Sun through a needle card, in this game's units.
 *
 * A spruce needle is one cell thick and translucent, and the light that comes *through* it is most
 * of what a canopy is lit by — a backlit spruce is bright at its edges and near-black underneath,
 * which is exactly the failure the judges described. Two terms buy it, and neither needs a second
 * light or a custom BRDF:
 *
 *   - a wrapped diffuse, `N·L` remapped from -1..1 onto 0..1, which lights the faces turned away
 *     from the sun at a fraction of the ones turned towards it. The knob is how much of the wrap;
 *     a needle wraps almost all the way, a leaf halfway.
 *   - a backlight through the card, strongest where the eye is looking along the sun's direction
 *     through the foliage. That is the silver rim on a backlit branch, and it is what separates a
 *     crown from a green cutout.
 *
 * Both read the sun as a *world-space direction towards it*, which is the same vector the sky rig
 * puts on its own uniforms, so the `L` key moves the translucency with everything else.
 */
const CANOPY = {
  /** How far past the terminator a needle is still lit, 0..1. Nearly a leaf, nearly not a card. */
  wrap: 0.55,
  /** The lit-through share, and how tightly it is aimed at the eye. */
  backlight: { strength: 0.5, focus: 5 },
  /** The colour of the light coming through a needle: yellow-green, because that is what a leaf is
   *  transmitting and not because it is a constant anybody chose. */
  tint: 0xa8d05a,
  /** The floor no needle falls below, in linear albedo. Judged at 0.14: dark, never near-black. */
  floor: 0.14,
} as const;

/** The sun as a world-space direction towards it, written by `src/render/sky/sky.ts`. */
const sunDirection = uniform(new Vector3(-180, 240, 120).normalize()).setGroup(
  renderGroup,
) as unknown as Node<"vec3">;

/**
 * Point the shared canopy uniform at the sun. One call, from the rig that owns the sun.
 *
 * A module-level uniform rather than a parameter, because the fog, the cloud deck and the canopy
 * light all need the same sun and passing one through every builder would be three ways to get it
 * subtly out of step.
 */
export function setCanopySun(direction: Vector3): void {
  (sunDirection as unknown as { value: Vector3 }).value.copy(direction).normalize();
}

/**
 * A copy of a tree material for crowns the sun's shadow does not reach: the far forest, which casts
 * none, and the square's own trees past the shadow window (`shadowReach`, where `sky.ts` fades the
 * shadow out). In a closed stand each tree stands in its neighbours' shade, more of it the lower the
 * sun: with no shadow drawn, far trees measured 3 to 4 times brighter and yellower than near ones at
 * a 20 degree sun. The copy takes the stand's mean shade as a tint that fades out as the sun climbs;
 * with a `shadowReach` it takes the tint only past that window.
 */
export function standShaded(
  source: Material,
  shade: readonly [number, number, number],
  shadowReach?: number,
): Material {
  const shaded = source.clone() as MeshStandardNodeMaterial;
  const stand = mix(vec3(...shade), vec3(1), sunDirection.y.clamp(0, 1).pow(2));
  const tint =
    shadowReach === undefined
      ? stand
      : mix(
          vec3(1),
          stand,
          // An orthographic view has no eye distance. The engine bakes a tree's impostor through
          // one, and the impostor draws only past the window, so that view takes the far value.
          smoothstep(shadowReach * 0.65, shadowReach * 0.8, positionView.length()).max(
            (element(cameraProjectionMatrix as never, 3) as Node<"vec4">).w,
          ),
        );
  if (shaded.colorNode) shaded.colorNode = (shaded.colorNode as Node<"vec3">).mul(tint);
  if (shaded.emissiveNode) shaded.emissiveNode = (shaded.emissiveNode as Node<"vec3">).mul(tint);
  return shaded;
}

/**
 * The wrapped two-sided translucency of a needle card, as an emissive node.
 *
 * Emissive rather than a light contribution, and that is not a cheat: a card has no thickness to
 * integrate through, so any "transmission" here is an artistic term, and adding it after the standard
 * shading keeps the standard shading's own shadow, its hemisphere fill and its tone curve intact.
 */
function canopyTranslucency(amount: number, tint: number = CANOPY.tint): Node<"vec3"> {
  // The eye's direction, away from the camera towards the fragment.
  const toEye = cameraPosition.sub(positionWorld).normalize();
  // `normalWorld` on a double-sided card points whichever way the geometry was wound, so a card seen
  // from behind would be lit from its own interior. The wrap is remapped through the sign of the
  // facing, which is the whole of the two-sided half of this effect: the back of a crown catches
  // the light that came through it.
  const facing = normalWorld.dot(sunDirection).abs();
  // Wrapped diffuse: -1..1 becomes 0..1, lifted so a needle facing away is still lit a little.
  const wrapped = facing.add(CANOPY.wrap).div(float(1).add(CANOPY.wrap));
  // Backlight: the sun is behind the card and behind the eye, so light is travelling towards the
  // camera through the needles. Raised to a power because the effect is a rim, not a wash.
  const back = pow(toEye.dot(sunDirection).clamp(0, 1), float(CANOPY.backlight.focus));
  return color(new Color(tint)).mul(
    wrapped.mul(amount).add(back.mul(CANOPY.backlight.strength).mul(amount)),
  );
}

/** Thin-needle transmission follows the sun and cannot light a buried or shadowed card. */
export function lightNeedles(
  material: MeshStandardNodeMaterial,
  occlusion: Node<"float">,
  translucency = 0.55,
): void {
  if (!material.colorNode) return;
  const backlit = cameraPosition
    .sub(positionWorld)
    .normalize()
    .negate()
    .dot(sunDirection)
    .clamp(0, 1)
    .pow(3);
  const albedo = (material.colorNode as Node<"vec4">).rgb;
  // Green light scattered by neighbouring needles; the crown's occlusion retains dark interiors.
  const glow = albedo.mul(vec3(0.12, 0.8, 0.06)).mul(occlusion);
  material.emissiveNode = glow;
  const through = albedo.mul(backlit.mul(translucency)).mul(smoothstep(0.16, 0.5, occlusion));
  // engine-override: the owned engine has no setupLightingModel hook, so the same transmission node
  // goes into the emissive instead of the sun's direct term: same albedo scale, same occlusion gate,
  // and it misses the sun's shadow. Two Sided Foliage (PRD-643) is not a stand-in: its transmittance
  // is one uniform colour, neither albedo-scaled nor gated by the card's facing, so it lifted this
  // forest's canopy by 2x over three at the overview pose (canopy 90/108/66 with it, 51/70/55 with the
  // term cleared, three 45/62/52).
  if (typeof material.setupLightingModel !== "function") {
    material.emissiveNode = glow.add(through);
    return;
  }
  // Add transmission where Three has already applied the sun's shadow to its light colour.
  // Reading the raw virtual-shadow node again in emissive broke forest→coast material bindings.
  const setup = material.setupLightingModel.bind(material);
  material.setupLightingModel = () => {
    const model = setup();
    const direct = model.direct.bind(model);
    model.direct = (input, builder) => {
      direct(input, builder);
      (input.reflectedLight.directDiffuse as unknown as Node<"vec3">).addAssign(
        through.mul(input.lightColor as unknown as Node<"vec3">),
      );
    };
    return model;
  };
}

/** Alpha cutoff for every cutout surface. Half coverage: a needle card is mostly empty. */
const CUTOUT = 0.42;

/**
 * Metres one tile of each mapped prop surface spans. Bark plates are a hand wide; rock is metres.
 *
 * A size of a pattern rather than a fact about a file, which is why it stays here and the paths do
 * not: replacing the bark map with one of a different resolution changes nothing about how big a
 * bark plate is.
 */
const TILE = { bark: 1.6, stone: 1.4 } as const;

/**
 * The prepared pine's own cutoff, which is a seventh of the shared one.
 *
 * Not a fudge and not a preference: it is what the pine's atlas measures. A Scots pine spray is
 * 116 atlas cells of needles drawn thin, and `scripts/prep/prep-fab-pines.py` measures what that means
 * by area-averaging the crown's own front view — 11.8% of the crown's silhouette carries needle at
 * all, and the 99th percentile of a texel's alpha is 0.22. A cutout at 0.42 therefore discards the
 * crown almost entirely the moment the card is minified, because a mip of a 12%-dense cell averages
 * to about 0.12 however deep it is. The generated needle atlas and Poly Haven's twig atlas are both
 * far denser per cell and keep the shared cutoff; this one gets the number its own texture implies.
 */

/**
 * The prepared pine's own map, cut from the licensed Fab atlas by
 * `scripts/prep/prep-fab-pines.py` into this example's gitignored `local-assets/prepared/`.
 *
 * One texture, and the absence of the other two is a decision rather than a saving. A needle spray
 * is a flat card: the relief in a pine is the four thousand cards of the prepared crown pointing
 * every which way, not a normal map, and binding this atlas as one — or deriving a height field
 * from its own alpha, which is the same mistake with more steps — would emboss a flat card into
 * something corrugated. So the pine gets the atlas's colour and its alpha, the shared waxy
 * roughness, and the same wrapped two-sided canopy light every other crown gets.
 */

/** Load one starter map, or nothing. A prop still draws without it, on its own colours. */
async function map(assets: IAssetLoader | undefined, path: string, data: boolean, repeat = false) {
  if (assets === undefined) return undefined;
  const found = await assets
    .texture(path, { data, ...(repeat ? { wrap: RepeatWrapping } : {}) })
    .catch(() => undefined);
  if (found === undefined) return undefined;
  // Cutout maps need mips and an anisotropy filter: a needle card sampled without them shimmers at
  // a grazing angle, which is exactly the angle a meadow is viewed from.
  found.minFilter = LinearMipmapLinearFilter;
  found.magFilter = LinearFilter;
  found.anisotropy = 8;
  found.needsUpdate = true;
  return found;
}

async function surfaceMaps(assets: IAssetLoader | undefined, set: ISurfaceMaps) {
  if (assets === undefined) return {};
  const [diffuse, normal, roughness] = await Promise.all([
    map(assets, set.diffuse, false),
    map(assets, set.normal, true),
    map(assets, set.roughness, true),
  ]);
  return { diffuse, normal, roughness };
}

/**
 * The wind's displacement, as a TSL node.
 *
 * The envelope is the baked `sway` weight, so a branch card and the trunk behind it move together
 * and nothing at the base of the tree moves at all. The phase carries a per-position term so a stand
 * of trees does not sway as one rigid block: the phase difference between two trunks twelve metres
 * apart is more than half a cycle at this rate, which is what a real gust does.
 */
function windOffset(clock: Node<"float">, amplitude: number) {
  const weight = attribute<"float">("sway", "float");
  const wave = clock
    .mul(WIND.rate * Math.PI * 2)
    .add(positionWorld.x.mul(0.31))
    .add(positionWorld.z.mul(0.24))
    .sin()
    .mul(amplitude)
    .mul(weight);
  // A second, slower term at a different spatial frequency: one sine is a pendulum, and a forest
  // that only pendulums reads as a row of metronomes.
  const gust = clock
    .mul(WIND.rate * 0.37 * Math.PI * 2)
    .add(positionWorld.x.mul(0.07))
    .add(positionWorld.z.mul(0.11))
    .sin()
    .mul(amplitude * 0.55)
    .mul(weight);
  return vec3(WIND.direction[0], 0, WIND.direction[1]).mul(wave.add(gust));
}

/**
 * Attach the wind to a material's vertex stage; the shadow pass reads the rest pose instead. Virtual
 * shadow pages are cached, so a cast that moved with the wind froze the frame its page last drew and
 * then snapped every nearby tree's shadow when walking re-rendered that page.
 */
function sway(base: MeshStandardNodeMaterial, clock: Node<"float">, amplitude: number) {
  const offset = windOffset(clock, amplitude);
  base.positionNode = positionLocal.add(offset);
  base.castShadowPositionNode = positionLocal;
  // engine-override: the farthest windOffset moves a vertex (both sines at a full weight along a unit
  // direction). The owned engine grows each tree's shadow box by it and culls the trees per shadow page.
  (base as MeshStandardNodeMaterial & { maxPositionOffset?: number }).maxPositionOffset =
    amplitude * 1.55;
}

/**
 * Triplanar albedo and relief for the boulders, from one set of mossy-rock maps.
 *
 * Projected on all three axes rather than wrapped in UV, because a boulder is displaced noise with
 * no sensible unwrap: a single planar projection smears the top of a round rock into stripes. Each
 * axis owns a different pair of world axes and the three are recombined by the surface's own blend
 * weights, which is what `src/render/ground/terrain.ts` already does for its cliff layer.
 */
/**
 * Where a prop meets the ground, and what the ground there is made of.
 *
 * A boulder or a trunk that changes material in one clean line where it enters the terrain reads as
 * an object placed on a heightfield — the "stuck on" look. Real ground climbs the base of what sits in
 * it: soil and litter banked against a rock, dirt around a root flare. So a prop surface reads the
 * baked heights under itself and, over the bottom of its height above that ground, fades into the
 * forest floor's own map and turns its normal toward the ground's.
 */
export interface IPropGround {
  readonly heights: readonly number[];
  readonly resolution: number;
  readonly size: number;
}

/** How far up a prop the ground climbs, in metres, and how far the soil map repeats. */
const GROUND_BLEND = { reach: 0.7, soilTile: 3.4 } as const;

/** The ground's height under a fragment, from the same baked heights the terrain was built from. */
function groundHeight(ground: IPropGround): {
  node: Node<"float">;
  normal: Node<"vec3">;
  texture: DataTexture;
} {
  const heights = new DataTexture(
    Uint16Array.from(ground.heights, DataUtils.toHalfFloat),
    ground.resolution,
    ground.resolution,
    RedFormat,
    HalfFloatType,
  );
  heights.minFilter = LinearFilter;
  heights.magFilter = LinearFilter;
  heights.needsUpdate = true;
  const at = positionWorld.xz
    .div(float(ground.size))
    .add(0.5)
    .mul((ground.resolution - 1) / ground.resolution)
    .add(0.5 / ground.resolution);
  const texel = 1 / ground.resolution;
  const step = ground.size / (ground.resolution - 1);
  // Match Heightfield's two drawn triangles; bilinear interpolation floats above a saddle.
  const grid = positionWorld.xz
    .div(ground.size)
    .add(0.5)
    .mul(ground.resolution - 1)
    .clamp(0, ground.resolution - 1.00001);
  const fraction = grid.fract();
  const cell = grid.floor().add(0.5).div(ground.resolution);
  const a = texture(heights, cell).r;
  const b = texture(heights, cell.add(vec2(texel, 0))).r;
  const c = texture(heights, cell.add(vec2(0, texel))).r;
  const d = texture(heights, cell.add(vec2(texel))).r;
  const lower = a.add(b.sub(a).mul(fraction.x)).add(c.sub(a).mul(fraction.y));
  const upper = d.add(c.sub(d).mul(fraction.x.oneMinus())).add(b.sub(d).mul(fraction.y.oneMinus()));
  const height = fraction.x.add(fraction.y).lessThanEqual(1).select(lower, upper);
  const dx = texture(heights, at.add(vec2(texel, 0))).r.sub(
    texture(heights, at.sub(vec2(texel, 0))).r,
  );
  const dz = texture(heights, at.add(vec2(0, texel))).r.sub(
    texture(heights, at.sub(vec2(0, texel))).r,
  );
  return {
    node: height,
    normal: normalize(vec3(dx.negate(), step * 2, dz.negate())),
    texture: heights,
  };
}

/**
 * The share of a fragment that is ground rather than prop, 0..1: one at the contact, none a
 * `GROUND_BLEND.reach` above it, with a noisy edge so the soil line wanders instead of being a level.
 */
function groundShare(height: Node<"float"> | undefined): Node<"float"> {
  if (height === undefined) return float(0);
  const wander = bakedNoise(positionWorld.mul(1.7)).mul(0.18);
  const above = positionWorld.y.sub(height).add(wander);
  return float(1).sub(smoothstep(float(0.02), float(GROUND_BLEND.reach), above));
}

/** Blend a surface's colour and normal into the forest floor by `share`. */
function intoGround(
  material: MeshStandardNodeMaterial,
  colour: Node<"vec3">,
  share: Node<"float">,
  soil: Texture | undefined,
  bendNormal = true,
): void {
  if (soil === undefined) return;
  const floor = texture(soil, positionWorld.xz.div(float(GROUND_BLEND.soilTile))).rgb.mul(0.85);
  material.colorNode = mix(colour, floor, share.mul(0.92));
  // A surface lit through `normalMap` keeps it: a set normalNode would replace the map outright.
  if (!bendNormal) return;
  const lit = material.normalNode ?? transformNormalToView(normalWorld);
  material.normalNode = normalize(
    mix(lit as Node<"vec3">, transformNormalToView(vec3(0, 1, 0)), share.mul(0.75)),
  );
}

/** The landscape's floor maps continue up stone, measured above the actual baked ground. */
export async function createRockGround(
  assets?: IAssetLoader,
  ground?: IPropGround,
  biome?: IWorldBiome,
) {
  const look = biome ?? BIOMES.forest;
  // Beach stones keep their dry surface: the temperate contact band paints grass onto sand.
  if (!ground || !look.stoneGroundBand) return undefined;
  const under = groundHeight(ground);
  const paths = biome?.maps ?? GROUND_MAPS;
  const rockPaths = look.contactRockface ? ROCKFACE_MAPS : paths.rock;
  const [grass, relief, rock, rockNormal, snow] = await Promise.all([
    map(assets, paths.grass.diffuse, false),
    paths.grass.normal ? map(assets, paths.grass.normal, true) : undefined,
    map(assets, rockPaths.diffuse, false).then(
      (found) => found ?? map(assets, paths.rock.diffuse, false),
    ),
    rockPaths.normal
      ? map(assets, rockPaths.normal, true).then(
          (found) =>
            found ?? (paths.rock.normal ? map(assets, paths.rock.normal, true) : undefined),
        )
      : undefined,
    look.crestRock ? map(assets, paths.snow.diffuse, false) : undefined,
  ]);
  return {
    apply(material: MeshStandardNodeMaterial): void {
      if (!grass || !material.colorNode) return;
      // World-space distance across the side gives a half-metre, noise-broken contact falloff.
      const radial = positionWorld.y.sub(under.node).div(length(normalWorldGeometry.xz).max(0.25));
      const share = float(1).sub(
        smoothstep(0, 0.5, radial.add(bakedNoise(positionWorld.mul(1.7)).mul(0.12))),
      );
      const floor = groundTurf(groundLayer(grass, "grass").rgb, biome);
      const slope = smoothstep(0.17, 0.33, under.normal.y.oneMinus());
      const soil = share;
      let contact = rock
        ? mix(floor, stoneColor(stoneAlbedo(rock, biome, under.normal), biome), slope)
        : floor;
      if (snow && biome) {
        const cover =
          biomeWeights(
            biome,
            float(1).sub(under.normal.y),
            float(0),
            bakedNoise(positionWorld.mul(0.05)),
          ).snow ?? float(0);
        contact = mix(contact, groundLayer(snow, "snow").rgb.mul(vec3(...biome.snowTint)), cover);
      }
      material.colorNode = mix(material.colorNode as Node<"vec3">, contact, soil);
      material.aoNode = ((material.aoNode as Node<"float"> | null) ?? float(1)).mul(
        mix(1, 0.86, share),
      );
      const lit =
        material.normalNode ??
        (material.normalMap
          ? normalMap(texture(material.normalMap))
          : transformNormalToView(normalWorldGeometry));
      const tilt = relief
        ? rotateUV(texture(relief, tiledUV("grass")).xy.mul(2).sub(1), float(-0.38), vec2(0)).mul(
            0.22,
          )
        : vec2(0);
      const groundTilt = rockNormal
        ? mix(
            vec3(tilt.x, 0, tilt.y),
            stoneRelief(rockNormal, biome, under.normal).mul(0.52),
            slope,
          )
        : vec3(tilt.x, 0, tilt.y);
      const tangent = groundTilt.sub(under.normal.mul(dot(under.normal, groundTilt)));
      const normal = normalize(under.normal.add(tangent));
      material.normalNode = normalize(
        mix(lit as Node<"vec3">, transformNormalToView(normal), soil.mul(0.82)),
      );
      material.roughnessNode = mix(
        (material.roughnessNode as Node<"float"> | null) ?? float(material.roughness),
        0.94,
        soil,
      );
    },
    dispose(): void {
      for (const source of [under.texture, grass, relief, rock, rockNormal, snow])
        source?.dispose();
    },
  };
}

function stoneSurface(maps: { diffuse?: Texture; normal?: Texture; arm?: Texture }) {
  const material = new MeshStandardNodeMaterial({ metalness: 0, roughness: 0.93, side: FrontSide });
  const tile = float(TILE.stone);
  const detail = float(1).sub(smoothstep(25, 90, length(cameraPosition.sub(positionWorld))));
  const geometryNormal = normalWorldGeometry;
  const axis = abs(geometryNormal).pow(4);
  const share = axis.div(axis.x.add(axis.y).add(axis.z));
  const xUV = positionWorld.zy.div(tile);
  const yUV = positionWorld.xz.div(tile);
  const zUV = positionWorld.xy.div(tile);
  if (maps.diffuse === undefined) material.colorNode = vec3(0.42, 0.43, 0.38);
  else {
    material.colorNode = share.x
      .mul(texture(maps.diffuse, xUV).rgb)
      .add(share.y.mul(texture(maps.diffuse, yUV).rgb))
      .add(share.z.mul(texture(maps.diffuse, zUV).rgb));
  }
  if (maps.normal !== undefined) {
    // GL maps encode +Y in green. Match each tangent component to its colour projection.
    const x = texture(maps.normal, xUV).xy.mul(2).sub(1);
    const y = texture(maps.normal, yUV).xy.mul(2).sub(1);
    const z = texture(maps.normal, zUV).xy.mul(2).sub(1);
    const relief = share.x
      .mul(vec3(0, x.y, x.x.mul(sign(geometryNormal.x))))
      .add(share.y.mul(vec3(y.x, 0, y.y)))
      .add(share.z.mul(vec3(z.x.mul(sign(geometryNormal.z)), z.y, 0)))
      .mul(maps.arm ? 0.45 : 0.7)
      .mul(detail);
    const tangent = relief.sub(geometryNormal.mul(dot(geometryNormal, relief)));
    material.normalNode = transformNormalToView(normalize(geometryNormal.add(tangent)));
  }
  if (maps.arm) {
    // One dominant-axis ARM tap shares roughness/AO; broad data needs no three-way blend.
    const plane = axis.x
      .greaterThan(axis.y)
      .and(axis.x.greaterThan(axis.z))
      .select(xUV, axis.y.greaterThan(axis.z).select(yUV, zUV));
    const arm = texture(maps.arm, plane);
    material.roughnessNode = arm.g.mul(0.2).add(0.8);
    material.aoNode = arm.r.max(0.65);
  }
  return material;
}

/**
 * How much of a card one pixel covers, read from the card's own UV derivatives.
 *
 * Two answers, because a card is a rectangle and a pixel is a square, and the two axes of a card seen
 * from a meadow are rarely the same length. `worst` is the deeper of the two levels: that is the
 * right question for a cutoff, because a card compressed along one axis still has to keep its
 * needles. `area` is the geometric mean, which is how many texels the pixel really lands on, and the
 * only honest answer to how far away the tree is — a card seen edge-on covers a sliver of the screen
 * however far away it is, and a sliver does not need to be a solid mass.
 *
 * The atlas is generated at 1024x1024 by `scripts/prep/make-needle-atlas.mjs`, and the chain is read from
 * the texture's own dimensions so a regenerated atlas at another size still measures itself.
 */
function mipLevels(atlas: Texture): { area: Node<"float">; worst: Node<"float"> } {
  const image = atlas.image as { width?: number; height?: number } | undefined;
  const size = vec2(image?.width ?? 1024, image?.height ?? 1024);
  const x = length(dFdx(uv()).mul(size));
  const y = length(dFdy(uv()).mul(size));
  const level = (texels: Node<"float">): Node<"float"> =>
    max(log2(max(texels, float(1))), float(0));
  return { area: level(x.mul(y).sqrt()), worst: level(max(x, y)) };
}

/**
 * The alpha cutoff as a node, falling with the mip level the fragment is really sampling.
 *
 * Ben Golus's compensation: the deeper the mip the smaller the effective cutoff, because a deeper mip
 * is a coarser question about the same texel rather than a stricter one. A needle card forty metres
 * away is sampled from mip three or four, where its alpha has averaged down towards 0.2, and a
 * `discard` at 0.42 throws the needles away and leaves a forest of bare trunks.
 *
 * `cutoff` is the surface's own base value rather than one constant for every cutout in the game,
 * because how much of a card is needle is a property of the card and not of the shader: the
 * generated atlas and Poly Haven's twig atlas are dense enough for half coverage, and the pine's
 * sprays and the baked far card are not.
 */
function mipCompensatedCutoff(mip: Node<"float">, cutoff: number) {
  // Golus's compensation in its cutoff form: divide the cutoff by the mip's alpha scale.
  const scale = float(1).add(mip.mul(MIP_ALPHA_SCALE));
  return float(cutoff).div(scale) as unknown as Node<"float">;
}

/**
 * How far a cutout has become a solid mass instead of a spray of separate needles, 0..1.
 *
 * Lowering the cutoff alone is half a fix, and the half that is left produces the failure this exists
 * to remove: a crown that is a lace of surviving specks. A needle card is mostly empty, so its mip
 * average is a low number everywhere, and what clears a threshold there is chosen by noise — which is
 * stipple, not foliage, and it is worst exactly where a tree is smallest on screen.
 *
 * Coverage is not a constant, though. A card sampled from a deep mip *is* a distant tree, and a
 * distant tree is a mass, not a spray of needles: the mip average of a card is the fraction of the
 * card that card covers, and the further off it is the less that fraction matters. So the alpha
 * ramps towards solid as the footprint grows, and the cutoff ramp above keeps the fringe crisp where
 * the fringe is still readable. The two together are the distance LOD in the shader: needles under
 * thirty metres, mass past a hundred and fifty, and a crown that gains density all the way between.
 *
 * The ramp starts where a card's cell is about eight texels across on screen, which is the point
 * where separate needles stop being resolvable and start being texture. Start it earlier and the
 * near trees stop being trees: the cards fill in, and a spruce becomes a stack of solid leaves.
 */
const SOLID = { from: 3, to: 5.5 } as const;

/**
 * How a needle surface is graded and cut, per species.
 *
 * Every field is a property of the atlas rather than of the shader, which is why they are parameters
 * and not constants: how much of a card is needle, how dark its darkest texel is, how far it has to
 * travel before it is a mass rather than a spray, and whether the species is a yellow-green spruce or
 * a blue-green pine are all questions about the texture in hand.
 */
interface INeedleLook {
  /** The alpha a texel is cut at, before mip compensation. */
  readonly cutout: number;
  /** The linear albedo the darkest texel is lifted to, as a share towards its own peak. */
  readonly floor: number;
  /** The mip range over which the crown gains density and becomes a mass. */
  readonly ramp: { from: number; to: number };
  /** A per-channel grade on the sampled needle colour. */
  readonly tint: readonly [number, number, number];
  /** The colour of the tree's new growth at the tips, against {@link TIP_ROOT} at its base. */
  readonly tip: readonly [number, number, number];
  /** How much light comes *through* the card. */
  readonly light: number;
  /**
   * Light the cards with the normals their geometry carries — the crown's outward direction, from
   * `spruce.ts` — on both faces, and darken by the `inner` attribute toward the trunk. A crown lit
   * this way shades as one volume instead of as a stack of separately lit paddles.
   */
  readonly bent?: boolean;
  /** How dark a bent crown's trunk end is against its tips, 0..1 (`inner` 0 against 1). */
  readonly interior?: number;
}

/** The shared grade: new growth is lighter than the shaded interior, and both ends stay honest. */
const TIP_ROOT = [0.9, 1.0, 0.86] as const;
const TIP_TIP = [1.28, 1.34, 1.12] as const;

/**
 * How the pine's own atlas is graded, cut and lit, and every number in it is measured rather than
 * chosen.
 *
 * `cutout` 0.11, not the shared 0.42: a Scots pine spray is needles drawn thin, and
 * `scripts/prep/prep-fab-pines.py` area-averages the crown's front view to find out what that costs — 12%
 * of the crown's silhouette carries needle at all, and a texel's 99th percentile alpha is 0.22. A
 * discard at 0.42 erases the crown the moment its cards are minified, because a mip of a 12%-dense
 * cell averages to about 0.12 however deep it is.
 *
 * `floor` 0.05, against a shared 0.14 and an atlas whose needles peak at 0.106: the shared value
 * takes a one-in-three lift on an average pine needle and up to five on a dark one, compressing the
 * whole crown into one flat band.
 *
 * `tint` is the correction for what the atlas actually is. Its needles measure a linear
 * 0.106 red against 0.026 blue — four times as much red as blue, which is olive, not green — because
 * the crown samples the atlas's brown and dying cells as well as its green ones. A pine is blue-green
 * against a spruce's yellow-green, and this is where the game says so: red and blue pulled down and
 * green left alone turns the atlas's olive into the species' green without touching a texel.
 *
 * `tip` is the shared spruce grade pulled back, because the shared one is a 28 to 34 per cent push
 * towards yellow at the top of the tree and this crown is *all* top of the tree.
 */
const PINE_LOOK: INeedleLook = {
  cutout: 0.11,
  floor: 0.05,
  light: 0.07,
  ramp: SOLID,
  tint: [0.72, 0.94, 0.78],
  tip: [1.04, 1.1, 1.0],
};

/**
 * The far card's cutoff, and how fast it becomes solid.
 *
 * A cross-card impostor is not a cutout. It is a crown that was area-averaged into a picture, and
 * its alpha is a *coverage* — twelve per cent of the crown, spread thin — so a discard at any
 * pine-like value erases the tree it is standing in for. The card's own margins are exactly zero, so
 * the threshold can sit very low and still cut them, and the ramp is pulled forward to where a card
 * of this size is already a mass: that is the whole reason the far band is eight triangles.
 */
const IMPOSTOR = { cutoff: 0.02, from: 0.2, to: 2.4 } as const;

/**
 * One alpha-tested needle surface, built from whichever atlas it is handed.
 *
 * The same shader for both crowns in the starter, because they are the same decision about light:
 * a needle card is one cell thick, so a wrapped diffuse and a backlight through the card are most
 * of what makes a canopy read as lit rather than as a green cutout. What differs is where the
 * atlas came from — the generated one carries its relief and its occlusion in two files of its
 * own, and Poly Haven's carries a real normal map and a packed arms map — so the relief and the
 * occlusion are read from whichever pair it is given.
 */
function needleMaterial(
  atlas: Texture | undefined,
  relief: Texture | undefined,
  arms: Texture | undefined,
  seconds: Node<"float">,
  look: Partial<INeedleLook> = {},
): MeshStandardNodeMaterial {
  const {
    cutout = CUTOUT,
    floor = CANOPY.floor,
    ramp = SOLID,
    tint,
    tip,
    light = 0.1,
    bent = false,
    interior = 0.3,
  } = look;
  const material = new MeshStandardNodeMaterial({
    metalness: 0,
    // Double-sided: the far side of a spruce from across a meadow is mostly the backs of its
    // cards, and a single-sided crown shows its own absence there.
    side: DoubleSide,
  });
  material.alphaTest = cutout;
  material.alphaToCoverage = true;
  if (atlas === undefined) {
    material.colorNode = vec3(0.09, 0.24, 0.11);
    // A needle is waxy, not varnished, and rougher than the bark below it on purpose.
    material.roughness = 0.96;
    sway(material, seconds, WIND.amplitude.crown);
    lightNeedles(material, bent ? attribute<"float">("inner", "float") : float(1));
    return material;
  }
  const mip = mipLevels(atlas);
  const card = texture(atlas);
  const solid = smoothstep(float(ramp.from), float(ramp.to), mip.area);
  material.map = atlas;
  material.alphaTestNode = mipCompensatedCutoff(mip.worst, cutout);
  // The card's own occlusion: how much sky a texel buried in the spray can see. This is the
  // "near-black undersides" fix as a *texture* rather than as a colour lift — the interior of a
  // spray is darker than its fringe because its neighbours are in the way, which is a fact about
  // the geometry of the needles rather than a constant.
  const occlusion =
    arms !== undefined ? texture(arms).r : relief === undefined ? float(1) : texture(relief).b;
  // New growth at the tips is lighter than the shaded interior: the same gradient the grass has,
  // driven by the sway weight, which is a share of the tree's own height. Both ends stay under 1 —
  // a tint above white is not a lighter needle, it is a blown highlight.
  const needle = card.rgb
    .mul(
      mix(
        vec3(...TIP_ROOT),
        vec3(...(tip ?? TIP_TIP)),
        smoothstep(float(0.15), float(0.95), attribute<"float">("sway", "float")),
      ),
    )
    .mul(occlusion)
    // The fringe of a cut texel is the atlas's empty colour bleeding in through the filter, which is
    // pale: dark it toward the needle so a spray's edge is a needle tip rather than a white hairline.
    .mul(mix(float(0.45), float(1), smoothstep(float(cutout * 0.6), float(0.92), card.a)))
    // Deep inside the crown a needle sees little sky: the trunk end of a branch is the dark of a
    // spruce, and its tips are where the light is.
    .mul(bent ? mix(float(interior), float(1), attribute<"float">("inner", "float")) : float(1))
    .mul(tint ? vec3(...tint) : vec3(1));
  // The floor. Nothing in a canopy is black: a needle in the shade is lit by the needles around it
  // and by the ground under the tree, so the shaded half of a crown has to keep a floor or it goes
  // to ink against the sky. It is a *scale* towards the colour's own peak, not a per-channel
  // maximum: a floor applied per channel lifts a dark needle's blue and red along with its green,
  // and the darkest texels come out grey.
  //
  // And it is the floor of *this* atlas, which is why it is a parameter. The lift is
  // `floor / peak`, so an absolute floor is only neutral for an atlas whose needles peak just above
  // it: the generated atlas peaks at 0.167 linear and the shared 0.14 floor barely touches it,
  // while the pine's peak at 0.106 takes a one-in-three lift on its average texel and up to five on
  // its darkest, which compresses the whole crown into one flat pale band. Measured from each
  // atlas, not guessed.
  const peak = needle.r.max(needle.g).max(needle.b).max(float(0.0001));
  const lifted = needle.mul(float(floor).div(peak).max(float(1)));
  // The ramp fills in the needle that has already survived the test, and never the gap beside it.
  //
  // `mix(card.a, 1, solid)` on its own is wrong in a way that only shows up once a surface uses the
  // ramp early: it raises a *transparent* texel towards solid, and it does so before the discard
  // runs, so every distant tree becomes an opaque slab of its own colour standing in the meadow.
  // Gating the fill on the texel already being above the cutoff keeps the intent — a crown that
  // gains density with distance — and loses only the part that was never foliage.
  const filled = mix(
    card.a,
    float(1),
    solid.mul(smoothstep(float(cutout), float(cutout).mul(8), card.a)),
  );
  material.colorNode = lifted;
  material.opacityNode = filled;
  if (relief !== undefined) {
    // Poly Haven's twig atlas carries a real tangent-space normal, so it goes in as one; the
    // generated atlas carries a height field instead, and `bumpMap` turns that into relief.
    if (arms === undefined) material.normalNode = bumpMap(texture(relief), float(0.55));
    else material.normalMap = relief;
  }
  // The bent crown normal is the geometry's own (see `spruce.ts`), unflipped on the back face. The
  // relief bump above perturbs that same geometry normal, so volume and relief are one node and
  // the map survives. Replacing the node with the bare geometry normal after the fact discarded
  // the relief — a crown of flat cards — so it is only the fallback for a crown whose art carries
  // no relief at all, and never overwrites a map the art did carry.
  if (bent && material.normalNode === null && material.normalMap === null)
    material.normalNode = normalViewGeometry;
  if (arms !== undefined) material.roughnessNode = texture(arms).g.mul(0.35).add(0.6);
  else material.roughness = 0.96;
  // And the light coming *through* the card, which the standard shading cannot produce.
  lightNeedles(
    material,
    occlusion.mul(bent ? attribute<"float">("inner", "float") : float(1)),
    light * 5.5,
  );
  sway(material, seconds, WIND.amplitude.crown);
  return material;
}

/**
 * Bracken: each card one photographed frond, cut by the atlas's own alpha.
 *
 * The same cut as the needles — Golus's mip compensation, so a frond at forty metres keeps its
 * leaflets instead of eroding to a stalk — and the same thin backlight a leaf one cell thick has. The
 * vertex colour is only the clump's own root shade; the green is the photograph's.
 */
function frondMaterial(
  diffuse: Texture | undefined,
  alpha: Texture | undefined,
  seconds: Node<"float">,
): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({
    metalness: 0,
    roughness: 0.85,
    side: DoubleSide,
  });
  if (diffuse === undefined || alpha === undefined) {
    material.colorNode = vec3(0.08, 0.2, 0.06);
  } else {
    const shade = attribute<"vec3">("color", "vec3");
    material.alphaTest = 0.4;
    material.alphaToCoverage = true;
    material.alphaTestNode = mipCompensatedCutoff(mipLevels(alpha).worst, 0.4);
    // A touch cooler and darker than the scan: under a spruce a fern is in the canopy's shade.
    material.colorNode = vec4(
      texture(diffuse)
        .rgb.mul(shade)
        .mul(vec3(0.82, 0.92, 0.78)),
      texture(alpha).r,
    );
    material.emissiveNode = canopyTranslucency(0.06);
  }
  sway(material, seconds, WIND.amplitude.grass);
  return material;
}

/** The colour a poppy is at the far edge of a meadow, where its petal is a handful of texels. */
const POPPY_RED = 0xd41f16;

/** What a petal transmits: the sun through one cell of pigment, which is red and not green. */
const PETAL_RED_TINT = 0xd8523a;

/** Every prop surface, plus the one uniform the wind reads. */
export interface IPropSurfaces {
  readonly advance: (elapsed: number) => void;
  /**
   * The live textures an imported image can replace, by `<surface>.<channel>`. The same texture
   * objects the materials sample, so a swap changes what they draw and adds no sampler.
   */
  readonly inputs: Record<string, Texture | undefined>;
  readonly dispose: () => void;
  readonly materials: IPropMaterials;
}

/**
 * Give a cutout surface the image-based light its silhouette needs.
 *
 * A cutout PBR material with no environment anywhere in the scene is what the engine prints
 * `TN_UNLIT_FOLIAGE` for: a needle card and its back face fall on one flat hemisphere value and
 * the crown reads as a painted board. The imported pack carries this per material because the
 * scene's own environment was reverted (it washed the ground white); the procedural starter draws
 * its own surfaces, so it has to carry the same light. One helper, so the two paths cannot drift.
 */
export function skyEnvironment(material: MeshStandardNodeMaterial, sky: Texture): void {
  material.envMap = sky;
  material.envMapIntensity = 1.13;
}

/**
 * Build every prop surface, loading the starter maps in the background.
 *
 * A map that never arrives leaves the prop drawn on its own colours rather than missing: the trunk is
 * still a trunk and the needles are still needles, which is the difference between a host with no
 * asset server and a broken scene.
 */
export async function createPropSurfaces(
  assets?: IAssetLoader,
  ground?: IPropGround,
  biome?: IWorldBiome,
  skyLight?: Texture,
): Promise<IPropSurfaces> {
  const seconds = uniform(0).setGroup(renderGroup) as unknown as Node<"float">;
  const under = ground === undefined ? undefined : groundHeight(ground);
  const [fernDiffuse, fernAlpha] = await Promise.all([
    map(assets, FERN_MAPS.diffuse, false),
    map(assets, FERN_MAPS.alpha, true),
  ]);
  const soil = await map(
    assets,
    biome !== undefined && !biome.lawnGround ? biome.maps.grass.diffuse : SOIL_MAP,
    false,
  );
  const [bark, stone, atlas, relief] = await Promise.all([
    surfaceMaps(assets, PROP_MAPS.bark),
    (async () => {
      const set = biome?.dryStones
        ? DRY_STONE_MAPS
        : biome?.crestRock
          ? {
              diffuse: biome.maps.rock.diffuse,
              normal: biome.maps.rock.normal ?? PROP_MAPS.stone.normal,
            }
          : biome?.mossGround
            ? {
                diffuse: "lichen_rock/lichen_rock_diff_512.jpg",
                normal: "lichen_rock/lichen_rock_nor_gl_512.jpg",
              }
            : PROP_MAPS.stone;
      const [diffuse, normal, arm] = await Promise.all([
        map(assets, set.diffuse, false, true),
        map(assets, set.normal, true, true),
        biome?.dryStones ? map(assets, DRY_STONE_MAPS.arm, true, true) : undefined,
      ]);
      return { diffuse, normal, arm };
    })(),
    map(assets, NEEDLE_ATLAS, false),
    map(assets, NEEDLE_SURFACE, true),
  ]);
  const rockSnow =
    biome?.stoneSnow === true ? await map(assets, biome.maps.snow.diffuse, false) : undefined;
  const textures: Texture[] = [
    ...(rockSnow ? [rockSnow] : []),
    ...(under ? [under.texture] : []),
    ...(soil ? [soil] : []),
    ...[fernDiffuse, fernAlpha].filter((found): found is Texture => found !== undefined),
    bark.diffuse,
    bark.normal,
    bark.roughness,
    stone.diffuse,
    stone.normal,
    stone.arm,
    atlas,
    relief,
  ].filter((found): found is Texture => found !== undefined);

  const barkMaterial = new MeshStandardNodeMaterial({ metalness: 0, roughness: 0.95 });
  if (bark.diffuse === undefined) barkMaterial.colorNode = vec3(0.26, 0.15, 0.11);
  else {
    barkMaterial.map = bark.diffuse;
    // Bark Brown 02 is a dark, damp-looking bark, and a spruce trunk spends most of its visible
    // length inside its own crown's shadow: untinted it renders as a black pole with a silhouette.
    // The lift is warm and well under 2, which keeps the plates legible without turning the trunk
    // into a highlight.
    // A set colorNode replaces `map`, so the lift multiplies the sampled bark instead of standing in for it.
    // Warmer than the texture: with the crown lifted off the trunk (`SPRUCE.standBareTrunk`) the
    // trunk is most of what a stand shows below eye level, and the Fab spruce's trunks read
    // orange-brown: a shaded Fab trunk at `meadow-close` is sRGB (92, 72, 58), where the old lift
    // (1.85, 1.7, 1.55) left a near-black pole (34, 37, 35); this one reads (58, 53, 42).
    barkMaterial.colorNode = texture(bark.diffuse).rgb.mul(vec3(5.2, 3.7, 2.6));
    // The root flare dies into the soil instead of meeting it at a clean bark line.
    intoGround(
      barkMaterial,
      barkMaterial.colorNode as Node<"vec3">,
      groundShare(under?.node),
      soil,
      false,
    );
  }
  if (bark.normal !== undefined) barkMaterial.normalMap = bark.normal;
  if (bark.roughness !== undefined) barkMaterial.roughnessMap = bark.roughness;
  sway(barkMaterial, seconds, WIND.amplitude.bark);

  // A Norway spruce is a dark blue-green, not the atlas's yellow-olive: the grade pulls red and blue down
  // and keeps green, and the higher cut lets the fringe of each spray break up into needles instead of
  // closing into a smooth-edged paddle.
  const crownMaterial = needleMaterial(atlas, relief, undefined, seconds, {
    bent: true,
    cutout: 0.52,
    // Low, because the floor is a lift *to* this level: at the shared 0.14 every needle darker than it
    // comes out exactly 0.14, and a crown whose texels all share one brightness is a flat paddle with
    // the needle detail scaled away.
    floor: 0.004,
    // Half the shared glow: with the crown lit as a volume its sun side already faces the light, and
    // the full translucency on top of that washed the near trees out to pale grey-green.
    light: 0.05,
    // Matched to the Fab spruce at `meadow-close` (PRD-870, 2026-11-10), tree band, sky dropped: the
    // middle tenth went from sRGB (65, 88, 66) to (56, 69, 63) against Fab's (47, 55, 44), the
    // darkest from (43, 61, 52) to (38, 49, 47) against (22, 30, 28). The floor 0.03 lifted every
    // texel of this grade to one value, which is what made the crown a flat paddle; the rest of the
    // gap is the mist and sky fill both arms share (a black crown still reads (63, 63, 68) at the
    // overview), not the needle.
    tint: [0.3, 0.36, 0.26],
    tip: [1.4, 1.25, 0.8],
    interior: 0.05,
  });
  const firMaps = await Promise.all([
    map(assets, FIR_MAPS.surface, false),
    map(assets, FIR_MAPS.normal, true),
    map(assets, FIR_MAPS.arms, true),
  ]);
  textures.push(...firMaps.filter((found): found is Texture => found !== undefined));
  // The prepared fir cuts against its own atlas, so it needs its own instance of the same
  // surface: two atlases are two textures, and a shared material could only sample one of them.
  const needlesMaterial = needleMaterial(firMaps[0], firMaps[1], firMaps[2], seconds);

  sway(needlesMaterial, seconds, WIND.amplitude.crown);

  // The prepared pine, and the card that stands in for it past the last band. Two textures, two
  // materials, and both of them fail soft: a machine that never ran the prep script has neither
  // file, and a crown with no atlas is the procedural green the flat stand-ins already use.
  const [pineAtlas, impostorCard] = await Promise.all([
    map(assets, PINE_ATLAS, false),
    map(assets, IMPOSTOR_CARD, false),
  ]);
  textures.push(
    ...[pineAtlas, impostorCard].filter((found): found is Texture => found !== undefined),
  );
  const pineMaterial = needleMaterial(pineAtlas, undefined, undefined, seconds, PINE_LOOK);
  // The far card is the same crown seen from far enough away to be a mass, so it is the same shader
  // with the ramp pulled forward: at the distances it draws at, a pine is not a spray of needles.
  const impostorMaterial = needleMaterial(impostorCard, undefined, undefined, seconds, {
    ...PINE_LOOK,
    cutout: IMPOSTOR.cutoff,
    ramp: { from: IMPOSTOR.from, to: IMPOSTOR.to },
  });

  const grassMaterial = new MeshStandardNodeMaterial({
    metalness: 0,
    roughness: 0.93,
    side: DoubleSide,
    vertexColors: true,
  });
  // Sun through a blade. A grass blade is one cell thick and translucent, and the light that comes
  // through the top half of it is most of what a meadow looks lit by — the vertex colour already
  // grades every blade from a dark root to a bright tip, so the tip's share of that light is a
  // channel away, and no second texture is spent on it.
  const blade = attribute<"vec3">("color", "vec3");
  grassMaterial.emissiveNode = canopyTranslucency(0.16).mul(blade.g.mul(2.2).min(float(1)));
  sway(grassMaterial, seconds, WIND.amplitude.grass);

  const stemMaterial = new MeshStandardNodeMaterial({
    metalness: 0,
    roughness: 0.9,
    side: DoubleSide,
    vertexColors: true,
  });
  // A poppy's stem and its leaves are as translucent as its petals, and a patch whose stems are
  // black rods under red flowers reads as wires with beads on them.
  stemMaterial.emissiveNode = canopyTranslucency(0.1);
  sway(stemMaterial, seconds, WIND.amplitude.stem);

  const petalMaterial = new MeshStandardNodeMaterial({
    metalness: 0,
    roughness: 0.74,
    side: DoubleSide,
  });
  petalMaterial.alphaTest = CUTOUT;
  petalMaterial.alphaToCoverage = true;
  if (atlas === undefined) petalMaterial.colorNode = vec3(0.72, 0.09, 0.08);
  else {
    // A poppy is five centimetres across: at any distance past twenty metres its petal is a handful
    // of texels, and a cutout that keeps only the texels which happen to clear the threshold is a
    // grey smudge where a red one should be. The same coverage ramp the crown uses is what makes a
    // patch of poppies read as red at the far edge of a meadow.
    const mip = mipLevels(atlas);
    const petal = texture(atlas);
    const solid = smoothstep(float(SOLID.from), float(SOLID.to), mip.area);
    petalMaterial.map = atlas;
    petalMaterial.alphaTestNode = mipCompensatedCutoff(mip.worst, CUTOUT);
    // The colour goes with the coverage: a petal cell is mostly empty, so its mip average is a dark
    // red, and a patch of poppies that goes solid at sixty metres would go black with it. The
    // sampled colour is faded into the red the game wants at that distance instead.
    petalMaterial.colorNode = vec4(
      mix(petal.rgb, color(POPPY_RED), solid),
      mix(petal.a, float(1), solid),
    );
    // A poppy petal is the most translucent thing in a meadow and the most saturated, and it is the
    // one surface whose colour has to survive the tone curve: lit by the fill alone, a dark red
    // petal takes the sky's blue and a patch of poppies goes violet, which is what the first capture
    // of this lane showed. Light comes *through* a petal, so it is emissive, and by exactly as much
    // as the distance fade asks for.
    // A poppy petal is the most translucent thing in a meadow, so it gets the same two-sided
    // wrap the canopy does — at a higher share, because a petal is one cell of pigment thin — with
    // the distance fade still folded in, so a patch stays red rather than violet at the far edge.
    petalMaterial.emissiveNode = canopyTranslucency(0.09, PETAL_RED_TINT).add(
      color(POPPY_RED).mul(float(0.1).add(solid.mul(0.34))),
    );
  }
  sway(petalMaterial, seconds, WIND.amplitude.petal);

  const stoneMaterial = stoneSurface(stone);
  // Cast the sun-facing surface: back-face depth leaves a lit strip at the sand intersection.
  if (biome?.stoneFrontFace) stoneMaterial.shadowSide = FrontSide;
  if (biome?.propStoneTint && stoneMaterial.colorNode)
    stoneMaterial.colorNode = (
      stone.diffuse ? (stoneMaterial.colorNode as Node<"vec3">) : vec3(0.4, 0.35, 0.3)
    ).mul(vec3(...biome.propStoneTint));
  if (biome?.propStoneTint && stoneMaterial.colorNode) {
    const albedo = stoneMaterial.colorNode as Node<"vec3">;
    const far = smoothstep(45, 140, length(cameraPosition.sub(positionWorld)));
    const luminance = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
    const ceiling = dot(vec3(...biome.distantStone), vec3(0.2126, 0.7152, 0.0722));
    stoneMaterial.colorNode = albedo.mul(
      mix(1, ceiling.div(luminance.max(ceiling).max(0.0001)), far),
    );
  }
  const rockGround = await createRockGround(assets, ground, biome);
  const materials: IPropMaterials = {
    bark: barkMaterial,
    crown: crownMaterial,
    fern: frondMaterial(fernDiffuse, fernAlpha, seconds),
    grass: grassMaterial,
    impostor: impostorMaterial,
    needles: needlesMaterial,
    petal: petalMaterial,
    pine: pineMaterial,
    stem: stemMaterial,
    stone: stoneMaterial,
  };
  if (biome !== undefined && !biome.lawnGround) {
    // colorNode already consumes blade colour; Three must not multiply it a second time.
    grassMaterial.vertexColors = false;
    grassMaterial.colorNode = blade.mul(vec3(...biome.propGrassTint));
    grassMaterial.emissiveNode = vec3(0);
    if (!biome.propStoneTint && stoneMaterial.colorNode)
      stoneMaterial.colorNode = (stoneMaterial.colorNode as Node<"vec3">).mul(
        vec3(...biome.stoneTint),
      );
  }
  if (biome?.crestRock) {
    const rock = stone.diffuse ? alpineRockAlbedo(stone.diffuse) : vec3(0.42, 0.43, 0.38);
    const snow = rockSnow ? texture(rockSnow, positionWorld.xz.div(12)).rgb : vec3(0.82, 0.86, 0.9);
    stoneMaterial.colorNode = mix(
      alpineRockColor(rock),
      snow.mul(vec3(...biome.snowTint)),
      smoothstep(0.12, 0.82, alpineSnowCover(biome)),
    );
  }
  if (biome?.mossGround) {
    stoneMaterial.colorNode = (stoneMaterial.colorNode as Node<"vec3">).mul(1.35);
    const cover =
      biomeWeights(
        biome,
        float(1).sub(normalWorldGeometry.y),
        float(0),
        bakedNoise(positionWorld.mul(0.05)),
      ).snow ?? float(0);
    const snow = rockSnow ? texture(rockSnow, positionWorld.xz.div(12)).rgb : vec3(0.82, 0.86, 0.9);
    const side = stoneMaterial.colorNode as Node<"vec3">;
    stoneMaterial.emissiveNode = side.mul(0.18).mul(float(1).sub(cover));
    stoneMaterial.colorNode = mix(side, snow.mul(vec3(...biome.snowTint)), cover);
    stoneMaterial.normalNode = normalize(
      mix(
        (stoneMaterial.normalNode as Node<"vec3"> | null) ??
          transformNormalToView(normalWorldGeometry),
        transformNormalToView(normalWorldGeometry),
        cover,
      ),
    );
    if (skyLight) skyEnvironment(stoneMaterial, skyLight);
  }
  // Albedo-coloured ground bounce keeps unlit beach faces legible without another texture tap.
  if (biome?.propStoneTint && stoneMaterial.colorNode)
    stoneMaterial.emissiveNode = (stoneMaterial.colorNode as Node<"vec3">).mul(0.07);
  rockGround?.apply(stoneMaterial);
  // The alpha-cut, double-sided surfaces: a needle card, a frond, a petal. Without an image-based
  // light each is a flat paddle, which is the paperboard the engine warns about at scene entry.
  if (skyLight)
    for (const role of ["crown", "needles", "pine", "impostor", "fern", "petal"] as const)
      skyEnvironment(materials[role] as MeshStandardNodeMaterial, skyLight);
  let disposed = false;
  return {
    inputs: {
      "bark.albedo": bark.diffuse,
      "bark.normal": bark.normal,
      "bark.roughness": bark.roughness,
      "stone.albedo": stone.diffuse,
      "stone.normal": stone.normal,
    },
    advance: (elapsed: number) => {
      (seconds as unknown as { value: number }).value = elapsed;
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      for (const material of Object.values(materials) as Material[]) material.dispose();
      for (const texture of textures) texture.dispose();
      rockGround?.dispose();
    },
    materials,
  };
}
