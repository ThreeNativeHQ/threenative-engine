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
  value: string;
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
      else if (op.op === "attr") get(op.id).attributes[op.name] = op.value;
      else if (op.op === "setText") get(op.id).text = op.text;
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
