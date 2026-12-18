/**
 * Hair authoring data types: binary archive shapes, procedural groom recipes,
 * vertex edits, flow maps and the static groom buffers consumed by the Ogawa
 * Alembic writer.
 */

export type MeshWarningKind = "hair_cards" | "open_sheets" | "low_poly" | "full_body" | null;

export interface IMeshDiagnostics {
  boundaryRatio: number;
  componentCount: number;
  alphaCutoutRatio: number;
  repairedSeams: number;
  repairedWindingTris: number;
  warningKind: MeshWarningKind;
}

export interface ITexture8 {
  width: number;
  height: number;
  rgba8: Uint8Array;
}

export interface ILoadedMesh {
  name: string;
  vertexCount: number;
  triangleCount: number;
  /** Blender +Z up world coordinates, length = vertexCount * 3 */
  positions: Float32Array;
  /** Optional authored smooth vertex normals (Blender +Z up), length = vertexCount * 3 */
  normals?: Float32Array | null;
  /** length = triangleCount * 3 */
  indices: Int32Array;
  /** Per-vertex UVs (Blender +V up), length = vertexCount * 2 */
  vertexUv?: Float32Array | null;
  /** Per-triangle corner UVs, length = triangleCount * 6 */
  triangleUv: Float32Array | null;
  vertexColors: Float32Array | null;
  baseColorTex: ITexture8 | null;
  normalTex: ITexture8 | null;
  baseColorLinear: [number, number, number];
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  diagnostics?: IMeshDiagnostics;
}

export interface ISolverMeshPayload {
  vertexCount: number;
  triangleCount: number;
  positions: Float32Array;
  indices: Int32Array;
  triangleUv: Float32Array | null;
  vertexColors: Float32Array | null;
  baseColorTex: ITexture8 | null;
  normalTex: ITexture8 | null;
  baseColorLinear: [number, number, number];
  originalVertexCount: number;
}

export interface ISolverHeadPayload {
  vertexCount: number;
  triangleCount: number;
  positions: Float32Array;
  indices: Int32Array;
  originalVertexCount: number;
}

export type ThreadMode = "auto" | "max" | "half" | "single";

export interface ISolveParams {
  frontAxis: number; // 0=Auto, 1=+X, 2=-X, 3=+Y, 4=-Y
  partingMode: number; // 0=Auto, 1=Center, 2=Left, 3=Right, 4=Whorl
  seed: number;
  strandCount: number;
  pointsPerCurve: number;
  flowPrecision: number; // 0=Auto, 1=Coarse, 2=Standard, 3=Fine
  threadMode: ThreadMode;
  maxLosslessPts: number;
  rootRadiusMm: number;
  tipRadiusMm: number;
  volumeLoft: number;
  headClearanceMm: number;
}

export interface IFinishParams {
  children: number; // 1..5
  density: number; // 0.05..1.0
  radiusScale: number; // 0.2..3.0
  clump: number; // 0.0..1.5
  flyaways: number; // 0.0..2.0
}

export interface IShaderParams {
  mode: number; // 0=Source, 1=DarkBrown, 2=Champagne, 3=Custom
  rootColor: [number, number, number];
  midColor: [number, number, number];
  tipColor: [number, number, number];
  lightAngleDeg: number;
  roughness: number;
  shadowStrength: number;
  selfAoStrength: number;
  enableAo: boolean;
  enableCavity: boolean;
  showHair: boolean;
  showScalp: boolean;
  showSource: boolean;
  showGuides: boolean;
}

export interface IXpbdParams {
  enabled: boolean;
  inertia: number;
  stiffness: number;
  damping: number;
  wind: number;
}

export interface IGpuPrepacked {
  pointCount: number;
  curveCount: number;
  stripIndexCount: number;
  parentPts: Float32Array;
  shadePts: Float32Array;
  links: Uint32Array;
  curvesMeta: Float32Array;
  stripIndices: Uint32Array;
  densityIndexCounts: Uint32Array;
  guideLines: Float32Array;
  xpbdGuideCount: number;
  xpbdGuides: Float32Array;
  xpbdMacroCount: number;
  xpbdMacroGuides: Float32Array;
  xpbdMacroBinds: Float32Array;
  xpbdSkinBinds: Float32Array;
}

export interface IGroomBuffers {
  /** Total curves = guideCount + renderCount */
  guideCount: number;
  renderCount: number;
  gpu: IGpuPrepacked;
  /** Lossless render curves (for Alembic export) */
  renderOffsets: Int32Array;
  renderPointCount: number;
  renderPositions: Float32Array;
  renderRadius: Float32Array;
  renderColor: Float32Array;
  renderRootUv: Float32Array;
  renderLockId: Int32Array;
  /** Guide curves (for visualization & Alembic export) */
  guideOffsets: Int32Array;
  guidePointCount: number;
  guidePositions: Float32Array;
  guideRadius: Float32Array;
  guideColor: Float32Array;
  guideRootUv: Float32Array;
  guideLockId: Int32Array;
  /** Binding scalp mesh */
  scalpVertexCount: number;
  scalpTriangleCount: number;
  scalpPositions: Float32Array;
  scalpIndices: Int32Array;
  scalpUv: Float32Array;
  /** Frame & diagnostics */
  frontAxis: number;
  headCenter: [number, number, number];
  headRadius: number;
  frameScale: number;
  referenceColor: [number, number, number];
  tipRadiusWorld: number;
  elapsedMs: number;
  threadsUsed: number;
  stats: Record<string, unknown>;
}

export interface IFlowMap {
  width: number;
  height: number;
  gray: Uint8Array;
  uv: Uint16Array;
  coverage?: Uint8Array;
}

/** A strand-only HAI5 archive: 24-station curves plus guide link indices. */
export interface IStrandAsset {
  strandOnly?: boolean;
  src?: Float32Array;
  fibers?: Float32Array;
  follicleIds?: Uint32Array;
  guideLockId?: Int32Array;
  renderLockId?: Int32Array;
  links?: Uint16Array;
}

/** A fitted hair asset, HAI1-HAI4 plus the optional strand-only HAI5 payload. */
export interface IHairAsset {
  strandOnly?: boolean;
  positions?: Float32Array;
  indices?: Uint32Array;
  flowMap?: IFlowMap;
  widths?: Uint8Array;
  src?: Float32Array;
  fibers?: Float32Array;
  follicleIds?: Uint32Array;
  guideLockId?: Int32Array;
  renderLockId?: Int32Array;
  links?: Uint16Array;
}

export type HairWeightHit = [id: number, weight: number];
export type HairShapeHit = [id: number, path: number[]];
export type HairEditHit = HairWeightHit | HairShapeHit;

/** One persisted authoring edit. Each operation uses the fields it needs. */
export interface IHairEdit {
  op:
    | "Comb"
    | "Grab"
    | "Cut"
    | "Grow"
    | "Smooth"
    | "Puff"
    | "Pin"
    | "Tint"
    | "Untint"
    | "Shape"
    | "Scissors"
    | "Refine";
  t?: number;
  delta?: [number, number, number];
  hits?: HairEditHit[];
  cuts?: number[];
  locks?: number[][];
}

export interface IHairFit {
  up?: "y" | "z";
  scale?: number;
  height?: number;
  depth?: number;
  x?: number;
  y?: number;
  z?: number;
  pitch?: number;
  yaw?: number;
  parting?: number;
  follow?: boolean;
  comb?: boolean;
  bangs?: boolean;
  longLocks?: boolean;
  hairline?: number;
  drape?: number;
  sweep?: number;
}

export interface IHairZone {
  length?: number;
  curl?: number;
  part?: number;
  volume?: number;
  hold?: number;
}

export interface IHairRecipe {
  cut: string;
  coverage?: number;
  renderMode?: "hybrid" | "strands";
  density: number;
  width: number;
  length: number;
  volume: number;
  part: number;
  curl: number;
  clump: number;
  frizz: number;
  gloss: number;
  roots: number;
  tips: number;
  stiffness: number;
  damping: number;
  friction?: number;
  wind: number;
  hold: number;
  edits: IHairEdit[];
  zones: Record<string, IHairZone>;
  strandOnly?: boolean;
  pending?: boolean;
  strandDetail?: boolean;
  adaptiveStrands?: boolean;
  accent?: string;
  rootColor?: string;
  rootLength?: number;
  rootFeather?: number;
  endHeight?: number;
  edgeHeight?: number;
  tipVariation?: number;
  rootOffsets?: number[];
  guideWidths?: number[];
  strandDepth?: number;
  strandChroma?: number;
  tipFullness?: number;
  rootFade?: number;
  lockGroups?: { name: string; guides: number[] }[];
  fit?: IHairFit;
}

export interface IBaseGroom {
  src: Float32Array;
  fibers?: Float32Array;
  links?: Uint16Array;
  fiberRoots?: Float32Array;
  widths?: Uint8Array;
  strandOnly?: boolean;
  cut?: string;
  wispStart?: number;
}

export interface IStyledGroom {
  out: Float32Array;
  holds: Float32Array;
  zones: Uint8Array;
}

export interface IHairGeometry {
  readonly attributes: { readonly position: { readonly array: ArrayLike<number> } };
  readonly index: { readonly array: ArrayLike<number> };
}

export interface IContactSurface {
  positions: Float32Array;
  index: Uint32Array | Int32Array;
  anchor?: Float32Array;
}

export interface IContactField {
  data: Uint8Array;
  gap(x: number, y: number, z: number): number;
  project(p: Float32Array, i: number, margin?: number, h?: number): boolean;
}

export interface IScalpBody {
  anchor: Float32Array;
  triangles: Uint32Array | Int32Array;
}

export interface IScalpHead {
  anchor?: Float32Array;
}

export interface IScalpField {
  data: Uint8Array;
  w: number;
  h: number;
  project(points: Float32Array, k: number, margin?: number): void;
}

export interface IWigFit {
  scale: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** Screen-space depth query returned by `hairLayer`, with optional tile cover. */
export interface IHairLayerDepth {
  (x: number, y: number, i: number): number;
  cover?(x0: number, y0: number, x1: number, y1: number): void;
}

/** One frozen projection of the editable fibers for depth-tested strokes. */
export interface IFiberProjection {
  points: Float32Array;
  perspective: boolean;
  depth: (x: number, y: number) => number;
  fibers: {
    out: Float32Array;
    ids: Uint16Array;
    times?: Float32Array;
    shade?: Float32Array;
  };
  base: IBaseGroom;
  zones: Uint8Array;
  w: number;
  h: number;
  front?: IHairLayerDepth;
}
