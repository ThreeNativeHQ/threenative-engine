/**
 * Road-corridor clearance for scenery: does this building's footprint sit on the track?
 *
 * The failure this replaces is not subtle and it is not rare. A generator places roadside props
 * from a scatter or a street plan; nothing in the engine knows where the road is, so a building
 * lands across the corridor and the only way an author finds out is by driving into it. Three
 * rounds of a game were spent writing throwaway `clearance.mjs` scripts against a footprint the
 * script only approximated as a circle — which passes a long building rotated across a corner.
 *
 * So this measures the **oriented footprint** against the corridor's **polyline**, not a centre
 * point against a radius: the distance is the true gap between the footprint's outline and the
 * corridor's edge. A footprint may be a rectangle (any yaw) or a circle.
 *
 * It decides no appearance and places nothing by itself beyond the offset an author asked for: the
 * footprint, the corridor and the margin all come from the game.
 */

/** One centreline point, in world metres, in the XZ plane. */
export interface ICorridorPoint {
  readonly x: number;
  readonly z: number;
}

export interface ICorridorOptions {
  /** Half of the drivable width, measured from the centreline, in metres. */
  readonly halfWidth: number;
  /**
   * Clearance every footprint must keep beyond the corridor's own edge, in metres. A barrier or a
   * tarmac lip is the reason this is separate from `halfWidth`: the road is one number the
   * physics already knows, and how far scenery must stand back from it is the game's rule.
   */
  readonly margin?: number;
  /**
   * Whether the last point joins the first. A lap is closed (the racing kit's circuit); a street
   * plan that starts and ends at opposite ends of the map is open. Default `true`.
   */
  readonly closed?: boolean;
}

/**
 * A scenery footprint, in the XZ plane.
 *
 * A rectangle is `halfExtents` + `rotationY`; `rotationY` follows three's Y rotation, so the
 * footprint's local +x points at world `(cos, 0, -sin)`. A circle is `radius` alone, which is what
 * a tree or a barrel is — and what everything else must not be approximated as.
 */
export type ISceneryFootprint =
  | {
      readonly center: { readonly x: number; readonly z: number };
      readonly halfExtents: { readonly x: number; readonly z: number };
      readonly rotationY?: number;
    }
  | {
      readonly center: { readonly x: number; readonly z: number };
      readonly radius: number;
    };

/** The footprints whose gap is measured between outlines: everything but a circle. */
type IRectangularFootprint = Exclude<ISceneryFootprint, { radius: number }>;

export interface ICorridorClearance {
  /** True when nothing of the footprint is inside the corridor plus its margin. */
  readonly clear: boolean;
  /**
   * The gap from the footprint's outline to the corridor's centreline, in metres. Zero means the
   * outline reaches the centreline — a footprint straddling the road has no gap left to measure,
   * which is why {@link clearance} floors at the corridor's own width.
   */
  readonly gap: number;
  /**
   * The gap past the corridor's edge and margin, in metres. Negative is how far the footprint
   * reaches into the corridor, so an author sees the size of the mistake rather than "false".
   * It floors at `-(halfWidth + margin)` when the footprint swallows the centreline.
   */
  readonly clearance: number;
  /**
   * Unit XZ direction that moves the footprint out of the corridor. Points from the corridor
   * towards the footprint when it is already clear, so `place()` can use one sign throughout.
   */
  readonly push: { readonly x: number; readonly z: number };
  /** Distance from the footprint's centre to the nearest centreline segment, metres. */
  readonly centerDistance: number;
}

const EPSILON = 1e-9;

/** A rectangle's four corners, world XZ, in winding order. */
function footprintCorners(footprint: IRectangularFootprint): ICorridorPoint[] {
  const { x, z } = footprint.center;
  const yaw = footprint.rotationY ?? 0;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const hx = footprint.halfExtents.x;
  const hz = footprint.halfExtents.z;
  const corners: ICorridorPoint[] = [];
  for (const [localX, localZ] of [
    [-hx, -hz],
    [hx, -hz],
    [hx, hz],
    [-hx, hz],
  ] as const) {
    // Three's Y rotation: +x → (cos, -sin), +z → (sin, cos).
    corners.push({ x: x + localX * cos + localZ * sin, z: z - localX * sin + localZ * cos });
  }
  return corners;
}

/**
 * Segment-to-segment distance in 2D, exact, for the four edge pairs.
 *
 * `from` is always the footprint's point and `to` the corridor's, so `from - to` points out of the
 * corridor whichever of the four pairs is nearest. Measuring a corridor endpoint against a
 * footprint edge reverses that pair, and the push then points into the road.
 */
function segmentDistance(
  a0: ICorridorPoint,
  a1: ICorridorPoint,
  b0: ICorridorPoint,
  b1: ICorridorPoint,
): { distance: number; from: ICorridorPoint; to: ICorridorPoint } {
  const intersects = segmentsCross(a0, a1, b0, b1);
  if (intersects) {
    return { distance: 0, from: a0, to: a0 };
  }
  const candidates: Array<{ distance: number; from: ICorridorPoint; to: ICorridorPoint }> = [];
  for (const point of [a0, a1]) {
    const nearest = closestOnSegment(point, b0, b1);
    candidates.push({
      distance: Math.hypot(point.x - nearest.x, point.z - nearest.z),
      from: point,
      to: nearest,
    });
  }
  for (const point of [b0, b1]) {
    const nearest = closestOnSegment(point, a0, a1);
    candidates.push({
      distance: Math.hypot(nearest.x - point.x, nearest.z - point.z),
      from: nearest,
      to: point,
    });
  }
  return candidates.reduce((best, candidate) =>
    candidate.distance < best.distance ? candidate : best,
  );
}

function segmentsCross(
  a0: ICorridorPoint,
  a1: ICorridorPoint,
  b0: ICorridorPoint,
  b1: ICorridorPoint,
): boolean {
  const d1 = cross(b0, b1, a0);
  const d2 = cross(b0, b1, a1);
  const d3 = cross(a0, a1, b0);
  const d4 = cross(a0, a1, b1);
  return (
    (d1 > 0 !== d2 > 0 || Math.abs(d1) < EPSILON || Math.abs(d2) < EPSILON) &&
    (d3 > 0 !== d4 > 0 || Math.abs(d3) < EPSILON || Math.abs(d4) < EPSILON) &&
    !((d1 === 0 && d2 === 0) || (d3 === 0 && d4 === 0))
  );
}

function cross(origin: ICorridorPoint, a: ICorridorPoint, b: ICorridorPoint): number {
  return (a.x - origin.x) * (b.z - origin.z) - (a.z - origin.z) * (b.x - origin.x);
}

function closestOnSegment(
  point: ICorridorPoint,
  from: ICorridorPoint,
  to: ICorridorPoint,
): ICorridorPoint {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const lengthSq = dx * dx + dz * dz;
  if (lengthSq < EPSILON) return { x: from.x, z: from.z };
  const t = Math.min(
    1,
    Math.max(0, ((point.x - from.x) * dx + (point.z - from.z) * dz) / lengthSq),
  );
  return { x: from.x + dx * t, z: from.z + dz * t };
}

/** The corridor as pairs of points, once, so a run of props does not rebuild it per footprint. */
function corridorSegments(
  points: readonly ICorridorPoint[],
  closed: boolean,
): readonly (readonly [ICorridorPoint, ICorridorPoint])[] {
  if (points.length < 2) {
    throw new Error(
      "TN_SCENERY_CORRIDOR_INVALID: a corridor needs at least two centreline points.",
    );
  }
  const segments: Array<readonly [ICorridorPoint, ICorridorPoint]> = [];
  for (let index = 0; index + 1 < points.length; index += 1) {
    segments.push([points[index] as ICorridorPoint, points[index + 1] as ICorridorPoint]);
  }
  if (closed) {
    const first = points[0] as ICorridorPoint;
    const last = points[points.length - 1] as ICorridorPoint;
    if (Math.hypot(first.x - last.x, first.z - last.z) > EPSILON) segments.push([last, first]);
  }
  return segments;
}

/**
 * How far a footprint is from a road corridor, and which way to move it out.
 *
 * @situation reject or offset a roadside prop whose footprint reaches the track
 * @constraint the footprint's outline is measured, not its centre: a long building rotated across a corner is the case this exists for
 * @example const { clear, clearance } = clearOfCorridor({ center: { x, z }, halfExtents: { x: 6, z: 4 }, rotationY: yaw }, circuitPoints, { halfWidth: 11, margin: 2 });
 */
export function clearOfCorridor(
  footprint: ISceneryFootprint,
  corridor: readonly ICorridorPoint[],
  options: ICorridorOptions,
): ICorridorClearance {
  const margin = options.margin ?? 0;
  if (!(options.halfWidth >= 0)) {
    throw new Error(
      "TN_SCENERY_CORRIDOR_INVALID: halfWidth must be a non-negative number of metres.",
    );
  }
  const segments = corridorSegments(corridor, options.closed !== false);
  const corners = "radius" in footprint ? undefined : footprintCorners(footprint);
  const center = footprint.center;
  let gap = Number.POSITIVE_INFINITY;
  let gapFrom: ICorridorPoint = center;
  let gapTo: ICorridorPoint = center;
  let centerDistance = Number.POSITIVE_INFINITY;
  let nearestOnLine: ICorridorPoint = center;
  for (const [start, end] of segments) {
    const projected = closestOnSegment(center, start, end);
    const distance = Math.hypot(projected.x - center.x, projected.z - center.z);
    if (distance < centerDistance) {
      centerDistance = distance;
      nearestOnLine = projected;
    }
    if (corners === undefined) continue;
    const edge = edgeGap(corners, start, end);
    if (edge.distance < gap) {
      gap = edge.distance;
      gapFrom = edge.from;
      gapTo = edge.to;
    }
  }
  if ("radius" in footprint) {
    gap = Math.max(0, centerDistance - footprint.radius);
    gapTo = nearestOnLine;
  }
  const clearance = gap - options.halfWidth - margin;
  return {
    centerDistance,
    clear: clearance >= 0,
    clearance,
    gap,
    push: pushDirection(gapFrom, gapTo, center, segmentAt(segments, nearestOnLine), nearestOnLine),
  };
}

/** The gap between the footprint's outline and one corridor segment. */
function edgeGap(
  corners: readonly ICorridorPoint[],
  start: ICorridorPoint,
  end: ICorridorPoint,
): { distance: number; from: ICorridorPoint; to: ICorridorPoint } {
  let best = Number.POSITIVE_INFINITY;
  let bestFrom: ICorridorPoint = corners[0] as ICorridorPoint;
  let bestTo = bestFrom;
  for (let index = 0; index < corners.length; index += 1) {
    const a = corners[index] as ICorridorPoint;
    const b = corners[(index + 1) % corners.length] as ICorridorPoint;
    const edge = segmentDistance(a, b, start, end);
    if (edge.distance < best) {
      best = edge.distance;
      bestFrom = edge.from;
      bestTo = edge.to;
    }
  }
  return { distance: best, from: bestFrom, to: bestTo };
}

/** The corridor segment nearest the footprint: where the push falls back to the road's normal. */
function segmentAt(
  segments: readonly (readonly [ICorridorPoint, ICorridorPoint])[],
  point: ICorridorPoint,
): { readonly x: number; readonly z: number } {
  let best = Number.POSITIVE_INFINITY;
  let direction = { x: 1, z: 0 };
  for (const [start, end] of segments) {
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const length = Math.hypot(dx, dz);
    if (length < EPSILON) continue;
    const projected = closestOnSegment(point, start, end);
    const distance = Math.hypot(projected.x - point.x, projected.z - point.z);
    if (distance < best) {
      best = distance;
      direction = { x: dx / length, z: dz / length };
    }
  }
  return direction;
}

/**
 * Which way "out" is.
 *
 * When the gap has a real direction (two distinct closest points) that direction is exact. When it
 * does not — a footprint sitting on the centreline — the corridor's own normal decides, so the
 * answer is a side rather than a NaN.
 */
function pushDirection(
  from: ICorridorPoint,
  to: ICorridorPoint,
  center: { readonly x: number; readonly z: number },
  segment: { readonly x: number; readonly z: number },
  nearestOnLine: ICorridorPoint,
): { readonly x: number; readonly z: number } {
  const dx = from.x - to.x;
  const dz = from.z - to.z;
  const length = Math.hypot(dx, dz);
  if (length > 1e-6) return { x: dx / length, z: dz / length };
  // The centre's side of the centreline: the left normal of the segment is (-z, x).
  const side = (center.x - nearestOnLine.x) * -segment.z + (center.z - nearestOnLine.z) * segment.x;
  const sign = side < 0 ? -1 : 1;
  return { x: -segment.z * sign, z: segment.x * sign };
}

export interface ISceneryPlacement {
  /** Where the footprint must stand to clear the corridor. */
  readonly position: { readonly x: number; readonly z: number };
  /** How far it was moved from where the game asked for it, metres. */
  readonly offset: number;
  readonly clearance: ICorridorClearance;
}

export interface ISceneryPlacerOptions extends ICorridorOptions {
  /**
   * How many times to re-measure after moving, before giving up. Two is enough for a convex
   * footprint against a polyline in every case this has met; the ceiling is what keeps a
   * pathological layout from looping, and a failure names the layout rather than hanging.
   */
  readonly maxAttempts?: number;
}

/**
 * A corridor and its rule, asked the same question for every prop on it.
 *
 * The loop that used to be copied into a game's throwaway script: measure, move, measure again.
 * `reject` is the other half of the answer — a scatter that must not put a building on the track
 * throws it away rather than sliding it somewhere the author never intended.
 *
 * @situation reject or slide roadside buildings and props clear of a track spline
 * @example
 * const placer = new SceneryPlacer(circuitPoints, { halfWidth: 11, margin: 2 });
 * const { position } = placer.place({ center, halfExtents: { x: 6, z: 4 }, rotationY: yaw });
 */
export class SceneryPlacer {
  readonly corridor: readonly ICorridorPoint[];
  readonly settings: ISceneryPlacerOptions;

  constructor(corridor: readonly ICorridorPoint[], settings: ISceneryPlacerOptions) {
    if (!(settings.halfWidth >= 0)) {
      throw new Error(
        "TN_SCENERY_CORRIDOR_INVALID: halfWidth must be a non-negative number of metres.",
      );
    }
    this.corridor = corridor;
    this.settings = settings;
  }

  /** Would this footprint clear the corridor where it stands? */
  clearance(footprint: ISceneryFootprint): ICorridorClearance {
    return clearOfCorridor(footprint, this.corridor, this.settings);
  }

  /** True when the footprint does not clear where it stands — the reject half of a scatter. */
  rejects(footprint: ISceneryFootprint): boolean {
    return !this.clearance(footprint).clear;
  }

  /**
   * Slide the footprint out along the corridor's normal until it clears, or fail naming it.
   *
   * A footprint that cannot be cleared in `maxAttempts` throws `TN_SCENERY_PLACEMENT_FAILED` with
   * the corridor it could not clear: a silent pass here is a building on the track.
   */
  place(footprint: ISceneryFootprint): ISceneryPlacement {
    const maxAttempts = this.settings.maxAttempts ?? 4;
    let center = { x: footprint.center.x, z: footprint.center.z };
    let moved = 0;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const clearance = this.clearance(this.withCenter(footprint, center));
      if (clearance.clear) return { clearance, offset: moved, position: center };
      // A footprint whose outline still leaves a gap is moved by exactly that overlap. One whose
      // outline reaches the centreline has no depth left to read off the gap, so it is moved by
      // its own reach: a building across a road is put beyond the corridor in one step instead of
      // being nudged into it repeatedly. Both add a millimetre so the next measurement starts on
      // the clear side and a floating-point tie cannot report a move that did not happen.
      const step =
        clearance.gap > 0
          ? Math.abs(clearance.clearance) + 1e-3
          : this.settings.halfWidth + (this.settings.margin ?? 0) + reach(footprint) + 1e-3;
      center = { x: center.x + clearance.push.x * step, z: center.z + clearance.push.z * step };
      moved += step;
    }
    const clearance = this.clearance(this.withCenter(footprint, center));
    if (clearance.clear) return { clearance, offset: moved, position: center };
    throw new Error(
      `TN_SCENERY_PLACEMENT_FAILED: a footprint at (${String(footprint.center.x)}, ${String(footprint.center.z)}) did not clear the corridor in ${String(maxAttempts)} move(s); check that the corridor is a road and not the layout's own loop.`,
    );
  }

  private withCenter(
    footprint: ISceneryFootprint,
    center: { x: number; z: number },
  ): ISceneryFootprint {
    return { ...footprint, center } as ISceneryFootprint;
  }
}

/** The furthest any part of the footprint stands from its centre, metres. */
function reach(footprint: ISceneryFootprint): number {
  return "radius" in footprint
    ? footprint.radius
    : Math.hypot(footprint.halfExtents.x, footprint.halfExtents.z);
}
