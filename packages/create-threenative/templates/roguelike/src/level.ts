// The floor generator and the grid rules. A floor is a table of cells; everything the scene draws
// or a monster walks comes from it. Pure and seeded: the same (run seed, floor number) is the same
// floor, so a playtest can name it. Metres in the scene; tiles here. y is up, the camera looks
// north (toward -z) from the south, so a tile row is a z row.
//
// Reference: azure-dreams (thingstuffs/azure-dreams-decomp). The reference lays a floor on 64 by 64
// tiles; this kit uses 28 by 28 (4 slots of 7) for a smaller dungeon. Every
// count below that scales with the span says so.

import { createRandom } from "@threenative/core";

/** Metres per tile. The reference's tile is 64 units (1 << 6, src/dungeon/level/tile.c:706). */
export const TILE = 2;
/** Room slots per axis. generate.c:1437 */
export const SLOTS = 4;
/** Tiles per slot. The reference's slots are 16 tiles; scaled to the smaller floor. */
export const SLOT_TILES = 7;
export const SPAN = SLOTS * SLOT_TILES;
/** A room is 3 to 5 tiles on a side and keeps a one-tile margin, so two rooms never touch. */
const ROOM_MIN = 3;
const ROOM_MAX = SLOT_TILES - 2;
/** A slot is usable unless both low bits of its roll are zero: 3 in 4. generate.c:1463 */
const SLOT_USABLE_ROLL = 4;
/** A roll below 2 of 512 forces one large hall. generate.c:1456 */
const HALL_ROLL = 512;
/** Another exit only when a 1-in-64 roll hits, up to 4 per floor. generate.c:333, 337 */
const EXTRA_EXIT_ROLL = 64;
export const MAX_EXITS = 4;
/** Floor items: one-room base 8 plus 0 to 7; otherwise half the rooms plus 0 to 3. spawn.c:77-84 */
const HALL_ITEMS = 8;
const HALL_ITEM_ROLL = 8;
const ROOM_ITEM_ROLL = 4;
/** Monsters stay at least this far (Manhattan) from the player at spawn: 33 of 64 tiles scaled to 28. */
export const MIN_SPAWN_DISTANCE = Math.round((33 * SPAN) / 64);
/** A new monster spawns every 32 to 63 player turns. tick_monster_spawn_timer.c:22 */
export const SPAWN_TIMER_BASE = 32;
export const SPAWN_TIMER_ROLL = 32;
/** At most 32 live monsters, 16 tile tries per spawn. spawn_floor_monster_from_table.c:53, 62 */
export const MONSTER_CAP = 32;
export const SPAWN_TRIES = 16;

export type ItemKind = "herb" | "blade" | "charm";

/** Item rarity weights: common 128, rare 32, very rare 1. spawn.c:353-359 */
export const ITEM_WEIGHTS: Readonly<Record<ItemKind, number>> = { herb: 128, blade: 32, charm: 1 };

export interface ITile {
  readonly x: number;
  readonly y: number;
}

export interface IRoom {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface IFloor {
  readonly number: number;
  /** One byte per cell, row-major: 1 is floor, 0 is wall. */
  readonly cells: Uint8Array;
  readonly rooms: readonly IRoom[];
  /** True when the floor is one large hall. */
  readonly hall: boolean;
  readonly spawn: ITile;
  readonly exits: readonly ITile[];
  readonly items: readonly { readonly tile: ITile; readonly kind: ItemKind }[];
  readonly monsters: readonly ITile[];
  /** A number that names this layout, so two floors can be told apart. */
  readonly hash: number;
}

export interface IRng {
  /** An integer in [0, n). */
  readonly int: (n: number) => number;
}

export function createRng(seed: number): IRng {
  const random = createRandom(seed);
  return { int: (count) => Math.floor(random() * count) };
}

export const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < SPAN && y < SPAN;
export const index = (x: number, y: number): number => y * SPAN + x;
export const walkable = (floor: IFloor, x: number, y: number): boolean =>
  inside(x, y) && floor.cells[index(x, y)] === 1;
export const manhattan = (a: ITile, b: ITile): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
export const sameTile = (a: ITile, b: ITile): boolean => a.x === b.x && a.y === b.y;

/** World position of a tile's centre. The floor's middle sits at the origin. */
export const tileToWorld = (tile: ITile): { x: number; z: number } => ({
  x: (tile.x - (SPAN - 1) / 2) * TILE,
  z: (tile.y - (SPAN - 1) / 2) * TILE,
});

const DIRECTIONS: readonly ITile[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

/** Path length from `from` to every reachable tile (4 directions), or -1. `blocked` tiles stop the walk. */
export function distances(
  floor: IFloor,
  from: ITile,
  blocked: (x: number, y: number) => boolean = () => false,
): Int16Array {
  const dist = new Int16Array(SPAN * SPAN).fill(-1);
  const queue: number[] = [index(from.x, from.y)];
  dist[queue[0] as number] = 0;
  for (let head = 0; head < queue.length; head += 1) {
    const at = queue[head] as number;
    const x = at % SPAN;
    const y = Math.floor(at / SPAN);
    for (const d of DIRECTIONS) {
      const nx = x + d.x;
      const ny = y + d.y;
      if (!walkable(floor, nx, ny) || dist[index(nx, ny)] !== -1 || blocked(nx, ny)) continue;
      dist[index(nx, ny)] = (dist[at] as number) + 1;
      queue.push(index(nx, ny));
    }
  }
  return dist;
}

/** The neighbour of `from` one step closer to `to`, or undefined when there is none. */
export function stepToward(
  floor: IFloor,
  from: ITile,
  to: ITile,
  blocked: (x: number, y: number) => boolean,
): ITile | undefined {
  // Walk from the target so one search serves the whole path: the lowest neighbour is the way.
  const dist = distances(floor, to);
  let best: ITile | undefined;
  let bestDistance = dist[index(from.x, from.y)] as number;
  for (const d of DIRECTIONS) {
    const x = from.x + d.x;
    const y = from.y + d.y;
    if (!walkable(floor, x, y) || blocked(x, y)) continue;
    const here = dist[index(x, y)] as number;
    if (here !== -1 && here < bestDistance) {
      best = { x, y };
      bestDistance = here;
    }
  }
  return best;
}

const centre = (room: IRoom): ITile => ({
  x: room.x + Math.floor((room.width - 1) / 2),
  y: room.y + Math.floor((room.height - 1) / 2),
});

/** Generate floor `number` of the run named by `runSeed`. */
export function generateFloor(number: number, runSeed: number): IFloor {
  const rng = createRng(Math.imul(runSeed + 1, 0x9e3779b1) ^ Math.imul(number, 0x85ebca6b));
  const cells = new Uint8Array(SPAN * SPAN);
  const carve = (x: number, y: number): void => {
    if (inside(x, y)) cells[index(x, y)] = 1;
  };

  // Room slots: each usable slot holds one room at a random size and offset. generate.c:1395-1482
  let rooms: IRoom[] = [];
  for (let sy = 0; sy < SLOTS; sy += 1) {
    for (let sx = 0; sx < SLOTS; sx += 1) {
      if (rng.int(SLOT_USABLE_ROLL) === 0) continue;
      const width = ROOM_MIN + rng.int(ROOM_MAX - ROOM_MIN + 1);
      const height = ROOM_MIN + rng.int(ROOM_MAX - ROOM_MIN + 1);
      rooms.push({
        height,
        width,
        x: sx * SLOT_TILES + 1 + rng.int(SLOT_TILES - width - 1),
        y: sy * SLOT_TILES + 1 + rng.int(SLOT_TILES - height - 1),
      });
    }
  }
  // Too few rooms, or the one-in-256 roll, makes one large hall. generate.c:1456
  const hall = rooms.length < 2 || rng.int(HALL_ROLL) < 2;
  if (hall) rooms = [{ height: SPAN - 4, width: SPAN - 4, x: 2, y: 2 }];
  for (const room of rooms)
    for (let y = room.y; y < room.y + room.height; y += 1)
      for (let x = room.x; x < room.x + room.width; x += 1) carve(x, y);

  // Corridors: walk slot to slot, carve a cardinal link with a random bend. generate.c:1864
  for (let i = 1; i < rooms.length; i += 1) {
    const a = centre(rooms[i - 1] as IRoom);
    const b = centre(rooms[i] as IRoom);
    const horizontalFirst = rng.int(2) === 0;
    const bend = horizontalFirst ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
    for (const [from, to] of [
      [a, bend],
      [bend, b],
    ] as const) {
      for (let x = Math.min(from.x, to.x); x <= Math.max(from.x, to.x); x += 1) carve(x, from.y);
      for (let y = Math.min(from.y, to.y); y <= Math.max(from.y, to.y); y += 1) carve(to.x, y);
    }
  }

  const spawn = centre(rooms[0] as IRoom);
  const floor0: IFloor = {
    cells,
    exits: [],
    hall,
    items: [],
    monsters: [],
    number,
    hash: 0,
    rooms,
    spawn,
  };
  const reach = distances(floor0, spawn);
  const taken = new Set<number>([index(spawn.x, spawn.y)]);
  const pick = (ok: (tile: ITile) => boolean): ITile | undefined => {
    for (let tries = 0; tries < 64; tries += 1) {
      const room = rooms[rng.int(rooms.length)] as IRoom;
      const tile = { x: room.x + rng.int(room.width), y: room.y + rng.int(room.height) };
      if (!taken.has(index(tile.x, tile.y)) && ok(tile)) {
        taken.add(index(tile.x, tile.y));
        return tile;
      }
    }
    return undefined;
  };

  // The exit: the centre of the room farthest from the spawn, then rarely up to three more.
  let far = rooms[rooms.length - 1] as IRoom;
  for (const room of rooms) {
    const c = centre(room);
    const f = centre(far);
    if ((reach[index(c.x, c.y)] as number) > (reach[index(f.x, f.y)] as number)) far = room;
  }
  const primaryExit = hall ? { x: SPAN - 3, y: SPAN - 3 } : centre(far);
  const exits: ITile[] = [primaryExit];
  taken.add(index(primaryExit.x, primaryExit.y));
  while (exits.length < MAX_EXITS && rng.int(EXTRA_EXIT_ROLL) === 0) {
    const tile = pick((t) => manhattan(t, spawn) > 3);
    if (tile === undefined) break;
    exits.push(tile);
  }

  // Items by rarity weight. spawn.c:331-359
  const itemCount = hall
    ? HALL_ITEMS + rng.int(HALL_ITEM_ROLL)
    : Math.floor(rooms.length / 2) + rng.int(ROOM_ITEM_ROLL);
  const weightTotal = Object.values(ITEM_WEIGHTS).reduce((sum, w) => sum + w, 0);
  const items: { tile: ITile; kind: ItemKind }[] = [];
  for (let i = 0; i < itemCount; i += 1) {
    const tile = pick(() => true);
    if (tile === undefined) break;
    let roll = rng.int(weightTotal);
    let kind: ItemKind = "herb";
    for (const [name, weight] of Object.entries(ITEM_WEIGHTS) as [ItemKind, number][]) {
      if (roll < weight) {
        kind = name;
        break;
      }
      roll -= weight;
    }
    items.push({ kind, tile });
  }

  // Monsters start far from the spawn. The count is this kit's: the reference spawns from a table.
  const monsters: ITile[] = [];
  const monsterCount = Math.min(
    MONSTER_CAP,
    2 + Math.floor(number / 2) + Math.floor(rooms.length / 4),
  );
  for (let i = 0; i < monsterCount; i += 1) {
    const tile = pick((t) => manhattan(t, spawn) >= MIN_SPAWN_DISTANCE);
    if (tile !== undefined) monsters.push(tile);
  }

  let hash = 2166136261;
  for (const cell of cells) hash = Math.imul(hash ^ cell, 16777619);
  return { ...floor0, exits, hash: (hash >>> 0) % 100000, items, monsters };
}
