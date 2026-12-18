import type { Matrix4, Vector3 } from "three";
import type { IPatternElastic, IPatternPleats } from "./pattern.js";

/** A sewn seam pair between two mesh vertices, with PBD strength and optional tear threshold. */
export type IPatternSeamEntry = [number, number, { strength: number; tear?: number }];

/** A contiguous run of triangles belonging to one pattern panel. */
export interface IPatternMeshGroup {
  readonly id: string;
  readonly start: number;
  readonly count: number;
  readonly grain?: number;
}

/** A pin bound to one skin triangle in barycentric coordinates plus its local frame offset. */
export interface IPatternAnchor {
  readonly id: number;
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly w: readonly [number, number, number];
  readonly d: readonly [number, number, number];
}

/** Seated-lap guide state: the neutral cut, hip frame and the thigh angles it was seated at. */
export interface ILapState {
  readonly bones: readonly (readonly number[])[];
  readonly hip: Vector3;
  readonly lean: number;
  readonly neutral: Float32Array;
  reference: readonly [number, number];
  readonly size: number;
  readonly span: number;
}

/** The meshed pattern: simulation positions, rest frames, seams and panel groups. */
export interface IPatternMesh {
  positions: Float32Array;
  rest2d: Float32Array;
  rest: Float32Array;
  uv: Float32Array;
  indices: Uint32Array;
  seams: IPatternSeamEntry[];
  pins: number[];
  pinnedElastic: Set<IPatternElastic>;
  elastic: Array<[number, number, IPatternElastic]>;
  panelIds: Uint16Array;
  groups: IPatternMeshGroup[];
  anchors?: IPatternAnchor[];
  pleats?: IPatternPleats;
  rowWidth?: number;
  grain?: Float32Array;
  creases?: Array<[number, number]>;
  lap?: ILapState;
  bindPelvis?: Matrix4;
}

/** Per-vertex simulation state a surface builder samples for display. */
export interface IClothFieldState {
  positions: Float32Array;
  indices: Uint32Array;
  thickness?: number;
  strain?: Float32Array;
  damage?: Float32Array;
  contact?: Float32Array;
  pinned?: Uint8Array;
  outward?: boolean;
}
