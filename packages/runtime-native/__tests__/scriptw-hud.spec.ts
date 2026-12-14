import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, vi } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";
import { createCssUiRoot } from "../../core/src/react-css.js";
// @ts-expect-error The spike generator has no declarations.
import { stageHud } from "../spikes/scriptc/hud.mjs";

const state: Record<string, unknown> = {};
const intents: { name: string; payload?: unknown }[] = [];
vi.mock("@threenative/ui", () => ({
  UiLayer: ({ children }: { children: unknown }) => children,
  useUiIntent: () => (name: string, payload?: unknown) => intents.push({ name, payload }),
  useUiState: (select?: (value: typeof state) => unknown) => (select ? select(state) : state),
}));
vi.mock("react", () => createRequire(resolve("packages/core/package.json"))("react"));
vi.mock("react/jsx-runtime", () =>
  createRequire(resolve("packages/core/package.json"))("react/jsx-runtime"),
);
vi.mock("react/jsx-dev-runtime", () =>
  createRequire(resolve("packages/core/package.json"))("react/jsx-dev-runtime"),
);

interface INode {
  listens?: string;
  tag?: string;
  text?: string;
  attributes: Record<string, string>;
  children: number[];
}
interface IOp {
  event: string;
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
      // DOM insertion moves a keyed child already in the tree.
      if (op.op === "append" || op.op === "insertBefore") {
        for (const node of nodes.values())
          node.children = node.children.filter((id) => id !== op.child);
      }
      if (op.op === "create" || op.op === "text")
        nodes.set(op.id, { tag: op.tag, text: op.text, attributes: {}, children: [] });
      else if (op.op === "listen") get(op.id).listens = op.event;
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
  function listeners(id = 0): number[] {
    const node = get(id);
    return node.listens ? [id] : node.children.flatMap(listeners);
  }
  return { post, snapshot, listeners, get };
}

const cases = [
  {
    kit: "shooter",
    changes: [
      {
        phase: "playing",
        timeRemaining: 92,
        playerX: 1,
        playerZ: 3,
        playerYaw: 0,
        health: 100,
        blips: [],
        targetsHit: 0,
      },
      {
        timeRemaining: 80,
        playerX: 4,
        playerZ: 5,
        playerYaw: 1,
        blips: [
          { id: 1, x: 4, z: -5, alive: true },
          { id: 2, x: 1, z: 1, alive: false },
        ],
      },
      { phase: "complete", score: 350, timeRemaining: 0, blips: [] },
      { phase: "playing", timeRemaining: 90 },
    ],
  },
  {
    kit: "rts",
    changes: [
      {
        simTime: 200,
        ore: 1250,
        gas: 300,
        supplyUsed: 5,
        supplyCap: 10,
        edgeScroll: true,
        paused: false,
        skyport: false,
        airWing: 0,
        defeated: 0,
        rivals: ["A", "B"],
        kills: 0,
        notice: "",
        mode: "",
        speed: 1,
        idleWorkers: 2,
        groups: [0, 2, 0],
        dragBox: null,
        result: "",
      },
      {
        simTime: 230,
        ore: 900,
        supplyUsed: 10,
        edgeScroll: false,
        paused: true,
        notice: "ok",
        groups: [2, 0, 1],
        dragBox: [3, 10, 30, 40],
        dragCount: 4,
      },
      {
        paused: false,
        notice: "",
        groups: [1, 0, 0],
        dragBox: null,
        mode: "build:core",
        airWing: 2,
      },
      { simTime: 300, mode: "", result: "victory", gathered: 2000 },
    ],
  },

  {
    kit: "rhythm",
    changes: [
      {
        phase: "playing",
        level: "good",
        rung: 3,
        part: "count-in",
        lineCount: 3,
        lineIndex: 0,
        songBeat: -2.1,
        lineBeat: 0,
        notes: [],
        marks: [],
      },
      {
        part: "teacher",
        lineBeat: 0.75,
        notes: [
          { beat: 0, button: "left" },
          { beat: 1.5, button: "z" },
        ],
        called: 1,
      },
      {
        part: "player",
        lineBeat: 5.1,
        called: 2,
        marks: [{ id: 1, grade: "cool", beat: 1, freestyle: false }],
        lastGrade: "cool",
        lastTiming: "on",
        rung: 1,
      },
      { phase: "cleared", part: "end", notes: [], marks: [], message: "Done!" },
    ],
  },

  {
    kit: "racing",
    changes: [
      {
        raceStatus: "RACING",
        place: 1,
        racers: 2,
        trackProgress: 0,
        rankings: [
          { id: "player", place: 1, routeProgress: 0 },
          { id: "rival-2", place: 2, routeProgress: -5 },
        ],
        speed: 12.3,
        gear: 2,
        paused: false,
        nitro: 0.5,
        rpm: 0.45,
        completedLaps: 0,
        totalLaps: 3,
        elapsed: 1.2,
        lastLap: 0,
        bestLap: 0,
        driftPopup: 0,
      },
      {
        paused: true,
        speed: 33.5,
        driftPopup: 3,
        driftLast: 12.3,
        nitroActive: true,
        rpm: 0.9,
        completedLaps: 1,
        elapsed: 70.3,
        lastLap: 69.1,
        bestLap: 69.1,
        rankings: [{ id: "player", place: 1, routeProgress: 90 }],
      },
      { raceStatus: "WON", paused: false, completedLaps: 3, elapsed: 213.52 },
    ],
  },

  {
    kit: "stealth",
    changes: [
      {
        phase: "playing",
        health: 100,
        alertPhase: "infiltration",
        stance: "stand",
        radar: [],
        radarJammed: 0,
        keycard: 0,
        missionTime: 1,
      },
      {
        radar: [{ x: 3, z: 4, kind: "guard", range: 5, yaw: 0.2, halfAngle: 0.5, state: "patrol" }],
        noise: 2,
        playerX: -1,
        playerZ: 4,
        keycard: 1,
      },
      { alertPhase: "alert", missionTime: 1.5, radarJammed: 1 },
      { alertPhase: "caution", missionTime: 2, radarJammed: 0, doorOpen: 1 },
      { phase: "won", alertPhase: "infiltration", missionTime: 60 },
    ],
  },

  {
    kit: "rpg",
    changes: [
      {
        phase: "playing",
        journalOpen: 0,
        skills: [{ id: "run", label: "Running", level: 1, progress: 0.4 }],
        party: [
          {
            id: "hero",
            name: "Hero",
            hp: 10,
            maxHp: 15,
            leader: true,
            down: false,
            queue: ["run"],
          },
        ],
        log: ["Camp", "Camp"],
        runSpeed: 3,
      },
      {
        journalOpen: 1,
        quests: [
          { id: "1", done: false, title: "Camp", lines: ["one", "one"] },
          { id: "2", done: false, title: "River", lines: ["fish"] },
        ],
        inCombat: 1,
        roundTime: 1.5,
      },
      {
        quests: [
          { id: "2", done: false, title: "River", lines: [] },
          { id: "1", done: true, title: "Camp", lines: ["one", "two", "three"] },
        ],
        log: [],
      },
      {
        quests: [{ id: "2", done: true, title: "River", lines: ["again"] }],
        dialogue: { speaker: "Keeper", text: "Hi", choices: [{ text: "Hello", check: "" }] },
      },
      { quests: [], inCombat: 0, dialogue: null },
      { journalOpen: 0, phase: "won" },
    ],
  },
  {
    kit: "farming",
    changes: [
      {
        phase: "playing",
        clock: "06:00",
        seeds: { turnip: 5, tomato: 0, pumpkin: 2 },
        water: 10,
        slot: 1,
        stamina: 250,
        summary: null,
      },
      {
        phase: "playing",
        clock: "06:10",
        slot: 5,
        water: 6,
        stamina: 150,
        message: "out",
        tier: 1,
      },
      {
        phase: "summary",
        summary: {
          cause: "sleep",
          date: "Spring 1",
          nextDate: "Spring 2",
          lines: [{ id: "turnip", label: "Turnip", count: 2, value: 60 }],
          penalty: 0,
          gift: "",
          earned: 120,
          money: 160,
        },
      },
      {
        phase: "summary",
        summary: {
          cause: "late",
          date: "Spring 2",
          nextDate: "Spring 3",
          lines: [],
          penalty: 20,
          gift: "tomato",
          earned: 0,
          money: 140,
        },
      },
      { phase: "playing", clock: "06:00", slot: 0, summary: null },
    ],
  },
  {
    kit: "military-shooter",
    changes: [
      { phase: "playing", stance: "stand", health: 90, spread: 2, fov: 70 },
      { phase: "won", time: 120, health: 80 },
    ],
  },
  {
    kit: "tower-defense",
    changes: [
      {
        phase: "build",
        paused: false,
        selected: false,
        autoSend: false,
        wave: 0,
        credits: 360,
        lives: 25,
        toast: "",
        toastSeq: 0,
        speed: 1,
        armed: "",
        strikeArmed: false,
        strikeCooldown: 0,
      },
      {
        phase: "combat",
        selected: true,
        selKind: "arc",
        selDamage: 2,
        selRange: 5,
        selMode: "first",
        selLevel: 1,
        selUpgrade: 2,
        selSell: 1,
        hostiles: 3,
        paused: true,
        toast: "ok",
        toastSeq: 1,
      },
      {
        phase: "build",
        selKind: "cryo",
        selLevel: 3,
        selUpgrade: 0,
        paused: false,
        credits: 0,
        lives: 1,
        autoSend: true,
        toastSeq: 2,
      },
      { phase: "combat", selected: false, toast: "", strikeCooldown: 5 },
    ],
  },
  {
    kit: "board-party",
    changes: [
      {
        phase: "playing",
        turnPhase: "roll",
        active: 0,
        players: [
          { name: "P1", coins: 3, stars: 1 },
          { name: "CPU", coins: 5, stars: 0 },
        ],
      },
      { turnPhase: "junction", prompt: "junction", die: 3, stepsLeft: 1 },
      { turnPhase: "walk", prompt: "", active: 1, message: "next" },
      { turnPhase: "minigame", miniId: "rope" },
      { turnPhase: "minigame", miniId: "dash", miniGo: 1 },
      { turnPhase: "finished", phase: "won", ranking: [0, 1] },
      { turnPhase: "roll", phase: "playing", active: 0 },
    ],
  },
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
      { menu: "inventory", slots: [{ label: "Key", quantity: 1 }], cursor: 0, column: "case" },
      { menu: "box", box: [{ label: "Herb", quantity: 2 }], column: "box", message: "Stored" },
      { menu: "door", message: "Opening" },
      { menu: "none", phase: "won", time: 105, saveCount: 2 },
      { phase: "lost", hasSave: true },
      { phase: "playing", message: "" },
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
      {
        phase: "playing",
        room: 2,
        enemiesDefeated: 0,
        health: 95,
        abilityCooldown: 0,
        abilityUses: 1,
        inventorySlots: [],
        pendingLoot: "",
        equippedItem: "",
        damage: 1,
        lastDamage: 0,
      },
      {
        abilityCooldown: 1.8,
        modifierActive: 1,
        inventorySlots: [
          { itemId: "potion", quantity: 3 },
          { itemId: "potion", quantity: 1 },
        ],
      },
      {
        abilityCooldown: 0,
        pendingLoot: "Gem",
        inventoryFullRefused: 1,
        inventorySlots: [
          { itemId: "gem", quantity: 1 },
          { itemId: "potion", quantity: 2 },
        ],
      },
      { inventorySlots: [], inventoryFullRefused: 0, pendingLoot: "" },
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
    if (
      kit === "action-rpg" ||
      kit === "farming" ||
      kit === "stealth" ||
      kit === "racing" ||
      kit === "rhythm" ||
      kit === "rts" ||
      kit === "shooter"
    )
      symlinkSync(resolve(src, ".."), join(out, "kit"), "junction");
    const taps =
      kit === "farming" ? (await import(join(src, "ui/hotbarTap.ts"))).hotbarTap : undefined;
    const composed = kit === "action-rpg" || kit === "survival-horror";
    stageHud(out, join(src, "game.ts"), composed);
    const Hud = composed
      ? (await import(join(src, "ui/GameUi.tsx"))).GameUi
      : (await import(join(src, "ui/Hud.tsx"))).Hud;
    const { renderHud, hudAction } = await import(pathToFileURL(join(out, "hud.ts")).href);
    const actual = tree();
    const expected = tree();
    const scope: {
      __tnUiPost: (frame: string) => number;
      __tnUiGameReceive?: (frame: string) => void;
    } = { __tnUiPost: expected.post };
    const react = createCssUiRoot({
      scope,
      onError(error) {
        throw error;
      },
    });
    // The reference is the V8 player, which links no ICU: a bare toLocaleString() prints String().
    const localized = Number.prototype.toLocaleString;
    vi.spyOn(Number.prototype, "toLocaleString").mockImplementation(function (
      this: number,
      ...args: Parameters<typeof localized>
    ) {
      return args.length ? localized.apply(this, args) : String(this);
    });
    try {
      let previous: number[] = [];
      for (const patch of changes) {
        Object.assign(state, patch);
        if (kit === "military-shooter") vi.stubGlobal("window", { innerHeight: 720 });
        react.render(Hud());
        expect(actual.post(renderHud(state, 720))).toBeGreaterThan(0);
        expect(actual.snapshot()).toEqual(expected.snapshot());
        expect(actual.post(renderHud(state, 720))).toBe(0);
        const buttons = actual.listeners();
        const original = expected.listeners();
        expect(buttons.length).toBe(original.length);
        for (const [index, id] of buttons.entries()) {
          if (actual.get(id).attributes.disabled !== undefined) {
            expect(hudAction(id)).toBeUndefined();
            continue;
          }
          if (kit === "rts" && actual.get(id).attributes["data-testid"] === "group-1") {
            for (const modifier of [1, 2, 3]) {
              expect(hudAction(id, modifier)).toEqual({ name: "group", payload: "set:1" });
            }
          }
          const type = actual.get(id).listens;
          scope.__tnUiGameReceive?.(JSON.stringify({ type, id: original[index] }));
          if (kit === "shooter" && type === "pointerdown" && index === 0) {
            const fullscreen = vi.fn(() => 1);
            vi.stubGlobal("playerHudSetFullscreen", fullscreen);
            expect(hudAction(id)).toBeUndefined();
            expect(fullscreen).toHaveBeenCalledWith(true);
            continue;
          }
          if (kit === "farming" && type === "pointerdown") {
            expect(taps.take()).toBe(index);
            hudAction(id);
            expect(taps.take()).toBe(index);
            continue;
          }
          expect(intents).toEqual([hudAction(id)]);
          intents.length = 0;
        }
        for (const id of previous) if (!buttons.includes(id)) expect(hudAction(id)).toBeUndefined();
        previous = buttons;
      }
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      react.dispose();
    }
  },
);

it("preserves selection and tab state in a composed native game UI", async () => {
  const out = makeTempDirSync("scriptw-hud-panels-");
  const kit = resolve("packages/create-threenative/templates/rts");
  const src = join(kit, "src");
  const ui = join(out, "src/ui");
  mkdirSync(ui, { recursive: true });
  // Exercise the two panels independently of the separate native canvas.
  symlinkSync(kit, join(out, "kit"), "junction");
  symlinkSync(join(src, "sim"), join(out, "src/sim"), "junction");
  for (const file of ["Hud.tsx", "labels.ts", "icons.tsx", "Commands.tsx"])
    symlinkSync(join(src, "ui", file), join(ui, file), "file");
  writeFileSync(join(ui, "main.tsx"), "root.render(<GameUi />);");
  writeFileSync(
    join(ui, "GameUi.tsx"),
    `
    import {UiLayer} from "@threenative/ui";
    import {Selection} from "./Hud.js";
    import {Commands} from "./Commands.js";
    export function GameUi(){return <UiLayer><footer><Selection/><Commands/></footer></UiLayer>;}
  `,
  );
  stageHud(out, join(out, "src/game.ts"), true);
  const { createElement } = createRequire(resolve("packages/core/package.json"))("react");
  const { Selection } = await import(join(src, "ui/Hud.tsx"));
  const { Commands } = await import(join(src, "ui/Commands.tsx"));
  const { INITIAL_STATE } = await import(join(src, "state.ts"));
  Object.assign(state, INITIAL_STATE);
  const { renderHud, hudAction } = await import(pathToFileURL(join(out, "hud.ts")).href);
  const actual = tree();
  const expected = tree();
  const scope: {
    __tnUiPost: (frame: string) => number;
    __tnUiGameReceive?: (frame: string) => void;
  } = { __tnUiPost: expected.post };
  const react = createCssUiRoot({
    scope,
    onError(error) {
      throw error;
    },
  });
  function frame() {
    react.render(createElement("footer", null, createElement(Selection), createElement(Commands)));
    actual.post(renderHud(state));
    expect(actual.snapshot()).toEqual(expected.snapshot());
    expect(actual.post(renderHud(state))).toBe(0);
  }
  function click(testid: string) {
    const button = (dom: typeof actual) =>
      dom.listeners().find((id) => dom.get(id).attributes["data-testid"] === testid);
    const id = button(actual);
    if (id === undefined) throw new Error(`Missing control ${testid}`);
    scope.__tnUiGameReceive?.(JSON.stringify({ type: "click", id: button(expected) }));
    const action = hudAction(id);
    expect(intents).toEqual(action ? [action] : []);
    intents.length = 0;
  }
  try {
    frame();
    click("tab-construct");
    frame();
    click("build-core");
    Object.assign(state, { selection: 1, primaryType: "core", queue: ["worker:0.3"] });
    frame();
    click("train-worker");
    Object.assign(state, {
      selection: 2,
      primaryType: "worker",
      selectionTypes: ["worker"],
      roster: ["a:worker:9", "b:worker:10"],
      queue: [],
    });
    frame();
    click("cmd-construct");
    frame();
    click("tab-command");
    frame();
  } finally {
    react.dispose();
  }
});

it.runIf(process.env.SCRIPTW_SRC && process.platform === "linux")(
  "preserves missing lookup keys until the native HUD applies its fallback",
  async () => {
    const out = makeTempDirSync("scriptw-hud-gear-");
    const kit = resolve("packages/create-threenative/templates/car-combat");
    const src = join(kit, "src");
    symlinkSync(kit, join(out, "kit"), "dir");
    stageHud(out, join(src, "game.ts"));
    const entry = join(out, "entry.ts");
    writeFileSync(
      entry,
      `import {renderHud} from "./hud.js";
import {INITIAL_STATE} from "./kit/src/state.js";
for(const gear of [-1,0,3]){
  INITIAL_STATE.gear=gear;
  console.log(renderHud(INITIAL_STATE));
}`,
    );
    const compiler = pathToFileURL(
      join(process.env.SCRIPTW_SRC ?? "", "packages/compiler/dist/index.js"),
    ).href;
    const binary = join(out, "test");
    execFileSync(process.execPath, [
      "--input-type=module",
      "-e",
      `
      import {compile} from ${JSON.stringify(compiler)};
      const result=await compile(process.argv[1],{outDir:process.argv[2],outPath:process.argv[3],outputKind:"exe",backend:"llvm"});
      if(!result.ok)throw new Error(JSON.stringify(result.diagnostics));
    `,
      entry,
      join(out, "gen"),
      binary,
    ]);
    const { renderHud } = await import(pathToFileURL(join(out, "hud.ts")).href);
    const { INITIAL_STATE } = await import(join(src, "state.ts"));
    const expected = [-1, 0, 3].map((gear) => renderHud({ ...INITIAL_STATE, gear }));
    expect(execFileSync(binary, { encoding: "utf8" }).trim().split("\n")).toEqual(expected);
  },
  60000,
);

it.each(["snow", "rain"])("keeps %s controls live through drag and release", async (kit) => {
  const out = makeTempDirSync("scriptw-controls-");
  const src = resolve("packages/create-threenative/templates", kit, "src");
  stageHud(out, join(src, "game.ts"));
  const { renderHud, hudAction, weatherFrame } = await import(
    pathToFileURL(join(out, "hud.ts")).href
  );
  const controls = tree();
  const target = { rain: 0.5, cloud: 0.5, wind: 0.3, fog: 0.1, exposure: 1, wet: 0.4 };
  const published =
    kit === "snow"
      ? {
          contacts: 1024,
          probe: [0.1, 0.2],
          windNow: 0.4,
          fallSpeed: 0.55,
          depth: 0.28,
          snowfall: 0.58,
          hardness: 0.22,
          recovery: 120,
          wind: 0.4,
          toastId: 0,
          toast: "",
          speed: 0,
          lastSink: 0,
          ballSink: 0,
          view: "follow",
        }
      : {
          heading: 0,
          weather: target,
          target,
          loading: { ready: true, progress: 1 },
          quality: "high",
          qualityExplicit: true,
          preset: "storm",
          strikes: 0,
        };
  vi.stubGlobal("playerHudReducedMotion", () => 0);
  if (kit === "rain") weatherFrame(published, 0, false, false, false, vi.fn());
  const mount = renderHud(published, 1080, 0, false);
  controls.post(mount);
  if (kit === "rain") {
    const readouts = (JSON.parse(mount).ops as IOp[]).filter(
      (op) => op.op === "attr" && op.name === "class" && op.value === "control-line",
    );
    expect(readouts.length).toBeGreaterThan(0);
    for (const { id } of readouts)
      expect(controls.get(id).children.map((child) => controls.get(child).tag)).toEqual([
        "label",
        "output",
      ]);
  }
  const find = (tag: string) => controls.listeners().find((id) => controls.get(id).tag === tag);
  const slider = find("input");
  if (slider === undefined) throw new Error("Missing range control");
  if (kit === "snow") {
    const set = { name: "set", payload: { key: "snowfall", value: 0.33 } };
    expect(hudAction(slider, 0, 0.33, true)).toEqual(set);
    controls.post(renderHud(published, 1080, 100, false));
    expect(controls.get(slider).attributes.value).toBe("0.33");
    expect(hudAction(slider, 0, 0.33, false)).toEqual(set);
    controls.post(renderHud(published, 1080, 200, false));
    expect(controls.get(slider).attributes.value).toBe("0.58");
  } else {
    expect(hudAction(slider, 0, 70, true)).toEqual({ name: "setWeather", payload: { rain: 0.7 } });
    expect(hudAction(find("select"), 0, 1, false)).toEqual({
      name: "setQuality",
      payload: "balanced",
    });
  }
});

it("keeps the starter menu live beside the HUD and follows the active input device", async () => {
  const out = makeTempDirSync("scriptw-menu-");
  stageHud(out, resolve("packages/create-threenative/templates/starter/src/game.ts"), true);
  const { renderHud, hudAction } = await import(pathToFileURL(join(out, "hud.ts")).href);
  const actual = tree();
  const published = {
    controls: [{ action: "jump", keyboard: "Space", gamepad: "A" }],
    paused: false,
    pad: false,
  };
  actual.post(renderHud(published, 720));
  expect(JSON.stringify(actual.snapshot())).toContain("Space jump the gap");
  expect(actual.listeners().map((id) => hudAction(id).name)).toEqual(["pause", "restart"]);
  actual.post(renderHud({ ...published, paused: true, pad: true }, 720));
  expect(JSON.stringify(actual.snapshot())).toContain("A jump the gap");
  expect(actual.listeners().map((id) => hudAction(id).name)).toEqual(["resume", "restart"]);
});

it("preserves narrowing for optional helper results in composed racing panels", () => {
  const out = makeTempDirSync("scriptw-racing-");
  const kit = resolve("packages/create-threenative/templates/racing");
  symlinkSync(resolve("node_modules"), join(out, "node_modules"), "junction");
  symlinkSync(kit, join(out, "kit"), "junction");
  stageHud(out, join(kit, "src/game.ts"), true);
  const result = execFileSync(
    resolve("node_modules/.bin/tsc"),
    [
      "--ignoreConfig",
      "--noEmit",
      "--strict",
      "--target",
      "esnext",
      "--module",
      "nodenext",
      "--skipLibCheck",
      join(out, "hud.ts"),
    ],
    { encoding: "utf8" },
  );
  expect(result).toBe("");
}, 30000);

it("prints a bare toLocaleString() as the ICU-free V8 player does, on any build-host locale", () => {
  const out = makeTempDirSync("scriptw-rts-");
  const kit = resolve("packages/create-threenative/templates/rts");
  symlinkSync(resolve("node_modules"), join(out, "node_modules"), "junction");
  symlinkSync(kit, join(out, "kit"), "junction");
  stageHud(out, join(kit, "src/game.ts"), true);
  const hud = readFileSync(join(out, "hud.ts"), "utf8");
  expect(hud).not.toContain("toLocaleString(");
  expect(readFileSync(join(kit, "src/ui/Hud.tsx"), "utf8")).toContain("state.ore.toLocaleString()");
});

it("lets Rain's filled slider show through the native track and centers its thumb", () => {
  const css = readFileSync(
    resolve("packages/create-threenative/templates/rain/src/style.css"),
    "utf8",
  );
  expect(css).toMatch(/::-webkit-slider-runnable-track\s*\{[^}]*background: transparent/);
  expect(css).toMatch(/::-webkit-slider-thumb\s*\{[^}]*margin-top: -2\.5px/);
});

it.each([
  [
    1,
    [
      ["setReducedMotion", true],
      ["setSafe", true],
      ["setAutoLightning", false],
      ["setCinematic", false],
    ],
  ],
  [0, [["setReducedMotion", false]]],
])("sends the host's reduced motion %i once, as rain's GameUi does", async (host, sent) => {
  const out = makeTempDirSync("scriptw-reduced-");
  stageHud(out, join(resolve("packages/create-threenative/templates/rain/src"), "game.ts"));
  const { weatherFrame } = await import(pathToFileURL(join(out, "hud.ts")).href);
  vi.stubGlobal("playerHudReducedMotion", () => host);
  const send = vi.fn();
  const state = { loading: { ready: true }, qualityExplicit: true, strikes: 0 };
  weatherFrame(state, 0, false, false, false, send);
  weatherFrame(state, 16, false, false, false, send);
  expect(send.mock.calls).toEqual(sent);
  vi.unstubAllGlobals();
});

it("uses the wall clock for weather notifications even when the GPU misses frames", () => {
  const source = readFileSync(new URL("../spikes/scriptc/player.mjs", import.meta.url), "utf8");
  expect(source).toContain("weatherFrame(ctx.state.getState(),ctx.frameTime,");
  expect(source).not.toContain("frame*dt*1000");
});
