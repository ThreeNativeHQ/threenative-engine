// Dig and place against the voxel grid. Reference: luanti `dig-progress-and-reach`
// (src/client/game.cpp:3261-3351), `dig-time-from-groups` and `tool-wear`.
// Placement uses the pointed face's adjacent cell and spends the stack after it writes:
// luanti `node-placement`, builtin/game/item.lua:144-238.
import { BLOCKS, HAND, type IToolDef, type ItemName, TOOLS, isBlockItem } from "../world/items.js";
import type { IBody, ICell, IRayHit, VoxelWorld } from "../world/voxels.js";
import {
  CRACK_FRAMES,
  REACH,
  REPEAT_PLACE,
  cooldownFor,
  crackFrame,
  digParams,
} from "./digging.js";
import type { Pack } from "./inventory.js";

export type Refusal = "" | "no tool" | "pack full" | "nothing to place" | "no room";

export interface IInteractionEvents {
  readonly dug: (kind: string) => void;
  readonly placed: (kind: string) => void;
  readonly broke: (tool: ItemName) => void;
}

/** True when the unit cell overlaps the body's box. */
function touches(cell: ICell, body: IBody, half: number): boolean {
  const x = cell.i - half;
  const z = cell.k - half;
  const w = body.width / 2;
  return (
    x < body.x + w &&
    x + 1 > body.x - w &&
    z < body.z + w &&
    z + 1 > body.z - w &&
    cell.j < body.y + body.height &&
    cell.j + 1 > body.y
  );
}

export class Interaction {
  target: IRayHit | undefined;
  /** Seconds the current dig has run, and the seconds it needs; Infinity when the tool cannot dig it. */
  elapsed = 0;
  digTime = Number.POSITIVE_INFINITY;
  digs = 0;
  placed = 0;
  refusal: Refusal = "";
  #cooldown = 0;
  #placeTimer = 0;
  #cell = "";

  constructor(
    readonly world: VoxelWorld,
    readonly pack: Pack,
    readonly half: number,
  ) {}

  /** The tool in a pack slot, or the bare hand. */
  tool(slot: number): { name: ItemName | ""; def: IToolDef } {
    const stack = this.pack.slots[slot];
    const def = stack === undefined ? undefined : TOOLS[stack.name];
    return def === undefined || stack === undefined
      ? { def: HAND, name: "" }
      : { def, name: stack.name };
  }

  /** The crack stage 0 to 1 the overlay draws. */
  get crack(): number {
    return Number.isFinite(this.digTime) && this.elapsed > 0
      ? crackFrame(this.elapsed, this.digTime) / CRACK_FRAMES
      : 0;
  }

  update(
    dt: number,
    aim: { ox: number; oy: number; oz: number; dx: number; dy: number; dz: number },
    held: { dig: boolean; place: boolean; slot: number },
    body: IBody,
    events: IInteractionEvents,
  ): void {
    this.target = this.world.raycast(aim.ox, aim.oy, aim.oz, aim.dx, aim.dy, aim.dz, REACH);
    const { def, name } = this.tool(held.slot);
    const cellKey =
      this.target === undefined
        ? ""
        : `${this.target.i},${this.target.j},${this.target.k}:${this.target.kind}:${name}`;
    if (cellKey !== this.#cell) {
      this.#cell = cellKey;
      this.elapsed = 0;
    }
    this.digTime =
      this.target === undefined ? Number.POSITIVE_INFINITY : digParams(this.target.kind, def).time;
    this.#cooldown = Math.max(0, this.#cooldown - dt);
    this.#placeTimer = Math.max(0, this.#placeTimer - dt);

    if (held.dig && this.target !== undefined) {
      if (!Number.isFinite(this.digTime)) {
        // The tool has no time for this block: the bare hand on rock, a wooden pick on ore.
        this.refusal = "no tool";
        this.elapsed = 0;
      } else if (this.#cooldown === 0) {
        this.refusal = "";
        this.elapsed += dt;
        if (this.elapsed >= this.digTime) this.#finish(this.target, def, name, held.slot, events);
      }
    } else this.elapsed = 0;

    if (!held.place) this.#placeTimer = 0;
    if (held.place && this.#placeTimer === 0) {
      this.#placeTimer = REPEAT_PLACE;
      this.#place(held.slot, body, events);
    }
    if (!held.dig && !held.place) this.refusal = "";
  }

  #finish(
    hit: IRayHit,
    def: IToolDef,
    name: ItemName | "",
    slot: number,
    events: IInteractionEvents,
  ): void {
    const params = digParams(hit.kind, def, this.pack.slots[slot]?.wear);
    const drop = BLOCKS[hit.kind].drop;
    this.elapsed = 0;
    // A drop that does not fit leaves the block where it is: nothing is lost into a full pack.
    if (drop !== "" && this.pack.room(drop, 1) < 1) {
      this.refusal = "pack full";
      return;
    }
    if (drop !== "") this.pack.add(drop, 1);
    this.world.set(hit.i, hit.j, hit.k, undefined);
    this.digs += 1;
    this.#cooldown = cooldownFor(params.time);
    events.dug(hit.kind);
    if (name !== "" && params.wear > 0 && this.pack.wear(slot, params.wear)) events.broke(name);
  }

  #place(slot: number, body: IBody, events: IInteractionEvents): void {
    const stack = this.pack.slots[slot];
    const before = this.target?.before;
    if (stack === undefined || !isBlockItem(stack.name)) {
      this.refusal = "nothing to place";
      return;
    }
    if (before === undefined || this.world.get(before.i, before.j, before.k) !== undefined) return;
    if (touches(before, body, this.half)) {
      this.refusal = "no room";
      return;
    }
    if (!this.world.set(before.i, before.j, before.k, stack.name)) {
      this.refusal = "no room";
      return;
    }
    this.refusal = "";
    this.pack.take(slot);
    this.placed += 1;
    events.placed(stack.name);
  }
}
