import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, vi } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";
import { createCssUiRoot } from "../../core/src/react-css.js";
// @ts-expect-error The spike generator has no declarations.
import { stageHud } from "../spikes/scriptc/hud.mjs";

const state: Record<string, unknown> = {};
vi.mock("@threenative/ui", () => ({
  useUiState: (select?: (value: typeof state) => unknown) => (select ? select(state) : state),
}));
vi.mock("react/jsx-runtime", () =>
  createRequire(resolve("packages/core/package.json"))("react/jsx-runtime"),
);
vi.mock("react/jsx-dev-runtime", () =>
  createRequire(resolve("packages/core/package.json"))("react/jsx-dev-runtime"),
);

interface INode {
  tag?: string;
  text?: string;
  attributes: Record<string, string>;
  children: number[];
}
interface IOp {
  op: string;
  id: number;
  name: string;
  value: string | null;
  parent: number;
  child: number;
  before: number;
  tag: string;
  text: string;
}
// Compare the resulting trees. React and the staged HUD allocate different IDs.
function tree() {
  const nodes = new Map<number, INode>([[0, { tag: "body", attributes: {}, children: [] }]]);
  function get(id: number) {
    const node = nodes.get(id);
    if (!node) throw new Error(`unknown CSS node ${id}`);
    return node;
  }
  function post(frame: string) {
    const { ops, type } = JSON.parse(frame) as { type: string; ops: IOp[] };
    expect(type).toBe("tn:css");
    for (const op of ops) {
      if (op.op === "create" || op.op === "text")
        nodes.set(op.id, { tag: op.tag, text: op.text, attributes: {}, children: [] });
      else if (op.op === "attr") {
        if (op.value === null) delete get(op.id).attributes[op.name];
        else get(op.id).attributes[op.name] = op.value;
      } else if (op.op === "setText") get(op.id).text = op.text;
      else if (op.op === "append") get(op.parent).children.push(op.child);
      else if (op.op === "insertBefore") {
        const children = get(op.parent).children;
        const at = children.indexOf(op.before);
        expect(at).toBeGreaterThanOrEqual(0);
        children.splice(at, 0, op.child);
      } else if (op.op === "remove")
        for (const node of nodes.values())
          node.children = node.children.filter((id) => id !== op.id);
      else throw new Error(`unexpected ${op.op}`);
    }
    return ops.length;
  }
  function snapshot(id = 0): unknown {
    const node = get(id);
    return { ...node, children: node.children.map(snapshot) };
  }
  return { post, snapshot };
}

const cases = [
  {
    kit: "survival-crafting",
    changes: [
      { health: 20, phase: "playing", pack: "wood:2,,hoe:1:32768", clock: 3500 },
      {
        health: 5,
        night: 1,
        breath: 4,
        prompt: "Climb",
        message: "New day",
        craftOpen: 1,
        grid: "stone,ore,,,,,,,",
        craftResult: "gem:2",
        gridCursor: 2,
        slot: 2,
        digProgress: 0.4,
      },
      {
        health: 18,
        breath: 10,
        pack: "rope:1",
        craftOpen: 0,
        slot: 9,
        prompt: "",
        message: "",
        digProgress: 0,
      },
      { phase: "won", runTime: 135.6, slot: 0 },
    ],
  },
  {
    kit: "kart",
    changes: [
      {
        loaded: true,
        countdown: 3,
        lap: 1,
        laps: 3,
        place: 1,
        time: 2.6,
        lapTimes: [],
        item: "burr",
        speed: 33,
        driftStage: 0,
        mapPath: "",
        mapDots: [],
        results: [],
        toast: "",
      },
      {
        countdown: 0,
        item: "nitro",
        speed: 60,
        place: 2,
        lapTimes: [31.2],
        driftStage: 1,
        mapPath: "M0 0 L2 3 Z",
        mapDots: [{ x: 23, y: 35, colour: "#f20", player: true }],
      },
      {
        countdown: -1,
        item: "",
        speed: 0,
        results: [{ name: "driver", place: 2, time: 56, player: true }],
      },
      {
        results: [
          { name: "winner", place: 1, time: 45, player: false },
          { name: "driver", place: 2, time: 56, player: true },
        ],
      },
    ],
  },
  {
    kit: "adventure",
    changes: [
      { hearts: 1.5, capacity: 3, keys: 0, sword: false, prompt: "", toast: "" },
      { hearts: 2, capacity: 4, keys: 1, sword: true },
      { hearts: 0.5, capacity: 2, sword: false },
    ],
  },
  {
    kit: "collectathon",
    changes: [
      {
        loaded: true,
        wedges: 8,
        coins: 0,
        gems: 1,
        gemTotal: 8,
        seeds: 1,
        seedTotal: 5,
        won: false,
        toast: "",
      },
      { wedges: 3, hudFaded: true, toast: "seed" },
      { wedges: 1, won: true, seeds: 5, toast: "" },
    ],
  },
  {
    kit: "metroidvania",
    changes: [
      { health: 73, maxHealth: 100, phase: "playing" },
      { health: 145, maxHealth: 200 },
      { health: 35, maxHealth: 100 },
      { health: 205, maxHealth: 300 },
    ],
  },
  {
    kit: "flight",
    changes: [
      { phase: "flying", vehicle: "glider", ringMarks: ["missed", "pending"] },
      { ringMarks: ["passed"], vehicle: "rocket" },
      { vehicle: "glider", ringMarks: ["passed", "missed", "passed"] },
    ],
  },
  {
    kit: "squad-commander",
    changes: [
      {
        hour: 7.5,
        phase: "playing",
        cargo: [
          { id: "cup", min: 3, carriers: 1, delivered: 0 },
          { id: "pot", min: 1, carriers: 1, delivered: 0 },
        ],
      },
      { hour: 11, cargo: [{ id: "pot", min: 1, carriers: 2, delivered: 0 }] },
      { cargo: [{ id: "pot", min: 1, carriers: 2, delivered: 1 }] },
    ],
  },
  {
    kit: "turn-based-tactics",
    changes: [
      {
        turn: "squad",
        phase: "playing",
        squad: [
          { id: "a", name: "Pilot", selected: 1, stance: "stand", overwatch: 1, tu: 13, hp: 90 },
        ],
      },
      { turn: "enemy", squad: [] },
      {
        turn: "squad",
        squad: [{ id: "b", name: "Scout", stance: "stand", overwatch: 0, tu: 0, hp: 2 }],
      },
    ],
  },
  {
    kit: "car-combat",
    changes: [
      { timeLeft: 30, phase: "playing", gear: -1, engine: 5 },
      { gear: 0, engine: 50, crushFront: 75, slipping: true },
      { gear: 3, engine: 90, timeLeft: 6, bonusFlash: 1 },
    ],
  },
  {
    kit: "tomb-explorer",
    changes: [
      { health: 900, phase: "playing", air: 1800, mode: "swim" },
      { air: 34, prompt: "hold" },
      { phase: "lost", cause: "blade", prompt: "", air: 1800 },
    ],
  },
  {
    kit: "rail-shooter",
    changes: [
      { phase: "playing", shield: 200, shieldMax: 255 },
      { phase: "won", shield: 75, shots: 3, hits: 1 },
      { phase: "lost" },
      { phase: "playing", score: 100 },
    ],
  },
  {
    kit: "survival-horror",
    changes: [
      {
        condition: "fine",
        room: "Hall",
        menu: "none",
        phase: "playing",
        aiming: 0,
        grabbed: 0,
        message: "",
        prompt: "",
      },
      { condition: "danger", aiming: 1, magazine: 3, reserve: 4 },
      { menu: "items" },
      { menu: "none", condition: "caution" },
    ],
  },
  {
    kit: "starter",
    changes: [
      { score: 10, progress: 1, status: "playing", lives: 2 },
      { score: 20, progress: 100, status: "won" },
      { status: "lost", lives: 0 },
      { status: "playing" },
    ],
  },
  {
    kit: "puzzle",
    changes: [
      { status: "playing", replayPhase: "first", pushedCrates: 1 },
      { replayPhase: "second" },
      { replayPhase: "done", replayMatch: true, status: "won", sealedBy: "warden" },
      { replayPhase: "idle", status: "playing" },
    ],
  },
  {
    kit: "platformer",
    changes: [
      {
        hearts: 3,
        coins: 5,
        gems: 1,
        gemTotal: 4,
        stars: 0,
        time: 37,
        finished: false,
        toast: "",
        checkpoint: 0,
      },
      { hearts: 1, time: 95, toast: "save", checkpoint: 1 },
      { finished: true, toast: "" },
    ],
  },
  {
    kit: "open-world",
    changes: [
      {
        money: 180,
        stars: 2,
        speedKmh: 34,
        health: 54,
        job: "pickup",
        weapon: "pistol",
        mode: "walking",
      },
      { mode: "driving", job: "deliver", stars: 5, starsFlashing: true },
      { mode: "walking", aiming: true, reticleX: 2, reticleY: 45, job: "pickup" },
      { mode: "driving", prompt: "go", health: 0, banner: "wasted", phase: "wasted" },
    ],
  },
  {
    kit: "portal-puzzle",
    changes: [
      {
        phase: "playing",
        portal1: 1,
        portal2: 0,
        carrying: 0,
        buttonPressed: 0,
        doorOpen: 0.1,
        resets: 0,
        prompt: "",
        message: "",
        time: 0,
      },
      {
        portal1: 0,
        portal2: 1,
        carrying: 1,
        buttonPressed: 1,
        prompt: "pick up",
        message: "cube",
        doorOpen: 1,
      },
      { phase: "won", resets: 3, time: 15.25, prompt: "" },
      { phase: "playing", portal1: 1, prompt: "again" },
    ],
  },
  {
    kit: "arena-fighter",
    changes: [
      {
        phase: "playing",
        p1: { life: 96, combo: 0, wins: 1 },
        cpu: { life: 12, combo: 2, wins: 0 },
        clock: 12,
        round: 2,
        message: "",
      },
      { p1: { life: 81, combo: 3, wins: 1 }, cpu: { life: 19, combo: 0, wins: 0 }, message: "go" },
      { phase: "won", p1: { life: 81, combo: 0, wins: 2 } },
    ],
  },
  {
    kit: "platform-fighter",
    changes: [
      {
        phase: "playing",
        p1: { stocks: 3, shield: 15, mode: "run", percent: 40, kos: 0 },
        cpu: { stocks: 2, shield: 55, mode: "stun", percent: 120, kos: 1 },
        message: "",
        time: 5,
      },
      { phase: "won", p1: { stocks: 1, shield: 0, mode: "stun", percent: 180, kos: 4 }, time: 9 },
    ],
  },
  {
    kit: "roguelike",
    changes: [
      {
        hp: 10,
        maxHp: 10,
        floor: 4,
        bestFloor: 7,
        turn: 3,
        attack: 2,
        herbs: 1,
        blades: 2,
        charms: 0,
        runs: 4,
        kills: 0,
        message: "",
      },
      { hp: 2, message: 'Danger "a"\nβ' },
      { message: "Second \\ line", turn: 4 },
      { message: "", hp: 9 },
      { message: "Again!", floor: 5 },
    ],
  },
  {
    kit: "runner",
    changes: [
      { distance: 7, speed: 12.56, nearMisses: 0, chunks: 3, status: "RUNNING" },
      { status: "CRASHED", distance: 12.01 },
      { status: "RUNNING" },
    ],
  },
  {
    kit: "action-rpg",
    changes: [
      { phase: "playing", room: 2, enemiesDefeated: 0 },
      { phase: "won", enemiesDefeated: 1 },
      { phase: "playing" },
    ],
  },
  {
    kit: "sailing",
    changes: [
      {
        wind: 1,
        speed: 2.96,
        status: "sailing",
        buoysRounded: 0,
        elapsed: 12,
        markBearing: 0,
        markDistance: 1,
        submergedFraction: 0,
      },
      { status: "won", markBearing: 0.7 },
      { status: "sailing" },
      { status: "lost", wind: 0 },
    ],
  },
  {
    kit: "planet-platformer",
    changes: [
      {
        health: 3,
        lives: 1,
        shards: 0,
        shardsTotal: 3,
        gravity: "home",
        prompt: "",
        message: "",
        phase: "playing",
        time: 0,
      },
      { phase: "won", message: "wins", time: 33.1 },
      { prompt: "prize", health: 2, message: "more" },
      { phase: "playing", message: "", prompt: "" },
    ],
  },
];

it.each(cases)(
  "matches the original $kit React HUD across CSS mutations",
  async ({ kit, changes }) => {
    for (const key of Object.keys(state)) delete state[key];
    const out = makeTempDirSync("scriptw-hud-");
    const src = resolve("packages/create-threenative/templates", kit, "src");
    stageHud(out, join(src, "game.ts"));
    const { Hud } = await import(join(src, "ui/Hud.tsx"));
    const { renderHud } = await import(pathToFileURL(join(out, "hud.ts")).href);
    const actual = tree();
    const expected = tree();
    const react = createCssUiRoot({
      scope: { __tnUiPost: expected.post },
      onError(error) {
        throw error;
      },
    });
    try {
      for (const patch of changes) {
        Object.assign(state, patch);
        react.render(Hud());
        expect(actual.post(renderHud(state))).toBeGreaterThan(0);
        expect(actual.snapshot()).toEqual(expected.snapshot());
        expect(actual.post(renderHud(state))).toBe(0);
      }
    } finally {
      react.dispose();
    }
  },
);
