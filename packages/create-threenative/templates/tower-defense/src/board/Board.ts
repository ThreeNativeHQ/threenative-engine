import { PathFollow3D } from "@threenative/core";
import {
  CircleGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  PlaneGeometry,
  Vector3,
} from "three";
import { goal, pads, road, terrain } from "../render/shapes.js";
import { GOAL, PADS, roundedRoute } from "./Route.js";

interface IHost {
  add(object: Object3D): unknown;
}

/** How far from a pad's centre a tap still counts as that pad. */
export const PAD_TAP_RADIUS = 1.35;

/**
 * The board: slab, route, goal and the sixteen pads, plus the invisible discs the
 * pointer hits. Nothing here decides how anything looks — that is `render/shapes.ts` — this only
 * decides where things stand and which pads are taken.
 */
export class Board {
  /** The road, as the points `PathFollow3D` walks. */
  readonly points: readonly Vector3[];
  /** Invisible tap targets, one disc per pad, named `pad-<index>`. */
  readonly hits = new Group();
  /** Ground hit target, including off-board taps that clear selection or reject a strike. */
  readonly ground: Mesh;
  readonly #occupied = new Set<number>();

  constructor(host: IHost) {
    this.points = roundedRoute();
    const path = new PathFollow3D({ points: this.points });
    const line = path.curve.getSpacedPoints(280);
    host.add(terrain());
    host.add(road(line));
    const hitMaterial = new MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
      opacity: 0,
      transparent: true,
    });
    this.ground = new Mesh(new PlaneGeometry(600, 600).rotateX(-Math.PI / 2), hitMaterial);
    host.add(this.ground);
    const hitGeometry = new CircleGeometry(PAD_TAP_RADIUS, 24).rotateX(-Math.PI / 2);
    this.hits.name = "pad-hits";
    for (const [index, [x, z]] of PADS.entries()) {
      const hit = new Mesh(hitGeometry, hitMaterial);
      hit.position.set(x, 0.3, z);
      hit.name = `pad-${index}`;
      this.hits.add(hit);
    }
    host.add(pads(PADS));
    const target = goal();
    target.position.copy(GOAL);
    host.add(target);
    host.add(this.hits);
  }

  occupied(index: number): boolean {
    return this.#occupied.has(index);
  }

  occupy(index: number): void {
    this.#occupied.add(index);
  }

  free(index: number): void {
    this.#occupied.delete(index);
  }

  position(index: number, target = new Vector3()): Vector3 {
    const pad = PADS[index];
    if (pad === undefined) throw new Error(`There is no pad ${index}.`);
    return target.set(pad[0], 0, pad[1]);
  }

  /** The pad a tap or hover landed on, from any object inside `hits`. */
  padOf(object: Object3D): number | undefined {
    const match = /^pad-(\d+)$/u.exec(object.name);
    return match?.[1] === undefined ? undefined : Number(match[1]);
  }
}
