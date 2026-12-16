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
  damageVisuals: "Record<string, Mesh>",
};
const table = (key) => "userData" + key[0].toUpperCase() + key.slice(1);
// ponytail: strong Map keys keep a disposed airframe alive until exit; use a WeakMap once Scriptw lowers one.
export const MIDWAY_USER_DATA = [
  'import type { Group, Mesh, Object3D, Vector3 } from "three";',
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

// Restore the player's required-field checks at reads after sharing its mutable record layout.
// Inspect the declaration, since the same field on a non-player can genuinely be absent.
export function stagePlayerRead(node,checker,edits){
  const field=checker.getSymbolAtLocation(node.name)?.valueDeclaration;
  if (!field || !ts.isPropertySignature(field) || field.parent.name?.text!=="IPlayer") return;
  // A required property may still contain null. Scriptw enforces ! at runtime.
  if (field.type && ts.isUnionTypeNode(field.type) &&
      field.type.types.some(t=>ts.isLiteralTypeNode(t) && t.literal.kind===ts.SyntaxKind.NullKeyword)) return;
  const parent=node.parent;
  if (ts.isNonNullExpression(parent) ||
      (ts.isBinaryExpression(parent) && parent.left===node && parent.operatorToken.kind===ts.SyntaxKind.EqualsToken)) return;
  edits.push([node.end,node.end,"!"]);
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
  // Width conversions allocate a copy in Scriptw. The player refines existing fields,
  // so share the base layout and keep updates visible to the scene and flight model.
  if (file.fileName.endsWith("/sim/entities.ts"))
    declaration("export interface IPlayer extends IAircraft {", "export type IPlayer = IAircraft;");
  // Scriptw checks structural assertions at runtime, even inside a type guard.
  if (file.fileName.endsWith("/sim/damage.ts"))
    swap("const record = target as ShipDamage;", 'if (!("capacity" in target)) return false; const record = target;');
  // JS comparisons with absent timestamps are false. A non-null assertion traps before the comparison.
  if (file.fileName.endsWith("/sim/battle.ts")) {
    swap("flags.lastAttack!", "(flags.lastAttack ?? 0)");
    swap("s.rejoinUntil!", "(s.rejoinUntil ?? 0)");
  }
  // The bus interfaces are structural only so Node tests can pass a fake. The player bus is the one implementation.
  if (/\/src\/(audio|speech)\.ts$/.test(file.fileName)) {
    // A missing numeric map entry loses its undefined tag at a specialized numeric call.
    swap('this.#play(cue, Math.max(0, 1 - d / (FALLOFF[cue] ?? 1)), own === undefined ? "" : "own:", own);',
      'const attenuation = Math.max(0, 1 - d / (FALLOFF[cue] ?? 1)); if (own === undefined) this.#play(cue, attenuation); else this.#play(cue, attenuation, "own:", own);');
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
    swap("playerView(b.player)", "playerView(b.player as IPlayerView)");
    const start = file.text.indexOf("function jsonSafe<T>(value: T): T {");
    const end = file.text.indexOf("\n}\n", start);
    if (start < 0 || end < 0) throw new Error("TN_SCRIPTW_MIDWAY jsonSafe");
    edits.push([start, end + 2, "function jsonSafe<T>(value: T): T {\n  return value;\n}"]);
  }
  // Scriptw lowers no WeakSet. The set only remembers warmed hull meshes, which live until the scene exits.
  if (file.fileName.endsWith("/render/world.ts")) {
    swap("private readonly warmedHulls = new WeakSet<T.Object3D>();", "private readonly warmedHulls = new Set<T.Object3D>();");
    // A guarded optional method call is typed func|undefined to Scriptw's lowerer; the non-null form is the func arm.
    swap("await renderer.compileAsync(root, this.camera, this.scene);", "await renderer.compileAsync!(root, this.camera, this.scene);");
    // Struct-casting userData bypasses stageUserData's side tables and rejects non-userData union members at runtime.
    swap(
      "const data = this.playerMesh?.userData as\n      | { cockpitInterior?: T.Object3D; cockpitShell?: T.Object3D[]; crew?: T.Object3D[] }\n      | undefined;\n    if (!data) return;",
      "const mesh = this.playerMesh;\n    if (!mesh) return;",
    );
    swap(
      "      data.cockpitInterior,\n      ...(data.cockpitShell ?? []),\n      ...(data.crew ?? []),",
      "      userDataCockpitInterior.get(mesh),\n      ...(userDataCockpitShell.get(mesh) ?? []),\n      ...(userDataCrew.get(mesh) ?? []),",
    );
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
