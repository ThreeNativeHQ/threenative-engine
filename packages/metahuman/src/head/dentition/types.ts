/** Crown identity adjustments in the FACE neutral chart. Controls use unit weights. */
export interface IDentalSettings {
  readonly length?: number;
  readonly spacing?: number;
  readonly upperShift?: number;
  readonly lowerShift?: number;
  readonly overbite?: number;
  readonly overjet?: number;
  readonly wear?: number;
  readonly canine?: number;
  readonly recession?: number;
  readonly narrow?: number;
  readonly frontPair?: number;
  readonly roundness?: number;
  readonly irregularity?: number;
  readonly seed?: number;
  readonly variation?: number;
  readonly variant?: number;
  readonly whiteness?: number;
  readonly gumTone?: number;
  /** Column-major lower-to-upper affine transform at closed bite. */
  readonly closedFrame?: readonly number[];
}

export interface IDentalCrown {
  readonly start: number;
  readonly end: number;
  /** Half-open span of index entries. */
  readonly first: number;
  readonly last: number;
}

export interface IDentalArch {
  readonly start: number;
  readonly gums: number;
  readonly wall: number;
  readonly end: number;
}

export interface IDentition {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
  readonly colors: Float32Array;
  /** Per vertex: tissue kind, crown height, flank, gingival distance in mm. */
  readonly tissue: Float32Array;
  /** Upper then lower, with fourteen ordered crowns in each arch. */
  readonly crowns: readonly IDentalCrown[];
  readonly arches: readonly [IDentalArch, IDentalArch];
  /** Closed-bite intrusion in metres, one value per lower crown. */
  readonly relief: readonly number[];
}
