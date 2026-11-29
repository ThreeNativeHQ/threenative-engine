// The portal rules, pure: where a shot puts a portal, when a body is inside one, and how a body
// leaves the other. No meshes and no physics here, so every rule is a function of its inputs.
//
// Reference cards (`engine_reference_detail` on `glportal`). Algorithms and numbers only.
import { Vector3 } from "three";
import type { IMarkedPanel } from "../level.js";

export const PORTAL = {
  /** One unit wide, two tall. glportal `portal-surface-placement`, source/Portal.cpp:68. */
  width: 1,
  height: 2,
  /** Off the surface, metres. glportal `portal-surface-placement`, source/Portal.cpp:23. */
  clearance: 0.01,
  /** The trigger box is the portal scale divided by this, per axis. glportal `portal-trigger-volume`, source/WorldHelper.cpp:49. */
  triggerDivisor: 1.15,
  /** How far in front of the surface the trigger reaches, metres. glportal `portal-uncollider`, depth 0.499, source/Portal.cpp:122. */
  triggerDepth: 0.5,
  /** The opening sweep: 250 ms, ease-in-out, half size at the midpoint. glportal `portal-open-animation`, source/Portal.cpp:22 and :148. */
  openSeconds: 0.25,
  /** The shot ray's reach, scene units. glportal `portal-shot-raycast`, source/WorldHelper.cpp:21. */
  reach: 10000,
} as const;

/** A body leaves a portal this far past its own extent, so it does not re-enter. Game-owned. */
const EXIT_GAP = 0.12;
/** Seconds after a pass before the same body may pass again. Game-owned guard against a ping-pong. */
export const PASS_COOLDOWN = 0.2;

/** Slot 1 is primary fire, slot 2 secondary. glportal `portal-fire-channels`, source/input/InputManager.cpp:20 and :24. */
export type PortalSlot = 1 | 2;

/** One placed portal: a frame on a marked panel. `n` points out of the surface, `u` up the frame. */
export interface IPortalFrame {
  readonly slot: PortalSlot;
  readonly panel: string;
  readonly center: Vector3;
  readonly n: Vector3;
  readonly u: Vector3;
  readonly r: Vector3;
}

const UP = new Vector3(0, 1, 0);
const _d = new Vector3();
const _t = new Vector3();

/** The marked panel a ray hit lies on, or undefined: any other surface refuses a portal. */
export function panelAt(
  panels: readonly IMarkedPanel[],
  point: { readonly x: number; readonly y: number; readonly z: number },
  normal: { readonly x: number; readonly y: number; readonly z: number },
): IMarkedPanel | undefined {
  for (const panel of panels) {
    const [nx, ny, nz] = panel.normal;
    if (nx * normal.x + ny * normal.y + nz * normal.z < 0.9) continue;
    const dx = point.x - panel.x;
    const dy = point.y - panel.y;
    const dz = point.z - panel.z;
    if (Math.abs(dx * nx + dy * ny + dz * nz) > 0.05) continue;
    const horizontal = ny === 0 ? Math.abs(dx * nz - dz * nx) : Math.abs(dx);
    const vertical = ny === 0 ? Math.abs(dy) : Math.abs(dz);
    if (horizontal <= panel.width / 2 && vertical <= panel.height / 2) return panel;
  }
  return undefined;
}

/**
 * Fit a portal to a hit on a marked panel. The hit normal is the portal's forward
 * (glportal `portal-surface-placement`, source/Portal.cpp:69). A floor portal lies flat with its
 * long side along the shooter's heading (glportal `portal-floor-ceiling-tilt`, source/Portal.cpp:80).
 *
 * Game-owned on top of the card: the frame slides to stay inside its panel, a wall portal rests
 * on its panel's bottom edge so a player can walk into it, a floor heading snaps to the nearer
 * axis, and a portal that would overlap the other one is refused (undefined).
 */
export function fitPortal(
  slot: PortalSlot,
  panel: IMarkedPanel,
  hit: Vector3,
  shooter: Vector3,
  other: IPortalFrame | undefined,
): IPortalFrame | undefined {
  const n = new Vector3(...panel.normal);
  const center = new Vector3(panel.x, panel.y, panel.z);
  let u: Vector3;
  if (n.y === 0) {
    u = UP.clone();
    const along = _t.crossVectors(n, UP).normalize();
    const reach = panel.width / 2 - PORTAL.width / 2;
    const offset = Math.max(-reach, Math.min(reach, _d.subVectors(hit, center).dot(along)));
    center.addScaledVector(along, offset);
    center.y = panel.y - panel.height / 2 + PORTAL.height / 2;
  } else {
    const dx = hit.x - shooter.x;
    const dz = hit.z - shooter.z;
    u =
      Math.abs(dx) > Math.abs(dz)
        ? new Vector3(Math.sign(dx), 0, 0)
        : new Vector3(0, 0, Math.sign(dz) || -1);
    const reachX = panel.width / 2 - (u.x !== 0 ? PORTAL.height : PORTAL.width) / 2;
    const reachZ = panel.height / 2 - (u.z !== 0 ? PORTAL.height : PORTAL.width) / 2;
    center.x += Math.max(-reachX, Math.min(reachX, hit.x - panel.x));
    center.z += Math.max(-reachZ, Math.min(reachZ, hit.z - panel.z));
  }
  center.addScaledVector(n, PORTAL.clearance);
  if (
    other !== undefined &&
    other.panel === panel.id &&
    other.center.distanceTo(center) < PORTAL.height
  )
    return undefined;
  return { slot, panel: panel.id, center, n, u, r: new Vector3().crossVectors(u, n) };
}

/** How far a body reaches toward a surface with this normal: its half height on a floor, its radius on a wall. */
export function extentAlong(n: Vector3, halfHeight: number, radius: number): number {
  return Math.abs(n.y) > 0.5 ? halfHeight : radius;
}

/**
 * True when a body is inside a portal's trigger and moving into it (or resting on a floor portal).
 * The trigger keeps the portal's scale over 1.15 (glportal `portal-trigger-volume`).
 */
export function entering(
  frame: IPortalFrame,
  centre: Vector3,
  velocity: Vector3,
  halfHeight: number,
  radius: number,
): boolean {
  // Floor portals admit a resting body. Wall portals require motion into the surface.
  const inwardLimit = frame.n.y > 0.5 ? 1e-3 : -0.1;
  if (velocity.dot(frame.n) > inwardLimit) return false;
  _d.copy(centre)
    .addScaledVector(frame.n, -extentAlong(frame.n, halfHeight, radius))
    .sub(frame.center);
  const depth = _d.dot(frame.n);
  return (
    depth >= -0.1 &&
    depth <= PORTAL.triggerDepth &&
    Math.abs(_d.dot(frame.r)) <= PORTAL.width / 2 / PORTAL.triggerDivisor &&
    Math.abs(_d.dot(frame.u)) <= PORTAL.height / 2 / PORTAL.triggerDivisor
  );
}

/**
 * Carry a direction through the pair: into the entry frame, a half turn about its up axis, out of
 * the exit frame (glportal `portal-camera-transform`, 180 degrees, source/GameRenderer.cpp:445).
 * Applied to a velocity this keeps the speed: what fell in at 8 m/s flies out at 8 m/s.
 */
export function throughDirection(
  from: IPortalFrame,
  to: IPortalFrame,
  v: Vector3,
  out: Vector3,
): Vector3 {
  const a = v.dot(from.r);
  const b = v.dot(from.u);
  const c = v.dot(from.n);
  return out
    .set(0, 0, 0)
    .addScaledVector(to.r, -a)
    .addScaledVector(to.u, b)
    .addScaledVector(to.n, -c);
}

/**
 * Where a body comes out: the same offset across the frame, mirrored by the half turn, clear of
 * the exit surface. A wall exit puts the feet on the frame's bottom edge (game-owned).
 */
export function throughPosition(
  from: IPortalFrame,
  to: IPortalFrame,
  centre: Vector3,
  halfHeight: number,
  radius: number,
  out: Vector3,
): Vector3 {
  _d.subVectors(centre, from.center);
  const across = Math.max(-0.15, Math.min(0.15, _d.dot(from.r)));
  const reach = Math.max(0, PORTAL.height / 2 - halfHeight);
  const along = Math.max(-reach, Math.min(reach, _d.dot(from.u)));
  out
    .copy(to.center)
    .addScaledVector(to.r, -across)
    .addScaledVector(to.u, along)
    .addScaledVector(to.n, extentAlong(to.n, halfHeight, radius) + EXIT_GAP);
  if (Math.abs(to.n.y) < 0.5)
    out.y = Math.max(out.y, to.center.y - PORTAL.height / 2 + halfHeight + 0.02);
  return out;
}

/** The opening sweep's scale, 0 to 1: ease-in-out over 250 ms, 0.5 at the midpoint (glportal `portal-open-animation`). */
export function openScale(age: number): number {
  const t = Math.max(0, Math.min(1, age / PORTAL.openSeconds));
  return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
}
