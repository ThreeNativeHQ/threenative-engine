// Blocks, items, tools and recipes as tables. A new block or tool is a new row.
//
// Every number cites its reference card in the reverse-engineering MCP (luanti, minetest-game).
// A number with no card is marked `kit tuning`: it is this kit's choice, listed in the evidence as
// a shortfall, and a game changes it freely.

/** A node's material, as the reference game names it: a group and a rating in that group. */
export type Group = "crumbly" | "cracky" | "choppy" | "snappy" | "oddly";

export type BlockKind = "soil" | "rock" | "ore" | "trunk" | "plank" | "pool";
export type ItemName = BlockKind | "stick" | "wood-pick" | "rock-pick" | "rock-axe";

export interface IBlockDef {
  /** Group ratings; a tool digs the block only through a group it has a time for. */
  readonly groups: Readonly<Partial<Record<Group, number>>>;
  /** What the block drops and what the player can place back. Pool drops nothing. */
  readonly drop: ItemName | "";
  /** A body in it loses breath. Pool only. */
  readonly drowning?: number;
  /** True when a body passes through. */
  readonly fluid?: boolean;
}

/**
 * Block table. Ratings: stone is cracky 3, iron ore cracky 2 (minetest-game `pickaxe-tiers`,
 * mods/default/nodes.lua:262,1215), a tree is choppy 2 with hand-breakable 1 so the hand takes 3.5 s (`hand-dig-times`,
 * tools.lua:16), planks are choppy 2 with hand-breakable 2, dirt is crumbly 3 (tools.lua:14).
 */
export const BLOCKS: Readonly<Record<BlockKind, IBlockDef>> = {
  soil: { drop: "soil", groups: { crumbly: 3 } },
  rock: { drop: "rock", groups: { cracky: 3 } },
  ore: { drop: "ore", groups: { cracky: 2 } },
  trunk: { drop: "trunk", groups: { choppy: 2, oddly: 1 } },
  plank: { drop: "plank", groups: { choppy: 2, oddly: 2 } },
  // Water: nothing to dig, a body in it loses breath. Drowning value 1 is kit tuning (card gives none).
  pool: { drop: "", drowning: 1, fluid: true, groups: {} },
};

/** What a tool can do in one group: seconds per node rating, the highest node level, and uses. */
export interface IGroupCap {
  readonly times: Readonly<Record<number, number>>;
  readonly maxLevel: number;
  readonly uses: number;
}
export interface IToolDef {
  readonly caps: Readonly<Partial<Record<Group, IGroupCap>>>;
}

/** Default capability: maximum level 1 and 20 uses (luanti `dig-time-from-groups`, tool.h:31-32). */
const cap = (times: Record<number, number>, uses = 20, maxLevel = 1): IGroupCap => ({
  maxLevel,
  times,
  uses,
});

/**
 * The bare hand: crumbly 2/3 in 3/0.7 s, snappy 3 in 0.4 s, hand-breakable 1/2/3 in 3.5/2/0.7 s,
 * no wear (`hand-dig-times`, minetest-game tools.lua:14-16). It has no cracky entry, so stone and
 * ore cannot be dug by hand: that is the gate that forces the first tool.
 */
export const HAND: IToolDef = {
  caps: {
    crumbly: cap({ 2: 3, 3: 0.7 }, 0),
    oddly: cap({ 1: 3.5, 2: 2, 3: 0.7 }, 0),
    snappy: cap({ 3: 0.4 }, 0),
  },
};

/** Hand punch: 1 hit point per full punch, every 0.9 s (`hand-dig-times`, tools.lua:11,18). */
export const PUNCH_DAMAGE = 1;
export const PUNCH_INTERVAL = 0.9;

export const TOOLS: Readonly<Partial<Record<ItemName, IToolDef>>> = {
  // Wooden pickaxe: cracky 3 in 1.6 s, 10 uses, level 1 (`pickaxe-tiers`, tools.lua:33).
  "wood-pick": { caps: { cracky: cap({ 3: 1.6 }, 10) } },
  // Stone pickaxe: cracky 2 in 2 s, cracky 3 in 1 s, 20 uses (`pickaxe-tiers`, tools.lua:48).
  "rock-pick": { caps: { cracky: cap({ 2: 2, 3: 1 }, 20) } },
  // Stone axe: choppy 1/2/3 in 3/2/1.3 s (`tool-roles-by-group`, tools.lua:242). Its uses are the
  // default capability's 20 (the card gives none for the axe: kit tuning).
  "rock-axe": { caps: { choppy: cap({ 1: 3, 2: 2, 3: 1.3 }) } },
};

/** Stack maximum: 99 (luanti `player-inventory`, itemdef.cpp:178). Tools do not stack. */
export const STACK_MAX = 99;

export const isBlockItem = (name: string): name is BlockKind => name in BLOCKS && name !== "pool";

export interface IRecipe {
  /** Rows of item names, "" for an empty cell. A recipe matches anywhere in the grid. */
  readonly shape: readonly (readonly string[])[];
  readonly output: ItemName;
  readonly count: number;
}

const P = "plank";
const S = "stick";
const R = "rock";
const E = "";

/**
 * Recipes: one log makes 4 planks, one plank makes 4 sticks (`early-recipes`, crafting.lua:4,
 * craftitems.lua:463). A pickaxe is three material cells across the top and two sticks under the
 * middle; an axe is two material cells over the upper stick, with one more beside it
 * (tools.lua:408-421). The reference writes materials as groups; this kit has one wood and one
 * stone, so exact names stand in for the group wildcards.
 */
export const RECIPES: readonly IRecipe[] = [
  { count: 4, output: "plank", shape: [["trunk"]] },
  { count: 4, output: "stick", shape: [[P]] },
  {
    count: 1,
    output: "wood-pick",
    shape: [
      [P, P, P],
      [E, S, E],
      [E, S, E],
    ],
  },
  {
    count: 1,
    output: "rock-pick",
    shape: [
      [R, R, R],
      [E, S, E],
      [E, S, E],
    ],
  },
  {
    count: 1,
    output: "rock-axe",
    shape: [
      [R, R],
      [R, S],
      [E, S],
    ],
  },
];
