import ts from "typescript";
// Midway Open Pacific specializations. Each keeps the game's behaviour and gives Scriptw the
// concrete type the web build leaves structural or ambient.
// userData keys whose values the native record cannot hold, or that are read as one concrete type.
// Each key lives in a side table keyed by the same object, with the type every writer stores.
const USER_DATA = {
  cockpitRig: 'import("./render/cockpit-detail.js").CockpitInterior | undefined',
  pilotRig: 'import("@threenative/core").SkeletalMesh3D',
  gunnerRig: 'import("@threenative/core").SkeletalMesh3D',
  rearStation: 'import("./render/rear-station.js").RearStation | null | undefined',
  propeller: "Object3D",
  cockpit: "Vector3",
  crew: "Object3D[]",
  cockpitInterior: "Object3D",
  cockpitShell: "Object3D[]",
  parked: "Group[]",
  decor: "Group[]",
};
const table = (key) => "userData" + key[0].toUpperCase() + key.slice(1);
// ponytail: strong Map keys keep a disposed airframe alive until exit; use a WeakMap once Scriptw lowers one.
export const MIDWAY_USER_DATA = [
  'import type { Group, Object3D, Vector3 } from "three";',
  ...Object.entries(USER_DATA).map(([key, type]) => `export const ${table(key)} = new Map<Object3D, ${type}>();`),
].join("\n");
let userDataUsed = false;
export const midwayUserDataUsed = () => userDataUsed;

function stageUserData(file, edits) {
  if (!/userData\??\.(\w+)/.test(file.text) || !file.fileName.includes("/src/")) return;
  const used = new Set();
  const visit = (node) => {
    if (ts.isPropertyAccessExpression(node) && USER_DATA[node.name.text] && ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "userData") {
      const key = node.name.text;
      const receiver = node.expression.expression.getText();
      const optional = node.expression.questionDotToken !== undefined;
      const parent = node.parent;
      used.add(key);
      if (ts.isBinaryExpression(parent) && parent.left === node && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        if (optional) throw new Error("TN_SCRIPTW_MIDWAY_USERDATA_WRITE " + parent.getText());
        edits.push([parent.getStart(), parent.end, `${table(key)}.set(${receiver}, ${parent.right.getText()})`]);
        return;
      }
      let read = optional ? `(${receiver} == null ? undefined : ${table(key)}.get(${receiver}))` : `${table(key)}.get(${receiver})`;
      // The web value is \`any\`. Where the game dereferences it, it has already checked it.
      const dereferenced = (ts.isPropertyAccessExpression(parent) && parent.expression === node && !parent.questionDotToken) ||
        (ts.isElementAccessExpression(parent) && parent.expression === node) ||
        (ts.isForOfStatement(parent) && parent.expression === node) ||
        (ts.isCallExpression(parent) && parent.arguments.includes(node));
      if (dereferenced) read += "!";
      edits.push([node.getStart(), node.end, read]);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (!used.size) return;
  userDataUsed = true;
  const depth = file.fileName.slice(file.fileName.lastIndexOf("/src/") + 5).split("/").length - 1;
  const path = (depth ? "../".repeat(depth) : "./") + "midway-user-data.js";
  edits.push([0, 0, `import { ${[...used].map(table).join(", ")} } from "${path}";\n`]);
}

export function stageMidway(file, edits) {
  stageUserData(file, edits);
  const swap = (text, replacement) => {
    let at = file.text.indexOf(text);
    while (at >= 0) {
      edits.push([at, at + text.length, replacement]);
      at = file.text.indexOf(text, at + text.length);
    }
  };
  const declaration = (head, replacement) => {
    const start = file.text.indexOf(head);
    if (start < 0) return;
    const end = file.text.indexOf("\n}", start);
    if (end < 0) throw new Error(`TN_SCRIPTW_MIDWAY ${head}`);
    edits.push([start, end + 2, replacement]);
  };
  // The bus interfaces are structural only so Node tests can pass a fake. The player bus is the one implementation.
  if (/\/src\/(audio|speech)\.ts$/.test(file.fileName)) {
    declaration("interface IVoice {", 'type IVoice = import("player-audio").Audio;');
    declaration("export interface IAudioTarget {", 'export type IAudioTarget = import("player-audio").AudioBus;');
    declaration("export interface ISpeechBus {", 'export type ISpeechBus = import("player-audio").AudioBus;');
    swap("(bus as unknown as ISpeechBus)", "bus");
    swap(" } as never, {", " }, {");
    swap("readonly source: unknown;", 'readonly source: import("three").Object3D | { x: number; y: number; z: number };');
  }
  if (file.fileName.endsWith("/scenes/Midway.ts"))
    swap("source: unknown; volume: number }", 'source: import("three").Object3D | { x: number; y: number; z: number }; volume: number }');
  // These files pass Vector3.toArray() where a [number, number, number] tuple is declared (run.mjs adds toTuple).
  if (/\/render\/(dauntless|imported-fleet)\.ts$/.test(file.fileName)) swap(".toArray()", ".toTuple()");
  // Scriptw specializes each Mesh<G, M>. Build the propeller disc as the specialization its record field declares.
  if (/\/render\/(devastator|imported-aircraft)\.ts$/.test(file.fileName))
    swap("const blur = new T.Mesh(", "const blur = new T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>(");
  // Scriptw's JSON.stringify already omits an undefined optional field, which is all these copies exist to do.
  if (file.fileName.endsWith("/ui/bridge.ts"))
    swap("const { deckNotice, ...rest } = view;\n        const next = deckNotice === undefined ? rest : { ...rest, deckNotice };", "const next = { ...view };");
  if (file.fileName.endsWith("/ui/state.ts")) {
    const start = file.text.indexOf("function jsonSafe<T>(value: T): T {");
    const end = file.text.indexOf("\n}\n", start);
    if (start < 0 || end < 0) throw new Error("TN_SCRIPTW_MIDWAY jsonSafe");
    edits.push([start, end + 2, "function jsonSafe<T>(value: T): T {\n  return value;\n}"]);
  }
  // The cockpit takes the player state and its materials as \`any\`. Name the fields they read.
  if (file.fileName.endsWith("/render/cockpit-detail.ts")) {
    const standard = "frame olive panel black leather rubber steel red seat edge darkEdge bolt washer slot brass needle canvas darkRed yellow".split(" ");
    swap("export type CockpitMaterials = Record<string, any> & { textures: Record<string, T.Texture> };", [
      "export class CockpitMaterials {",
      "  constructor(readonly textures: Record<string, T.Texture>) {}",
      ...standard.map((name) => `  ${name}!: T.MeshStandardMaterial;`),
      "  glass!: T.MeshPhysicalMaterial;",
      "  lens!: T.MeshPhysicalMaterial;",
      "  sightGlass!: T.MeshPhysicalMaterial;",
      "  reticle!: T.MeshBasicMaterial;",
      "  reticleGlow!: T.MeshBasicMaterial;",
      "  dials: Record<string, T.MeshStandardMaterial> = {};",
      "  labels: Record<string, T.MeshStandardMaterial> = {};",
      "}",
      "/** Every field an airframe animator or the cockpit gauges read from the flight state. */",
      "export interface ICockpitState {",
      ..."rpm throttle elevator controlAileron aileron rudder flapPos gearPos torpedo brakePos wheelAngle ias speed y fuel vy heading trim pitch roll"
        .split(" ").map((name) => `  readonly ${name}?: number;`),
      "  readonly airframe?: string;",
      "  readonly damage?: { readonly engine?: { readonly integrity?: number } };",
      "}",
    ].join("\n"));
    swap("const m: CockpitMaterials = { textures } as CockpitMaterials;", "const m = new CockpitMaterials(textures);");
    swap("update(p: any): void", "update(p: ICockpitState): void");
  }
  // Each animator forwards its state to the cockpit gauges, so it takes the gauges' full state.
  const animator = (head) => {
    const start = file.text.indexOf(head);
    if (start < 0) return;
    const open = start + head.length - 1;
    const close = file.text.indexOf("\n  },\n  dt: number,", open);
    if (close < 0) throw new Error("TN_SCRIPTW_MIDWAY " + head);
    edits.push([open, close + 4, 'import("./cockpit-detail.js").ICockpitState']);
  };
  if (/\/render\/(devastator|imported-aircraft)\.ts$/.test(file.fileName)) {
    animator("export function animateDevastator(\n  root: T.Group,\n  p: {");
    animator("export function animateImportedAirframe(\n  root: T.Group,\n  p: {");
    declaration("interface IDouglasControls {", 'type IDouglasControls = import("./cockpit-detail.js").ICockpitState;');
  }
  // Scriptw has no garbage-free union field before its first write. The scene assigns the shell's HUD in load();
  // until then it holds the inert HUD the game already ships.
  if (file.fileName.endsWith("/scenes/Midway.ts")) {
    swap("  hud!: IHud;", "  hud: IHud = new MidwayNullHud();");
    edits.push([0, 0, 'import { NullHud as MidwayNullHud } from "../ui/port.js";\n']);
  }
  // three's Matrix4.elements is a number[]; the native matrix exposes a Float64Array of the same values.
  if (file.fileName.endsWith("/render/world.ts")) swap("return rel.elements;", "return Array.from(rel.elements);");
  // The native player decodes images through ctx.assets and has no <img> element.
  swap('typeof Image !== "undefined" || typeof createImageBitmap === "function"', "true");
  // Native builds carry no Vite env. An unset VITE_ variable is undefined in the production bundle.
  for (const m of file.text.matchAll(/import\.meta\.env\.VITE_\w+/g))
    edits.push([m.index, m.index + m[0].length, "(undefined as string | undefined)"]);
}
