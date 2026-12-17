import {stageEdgeImports} from "./edges.mjs";
import ts from "typescript";
import {join, dirname} from "node:path";
import {existsSync, readdirSync, readFileSync, writeFileSync} from "node:fs";
// Scriptw needs a single record layout for both stages. Preserve the callbacks,
// eligibility checks and shader nodes even when the active preset uses neither.
export function stageSceneExtras(file,edits) {
  stageEdgeImports(file,edits);
  const swap=(text,replacement)=>{
    const start=file.text.indexOf(text);
    if(start>=0) edits.push([start,start+text.length,replacement]);
  };
  // A heterogeneous native userData record cannot store game classes. Keep
  // the original owner by object identity and release it with that instance.
  for(const [type,member] of [["Enemy","hitbox"],["Target","plate"]]){
    const key=type.toLowerCase();
    const assign=`this.${member}.userData.${key} = this;`;
    if(file.text.includes(assign)){
      swap(`export class ${type} {`,`export const ${key}Owners=new Map<import("three").Object3D,${type}>();\nexport class ${type} {`);
      swap(assign,`${key}Owners.set(this.${member},this);`);
      swap("dispose(): void {",`dispose(): void {${key}Owners.delete(this.${member});`);
    }
    if(file.text.includes(`hit.object.userData.${key} as ${type} | undefined`)){
      const from = new RegExp(`import \\{([^}]*\\b${type}\\b[^}]*)\\} from "([^"]+)";`).exec(file.text);
      if (from && !from[1].includes(`${key}Owners`))
        edits.push([from.index, from.index + from[0].length, `import {${from[1]}, ${key}Owners} from "${from[2]}";`]);
      for(const m of file.text.matchAll(new RegExp(`hit\\.object\\.userData\\.${key} as ${type} \\| undefined`,"g")))
        edits.push([m.index,m.index+m[0].length,`${key}Owners.get(hit.object)`]);
    }
  }
  for (const m of file.text.matchAll(/globalThis\.performance\?\.now\(\)(?:\s*\?\?\s*0)?/g))
    edits.push([m.index, m.index + m[0].length, "Date.now()"]);
  for (const m of file.text.matchAll(/globalThis\.performance\.now\(\)/g))
    edits.push([m.index, m.index + m[0].length, "Date.now()"]);
  // The page URL query is empty on the native player; avoid reading the stored global object.
  for (const m of file.text.matchAll(/globalThis\.location\?\.search(?:\s*\?\?\s*"")?/g))
    edits.push([m.index, m.index + m[0].length, '""']);
  for (const m of file.text.matchAll(/globalThis\.location(?![?\w])/g))
    edits.push([m.index, m.index + m[0].length, '({ search: "", href: "" })']);
  // A Vector3 method takes a Vector3; a game's plain point record becomes one.
  const vectorLiteral = /\.add\(\{\s*x:\s*([^,{}]+),\s*y:\s*([^,{}]+),\s*z:\s*([^,{}]+)\s*\}\)/g;
  if (vectorLiteral.test(file.text)) {
    edits.push([0,0,'import { Vector3 as TnVectorLiteral } from "three";\n']);
    for (const m of file.text.matchAll(/\.add\(\{\s*x:\s*([^,{}]+),\s*y:\s*([^,{}]+),\s*z:\s*([^,{}]+)\s*\}\)/g))
      edits.push([m.index,m.index+m[0].length,`.add(new TnVectorLiteral(${m[1]},${m[2]},${m[3]}))`]);
  }
  if (file.fileName.endsWith("/render/wind.ts")) {
    swap("base.positionNode || base.castShadowPositionNode || base.normalNode || base.displacementMap",
      "base.positionNode || base.castShadowPositionNode || base.normalNode");
    const start = file.text.indexOf("material.positionNode = Fn(");
    const body = file.text.indexOf('const t = attribute<"float">("_wind", "float");', start);
    if (start >= 0 && body > start)
      edits.push([start, body, "material.positionNode = Fn(() => {\n      "]);
    const normal = /\n\s*normalLocal\.assign\([\s\S]*?\n\s*\);/.exec(file.text);
    if (normal) edits.push([normal.index, normal.index + normal[0].length, ""]);
  }
  // A namespace import from three/tsl is rejected by the generator; turn the common
  // destructuring form into named imports, or collect direct member reads.
  for (const m of file.text.matchAll(/import \* as (\w+) from "three\/tsl";\n?/g)) {
    const ns = m[1];
    const rest = file.text.slice(m.index + m[0].length);
    const ds = /const \{[\s\S]*?\}\s*=\s*(\w+)\s+as unknown as Record<[\s\S]*?;\n?/.exec(rest);
    const usage = new RegExp(`\\b${ns}\\s*\\.\\s*(\\w+)`, "g");
    const used = [...new Set([...file.text.matchAll(usage)].map(x => x[1]))];
    let names = used;
    if (ds && ds[1] === ns) {
      const brace = ds[0].indexOf("{");
      const close = ds[0].indexOf("}");
      const listed = ds[0].slice(brace + 1, close).replace(/\/\/[^\n]*/g, "").split(",").map(x => x.trim()).filter(x => /^[A-Za-z_$][\w$]*$/.test(x));
      names = [...new Set([...listed, ...used])];
      edits.push([m.index, m.index + m[0].length, `import { ${names.join(", ")} } from "three/tsl";\n`]);
      const dsStart = m.index + m[0].length + ds.index;
      edits.push([dsStart, dsStart + ds[0].length, ""]);
    } else {
      edits.push([m.index, m.index + m[0].length, `import { ${names.join(", ")} } from "three/tsl";\n`]);
    }
    for (const u of file.text.matchAll(usage))
      edits.push([u.index, u.index + u[0].length, u[1]]);
  }
  // The native storage() takes any BufferAttribute; three's attribute aliases are the same record.
  for (const name of ["IndirectStorageBufferAttribute", "StorageBufferAttribute"]) {
    if (!file.text.includes(name)) continue;
    const replacement = "InstancedBufferAttribute";
    for (const m of file.text.matchAll(new RegExp(`\\b${name}\\b`, "g")))
      edits.push([m.index, m.index + m[0].length, replacement]);
  }
  if (/(?:Float16|Int8|Int16|Int32|Uint8|Uint8Clamped|Uint16|Uint32)BufferAttribute\b/.test(file.text)) {
    for (const m of file.text.matchAll(/\b(?:Float16|Int8|Int16|Int32|Uint8|Uint8Clamped|Uint16|Uint32)BufferAttribute\b/g))
      edits.push([m.index, m.index + m[0].length, "BufferAttribute"]);
  }
  // Scriptw does not narrow a union private field after an undefined guard into structural
  // parameter conversion; cast the local once so the guard remains at runtime.
  if (file.fileName.endsWith("/scenes/Play.ts") && file.text.includes("// DIAGNOSTIC (temporary):")) {
    const start = file.text.indexOf("    ctx.after(6, () => {");
    const endMark = file.text.indexOf("\n    });\n    const clock", start);
    if (start >= 0 && endMark > start)
      edits.push([start, endMark + "\n    });\n".length, ""]);
  }
  if (file.fileName.endsWith("/scenes/Play.ts") && file.text.includes("const fox = this.#fox;"))
    swap("const fox = this.#fox;", "const fox = this.#fox as Fox;");
  if (file.fileName.endsWith("/level/Checkpoints.ts") && file.text.includes("type RespawnTarget = {")) {
    const alias = /type RespawnTarget = \{[\s\S]*?\n\};/.exec(file.text);
    if (alias) edits.push([alias.index, alias.index + alias[0].length, 'type RespawnTarget = import("../entities/Fox.js").Fox;']);
  }
  if (file.fileName.endsWith("/level/Stage.ts"))
    swap("export const STAGE_SPAWN: Readonly<Vector3>", "export const STAGE_SPAWN: Vector3");
  if (file.text.includes("?.velocity.toArray() ?? [0, 0, 0]"))
    swap("?.velocity.toArray() ?? [0, 0, 0]", "?.velocity.toTuple() ?? [0, 0, 0]");
  // Optional uv/normal probes in generated rock geometry are guarded before use in three.
  if (file.fileName.endsWith("/render/rockForms.ts")) {
    swap('const t = g.getAttribute("uv");\n      tex.push(t?.getX(i) ?? 0, t?.getY(i) ?? 0);',
      'if (g.hasAttribute("uv")) { const t = g.getAttribute("uv"); tex.push(t.getX(i), t.getY(i)); } else { tex.push(0, 0); }');
  }
  if (file.fileName.endsWith("/render/rockScatter.ts") || file.fileName.endsWith("/render/towerChunks.ts")) {
    for (const m of file.text.matchAll(/const (T) = (\w+)\.getAttribute\("uv"\);/g))
      edits.push([m.index, m.index + m[0].length, `const ${m[1]} = ${m[2]}.hasAttribute("uv") ? ${m[2]}.getAttribute("uv") : null;`]);
  }

  if (file.text.includes("(object as Bone).isBone")) {
    swap("  type Bone,\n", "  Bone,\n");
    swap("if ((object as Bone).isBone === true) bones.push(object as Bone);", "if (object instanceof Bone) bones.push(object);");
  }
  if (file.text.includes("this.#touchControls = showTouchControls")) {
    swap('this.#touchControls = showTouchControls\n      ? ctx.entities.add("touch-controls", new TouchControls(ctx.camera as PerspectiveCamera))\n      : undefined;',
      'if (showTouchControls) this.#touchControls = ctx.entities.add("touch-controls", new TouchControls(ctx.camera as PerspectiveCamera));');
  }
  if (file.text.includes("declare const __TN_NETWORKING_CONFIG__: INetworkingConfig;"))
    swap("declare const __TN_NETWORKING_CONFIG__: INetworkingConfig;", "const __TN_NETWORKING_CONFIG__: INetworkingConfig = { enabled: false };");
  if (file.fileName.endsWith("/render/arena.ts") && file.text.includes('update(state: Pick<GameState, "networkLocalX"'))
    swap('update(state: Pick<GameState, "networkLocalX" | "networkLocalZ" | "networkPeerObserved" | "networkRemoteX" | "networkRemoteZ">): void;', 'update(state: GameState): void;');
  if (file.fileName.endsWith("/render/hud.ts") && file.text.includes("type HudValues = { counter?: number; primary: number; seconds: number; status?: string };")) {
    swap("type HudValues = { counter?: number; primary: number; seconds: number; status?: string };", "type HudValues = { counter: number; primary: number; seconds: number; status: string };");
    swap('NET ${(values.status ?? "disabled").toUpperCase()}', 'NET ${values.status.toUpperCase()}');
    swap("if (counterLabel !== undefined && values.counter !== undefined)", "if (counterLabel !== undefined)");
    swap("const glyph = GLYPHS[CHARS.indexOf(character)] ?? EXTRA_GLYPHS.get(character);",
      "const glyphIndex = CHARS.indexOf(character);\n        const glyph = glyphIndex < 0 ? EXTRA_GLYPHS.get(character) : GLYPHS[glyphIndex];");
  }
  if (file.fileName.endsWith("/render/enemyLook.ts")) {
    swap("if ((o as Mesh).isMesh === true) meshes.push(o as Mesh);", "if (o instanceof Mesh) meshes.push(o);");
  }
  if (file.fileName.endsWith("/render/postprocessing.ts") || file.fileName.endsWith("/render/quality.ts")) {
    for (const m of file.text.matchAll(/\b(godraysEnabled|sharpenEnabled|motionBlurEnabled|temporalAA): true/g))
      edits.push([m.index, m.index + m[0].length, m[0].replace(": true", ": false")]);
    if (file.text.includes("renderer.createRenderChain(")) {
      const block = /if \(renderer\.createRenderChain === undefined\)[\s\S]*?renderer\.createRenderChain\(\{[\s\S]*?\n {2}\}\);[\s\S]?/.exec(file.text);
      const bloomArgs = /bloom\(input as typeof output, ([^)]*)\)/.exec(file.text);
      if (!block || !bloomArgs) throw new Error("TN_SCRIPTW_RENDER_CHAIN");
      edits.push([block.index, block.index + block[0].length, `renderer.setOutputNode(output.add(bloom(output, ${bloomArgs[1]})));\n`]);
    }
    if (file.text.includes("authoredStageNames: painterlyStageNames(settings)") && file.text.includes("authoredStages: painterlyStages(settings)")) {
      swap('import { painterlyStageNames, painterlyStages } from "./painterly.js";\n', '');
      swap("    authoredStageNames: painterlyStageNames(settings),\n    authoredStages: painterlyStages(settings),\n", "");
    }
    const type = /type OutputRenderer = \{[\s\S]*?\n\};/.exec(file.text);
    if (type) edits.push([type.index, type.index + type[0].length, 'type OutputRenderer = import("@threenative/core").OutputRenderer;']);
  }
  if (file.fileName.endsWith("/entities/Player.ts") && file.text.includes('const move = script ?? ctx.input.vector("move");')) {
    edits.push([0,0,'import { Vector2 as TnVector2 } from "three";\n']);
    swap('const move = script ?? ctx.input.vector("move");', 'const move = script === undefined ? ctx.input.vector("move") : new TnVector2(script.x, script.y);');
  }
  if (file.fileName.endsWith("/render/hud.ts") && file.text.includes("constructor(private readonly target: EventTarget)"))
    swap("constructor(private readonly target: EventTarget)", 'constructor(private readonly target: import("@threenative/core").RendererDomElement)');
  if (file.fileName.endsWith("/scenes/Play.ts") && file.text.includes('const transformMode = "matrix" as const;')) {
    swap('const transformMode = "matrix" as const;', 'const transformMode: string = "matrix";');
    for (const m of file.text.matchAll(/mode: "matrix"(?: \| "translation")?|mode: "translation"/g))
      edits.push([m.index, m.index + m[0].length, "mode: string"]);
  }
  // PositionalAudio and Audio in a game are the player's own voice class.
  if (file.text.includes('from "three"') && /\b(PositionalAudio|Audio)\b/.test(file.text) && file.text.includes("AudioBus")) {
    for (const m of file.text.matchAll(/import type \{([^}]*)\} from "three";\n?/g)) {
      const names = m[1].split(",").map(x => x.trim()).filter(Boolean);
      if (!names.some(n => n === "PositionalAudio" || n === "Audio")) continue;
      const keep = names.filter(n => n !== "PositionalAudio" && n !== "Audio");
      const added = "Audio as PositionalAudio";
      const replacement = `${keep.length ? `import type { ${keep.join(", ")} } from "three";\n` : ""}import type { ${added} } from "player-audio";\n`;
      edits.push([m.index, m.index + m[0].length, replacement]);
    }
  }
  if (file.text.includes("as { position: Vector3; lookAt: (target: Vector3) => void }"))
    swap("ctx.camera as { position: Vector3; lookAt: (target: Vector3) => void }", "ctx.camera as import(\"three\").PerspectiveCamera");
  if (file.fileName.endsWith("/scenes/Cave.ts") && file.text.includes("this.#sun?.shadow.map != null")) {
    swap("if (!this.#postApplied && this.#sun?.shadow.map != null) {\n        this.#postApplied = true;\n        setupCavePost(frame.renderer, frame.scene, camera, this.#sun);\n      }",
      "if (!this.#postApplied) {\n        const sun = this.#sun;\n        if (sun !== undefined) {\n          this.#postApplied = true;\n          setupCavePost(frame.renderer, frame.scene, camera, sun);\n        }\n      }");
  }
  if (file.fileName.endsWith("/render/townMaterials.ts")) {
    for (const m of file.text.matchAll(/mapNode\.value/g))
      edits.push([m.index, m.index + m[0].length, "mapNode"]);
  }
  const importHead = file.text.slice(0, file.text.indexOf("\nfunction") >>> 0);
  if (file.fileName.endsWith("/render/loading.ts") && !file.text.includes("function meshFor") && importHead.includes("MeshBasicMaterial") && importHead.includes("PlaneGeometry") && file.text.includes("new Mesh(")) {
    for (const m of file.text.matchAll(/new Mesh\((\s*)new PlaneGeometry\(/g))
      edits.push([m.index, m.index + m[0].length, `new Mesh<PlaneGeometry, MeshBasicMaterial>(${m[1]}new PlaneGeometry(`]);
  }
  for (const m of file.text.matchAll(/new URLSearchParams\(location\.search\)/g))
    edits.push([m.index, m.index + m[0].length, 'new URLSearchParams("")']);
  if (file.fileName.endsWith("/networking.ts") && file.text.includes("await fetch(")) {
    swap("async function issueCredential", 'declare function nativeFetch(input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<{ readonly ok: boolean; readonly status: number; text(): Promise<string>; json(): Promise<unknown> }>;\nasync function issueCredential');
    for (const m of file.text.matchAll(/await fetch\(/g))
      edits.push([m.index, m.index + m[0].length, "await nativeFetch("]);
  }
  if (file.fileName.endsWith("/scenes/Play.ts") && file.text.includes("this.#networking.enter(ctx.state)")) {
    swap("this.#networking.enter(ctx.state);", "this.#networking.enter({ flush: () => ctx.state.flush(), getState: () => ctx.state.getState(), set: (patch: Partial<GameState>) => ctx.state.set(patch) });");
    swap("this.#networking.update(frameCtx.state,", "this.#networking.update({ flush: () => frameCtx.state.flush(), getState: () => frameCtx.state.getState(), set: (patch: Partial<GameState>) => frameCtx.state.set(patch) },");
  }
  if (file.fileName.endsWith("/render/furnishings.ts") && file.text.includes("furnishings.userData.animateFires =")) {
    edits.push([0, 0, 'export let lumenAnimateFires: ((time: number, camera?: Object3D) => void) | undefined = undefined;\nexport let lumenStepCloth: ((dt: number) => number) | undefined = undefined;\n']);
    for (const m of file.text.matchAll(/furnishings\.userData\.(animateFires|stepCloth) =/g))
      edits.push([m.index, m.index + m[0].length, m[1] === "animateFires" ? "lumenAnimateFires =" : "lumenStepCloth ="]);
  }
  if (file.text.includes("furnishings.userData.animateFires as")) {
    swap('  createFurnishings,\n} from "../render/furnishings.js";', '  createFurnishings,\n  lumenAnimateFires,\n  lumenStepCloth,\n} from "../render/furnishings.js";');
    const a = file.text.indexOf("    const animateFires = furnishings.userData.animateFires as");
    const aEnd = file.text.indexOf(";", a);
    if (a >= 0 && aEnd > a) edits.push([a, aEnd + 1, "    const animateFires = lumenAnimateFires;"]);
    swap("    const stepCloth = furnishings.userData.stepCloth as ((dt: number) => number) | undefined;", "    const stepCloth = lumenStepCloth;");
  }
  if (file.text.includes("new CubeTexture(faces)")) {
    for (const m of file.text.matchAll(/new CubeTexture\(faces\)/g))
      edits.push([m.index, m.index + m[0].length, "new CubeTexture()"]);
  }
  if (file.fileName.endsWith("/render/postprocessing.ts") && file.text.includes("environment.apply(renderer, scene, camera, sun)")) {
    swap("environment.apply(renderer, scene, camera, sun);", "environment.apply(renderer, scene, camera, { godraysLight: sun });");
    for (const m of file.text.matchAll(/^[ \t]*godraysBlur:[^\n]*\n/gm))
      edits.push([m.index, m.index + m[0].length, ""]);
    const dropStart = file.text.indexOf("    ssgiDisabledReason:");
    const dropMark = file.text.indexOf('"device lacks rg11b10ufloat-renderable"', dropStart);
    if (dropStart >= 0 && dropMark > dropStart) {
      const dropEnd = file.text.indexOf(",\n", dropMark);
      if (dropEnd > dropMark) edits.push([dropStart, dropEnd + 2, ""]);
    }
  }
  if (file.fileName.endsWith("/render/loading.ts") && file.text.includes("typeof context.ellipse")) {
    swap("    typeof context.ellipse !== \"function\" ||\n", "");
    swap(`    context.ellipse(
      roll * canvas.width,
      rollY * canvas.height,
      10 + rollY * 42,
      4 + roll * 17,
      roll * Math.PI,
      0,
      Math.PI * 2,
    );`, "    context.arc(roll * canvas.width, rollY * canvas.height, 10 + rollY * 42, 0, Math.PI * 2);");
  }
  if (file.fileName.endsWith("/render/postprocessing.ts") && file.text.includes("sun.shadow.map != null")) {
    for (const m of file.text.matchAll(/sun\.shadow\.map != null/g))
      edits.push([m.index, m.index + m[0].length, "true"]);
  }
  if (file.fileName.endsWith("/render/curtain.ts") && file.text.includes("new Mesh(new BoxGeometry(4.8, 3.4, 0.2), material)")) {
    swap("new Mesh(new BoxGeometry(4.8, 3.4, 0.2), material)", "new Mesh<BoxGeometry, MeshBasicNodeMaterial>(new BoxGeometry(4.8, 3.4, 0.2), material)");
  }
  if (file.fileName.endsWith("/render/lighting.ts") && file.text.includes("sun.shadow.autoUpdate = false;")) {
    swap("  sun.shadow.autoUpdate = false;\n  sun.shadow.needsUpdate = true;\n", "");
  }
  if (file.fileName.endsWith("/render/surfaces.ts") && file.text.includes("RingGeometry).parameters.outerRadius")) {
    const fn = /function ringRadius\(geometry: BufferGeometry\): number \| undefined \{[\s\S]*?\n\}/.exec(file.text);
    if (fn) edits.push([fn.index, fn.index + fn[0].length, `function ringRadius(geometry: BufferGeometry): number | undefined {
  if (geometry.type !== "RingGeometry") return undefined;
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (box === null) return undefined;
  return Math.max(-box.min.x, box.max.x, -box.min.y, box.max.y);
}`]);
  }
  if (file.fileName.endsWith("/scenes/Boot.ts") && file.text.includes("isSheltered(rig.position)")) {
    swap("isSheltered(rig.position)", "isSheltered({ x: rig.position.x, y: rig.position.y, z: rig.position.z })");
    swap("stepChase(chase, ui.loading.ready ? step : 0, rig.position)", "stepChase(chase, ui.loading.ready ? step : 0, { x: rig.position.x, y: rig.position.y, z: rig.position.z })");
  }
  if (file.fileName.endsWith("/render/camera.ts") && file.text.includes("get shakePeak()")) {
    const start = file.text.indexOf("  return {\n    shake,\n    get shakePeak() {");
    if (start >= 0) {
      const end = file.text.indexOf("  };\n}", start);
      if (end < 0) throw new Error("TN_SCRIPTW_SHAKE_CAMERA");
      const body = file.text.slice(start, end + "  };\n}".length);
      const updated = body
        .replace("  return {\n    shake,\n    get shakePeak() {\n      return shakePeak;\n    },", "  const rig: ICameraRig = {\n    shake,\n    shakePeak: 0,")
        .replace("      shakePeak = Math.max(shakePeak, offset.position.length());", "      shakePeak = Math.max(shakePeak, offset.position.length());\n      rig.shakePeak = shakePeak;")
        .replace("  };\n}", "  };\n  return rig;\n}");
      edits.push([start, start + body.length, updated]);
      swap("readonly shakePeak: number;", "shakePeak: number;");
    }
  }
  for (const m of file.text.matchAll(/type AtmosphereLike = \{[\s\S]*?\n\};/g))
    edits.push([m.index, m.index + m[0].length, 'type AtmosphereLike = import("@threenative/core").Atmosphere;']);
  // Native geometry has no discrete LOD chains, so the base geometry is the mesh's own.
  for (const m of file.text.matchAll(/baseGeometryOf\((\w+)\)/g))
    edits.push([m.index, m.index + m[0].length, `${m[1]}.geometry`]);
  // Scriptw cannot compare a union material directly.
  if (file.fileName.endsWith("/scenes/Play.ts") && file.text.includes("if (object.material === barkWind)")) {
    swap("if (object.material === barkWind)", 'if (barkWind !== undefined && (object.material as import("three").Material) === barkWind)');
  }
  // The generated template copies core's newer render chain locally; Scriptw's native
  // WorldEnvironment implements the supported subset under the same name.
  for (const m of file.text.matchAll(/from "(\.[^"]*\/)?worldenvironment\.js"/gi))
    edits.push([m.index, m.index + m[0].length, 'from "@threenative/core"']);
  // A mutable uniform holds the Vector object, not a shader node, so .value.set stays live.
  const uniformVec2 = /\.?uniform\(vec2\(([^()]*)\)\)/g;
  const vec2Matches=[...file.text.matchAll(uniformVec2)];
  if (vec2Matches.length) {
    edits.push([0,0,'import { Vector2 as TnUniformVec2 } from "three";\n']);
    for (const m of vec2Matches) edits.push([m.index,m.index+m[0].length,`uniform(new TnUniformVec2(${m[1]}))`]);
  }
  const uniformVec3 = /\.?uniform\(vec3\(([^()]*)\)\)/g;
  const vec3Matches=[...file.text.matchAll(uniformVec3)];
  if (vec3Matches.length) {
    edits.push([0,0,'import { Vector3 as TnUniformVec3 } from "three";\n']);
    for (const m of vec3Matches) edits.push([m.index,m.index+m[0].length,`uniform(new TnUniformVec3(${m[1]}))`]);
  }
  // Scriptw records snapshot accessors and reject a data-property getter; keep the live value as a method.
  if(file.fileName.endsWith("/world.ts")) swap("readonly autopilot: boolean;", "autopilot(): boolean;");
  if(file.fileName.endsWith("/scenes/Play.ts") && file.text.includes("get autopilot()")) {
    swap("get autopilot() {", "autopilot() {");
    swap("else bus.playAt(buffer, at,", "else bus.playAt(buffer, at!,");
  }
  if(file.fileName.endsWith("/entities/Ship.ts") || file.fileName.endsWith("/entities/Weapons.ts")) {
    for(const m of file.text.matchAll(/\bw\.autopilot\b(?!\()/g))
      edits.push([m.index,m.index+m[0].length,"w.autopilot()"]);
  }
  if(file.fileName.endsWith("/entities/Ship.ts"))
    swap("get stick(): Readonly<Vector2>", "get stick(): Vector2");
  if(file.fileName.endsWith("/render/environmentSampling.ts"))
    swap("quad.render(raw);", "raw.render(quad.mesh, quad.camera);");
  if(file.fileName.endsWith("/render/ambientDust.ts")) {
    swap("export function createAmbientDust(add: <T extends InstancedMesh>(mesh: T) => T): IAmbientDust",
      "export function createAmbientDust(add: (mesh: InstancedMesh) => InstancedMesh): IAmbientDust");
    swap("  add: <T extends InstancedMesh>(mesh: T) => T,", "  add: (mesh: InstancedMesh) => InstancedMesh,");
  }
  if(file.fileName.endsWith("/render/shotFx.ts")) {
    swap("readonly ringOpacity: { value: number };", 'readonly ringOpacity: import("three/webgpu").UniformNode<"float", number>;');
    swap("readonly shellOpacity: { value: number };", 'readonly shellOpacity: import("three/webgpu").UniformNode<"float", number>;');
  }
  if(file.fileName.endsWith("/render/railCamera.ts") && file.text.includes("...this.cockpitState")) {
    swap(
      `    return {\n      position: this.camera.position.toArray(),\n      cockpit: this.cockpit,\n      ...this.cockpitState,\n      setback: this.#setback,\n      shaking: this.#shake.active,\n    };`,
      `    const out: Record<string, unknown> = {\n      position: this.camera.position.toArray(),\n      cockpit: this.cockpit,\n    };\n    for (const [k, v] of Object.entries(this.cockpitState)) out[k] = v;\n    out.setback = this.#setback;\n    out.shaking = this.#shake.active;\n    return out;`,
    );
  }
  if(file.fileName.endsWith("/render/fx.ts")) {
    swap("readonly mesh: Mesh<RingGeometry, MeshBasicNodeMaterial>;", "readonly mesh: Mesh;");
    swap("const mesh = ctx.add(new Mesh(ringGeometry, material));",
      "const mesh: Mesh = new Mesh(ringGeometry, material);\n    ctx.add(mesh as import(\"three\").Object3D);");
    swap("r.mesh.material.dispose();", "(r.mesh.material as MeshBasicNodeMaterial).dispose();");
  }
  if(file.fileName.endsWith("/render/cockpitLook.ts")) {
    swap("const own: Array<{ dispose(): void }> = [];", 'const own: Array<import("three").Texture | import("three").Material | import("three").BufferGeometry> = [];');
    swap("const FINISH: Record<string, IFinish> =", "const FINISH: Record<string, IFinish | undefined> =");
    swap("const base = m.userData.lookBase as { color: Color; normal: number };", "const base = m.userData.lookBase as { roughness: number; normal: number; color: Color };");
  }
  if(file.fileName.endsWith("/render/rockScatter.ts")) {
    swap("return [];", "return [] as IBatch[];");
    swap("const pick = <T>(...xs: T[]): T => xs[Math.floor(rnd() * xs.length)] as T;",
      "function pick<T>(...xs: T[]): T { return xs[Math.floor(rnd() * xs.length)] as T; }");
  }
  if(file.fileName.endsWith("/entities/Wingmen.ts")) {
    swap("hit(m: IWingman, damage: number): void {", "hit(m: IMember, damage: number): void {");
    swap("const mem = m as IMember;", "const mem = m;");
  }
  if(file.text.includes("hitMesh.userData.breakable = prop;")){
    swap("export class BreakableField {",'export class BreakableField { private owners=new Map<import("three").Object3D,Prop>();');
    swap("hitMesh.userData.breakable = prop;","this.owners.set(hitMesh,prop);");
    swap("struck.userData.breakable as Prop | undefined","this.owners.get(struck)");
    swap("dispose(): void {","dispose(): void {this.owners.clear();");
  }
  if(file.text.includes("type DecalMesh = Mesh<BufferGeometry, MeshBasicMaterial>"))
    swap("new Mesh(this.#geometry, material.clone())","new Mesh<BufferGeometry,MeshBasicMaterial>(this.#geometry, material.clone())");
  // The full-resolution environment is the source's native fallback.
  if(file.text.includes("function environmentOf(sky: Texture)") && file.text.includes("sky.image as CanvasImageSource")){
    const start=file.text.indexOf("if (typeof OffscreenCanvas");
    const end=file.text.indexOf("return environment;",start);
    if(start>=0 && end>=0)edits.push([start,end+"return environment;".length,"return sky;"]);
  }
  // Scriptw does not implement JS prototype replacement. Reject overrides
  // before resolving the default shader-hook identity checks statically.
  const hookCode=file.text
    .replace(/\/\*[\s\S]*?\*\//g,m=>" ".repeat(m.length))
    .replace(/\/\/[^\n]*/g,m=>" ".repeat(m.length));
  if (/\b(?:onBeforeCompile|customProgramCacheKey)\b/.test(hookCode)) {
    const check=/\b\w+\.(onBeforeCompile|customProgramCacheKey) !== Material\.prototype\.\1\b/g;
    if (/\b(?:onBeforeCompile|customProgramCacheKey)\b/.test(hookCode.replace(check,"")))
      throw new Error("TN_SCRIPTW_CUSTOM_MATERIAL_HOOK "+file.fileName);
    for(const m of file.text.matchAll(check)) edits.push([m.index,m.index+m[0].length,"false"]);
  }
  // The native material has no wireframe raster mode; keep the surface solid.
  for(const m of file.text.matchAll(/^[ \t]*\w+\.wireframe\s*=\s*true;\n/gm))
    edits.push([m.index,m.index+m[0].length,""]);
  // Keep class identity through record iteration. Only named material
  // members belong in the palette map, which also has factory functions.
  if(file.text.includes("byMaterial.set(value as Material,")){
    const palette=file.statements.flatMap(s=>s.declarationList?.declarations??[]).find(d=>d.name.getText()==="PALETTE_SURFACES")?.initializer;
    if(!palette || !ts.isObjectLiteralExpression(palette)) throw new Error("TN_SCRIPTW_PALETTE");
    const start=file.text.indexOf("const members = palette as Record");
    const end=file.text.indexOf("for (const mesh of meshes)",start);
    if(start<0 || end<0)throw new Error("TN_SCRIPTW_PALETTE_LAYOUT");
    swap("palette: object",'palette: import("./render/townMaterials.js").TownMaterials');
    edits.push([start,end,palette.properties.map(p=>`byMaterial.set(palette.${p.name.getText()},PALETTE_SURFACES["${p.name.getText()}"]);`).join("\n")]);
  }
  // Optional access still indexes a non-nullable Scriptw record. Ask the
  // native geometry whether the attribute exists before fetching it.
  for(const m of file.text.matchAll(/\b(\w+)\.attributes\.(\w+)\?\.array \?\? \[\]/g)){
    const [,g,name]=m;
    edits.push([m.index,m.index+m[0].length,`(${g}.hasAttribute("${name}")?${g}.getAttribute("${name}").array:new Float32Array(0))`]);
  }

  stageMeshBaseTraversal(file,edits);
  // A scenario placeholder is an Object3D. Scriptw checks a structural read of
  // it field by field and fails on the transform, so read it by class.
  const placeholders=[...file.text.matchAll(/ctx\.entities\.get<\{\s*readonly isObject3D\?: boolean;[^}]*\}>\(("[\w-]+")\)/g)];
  if (placeholders.length) edits.push([0,0,'import { Object3D as TnPlaceholder } from "three";\n']);
  for (const m of placeholders)
    edits.push([m.index,m.index+m[0].length,
      `(ctx.entities.get(${m[1]}) instanceof TnPlaceholder ? (ctx.entities.get(${m[1]}) as TnPlaceholder) : undefined)`]);
  // The player's renderer info is a typed record, which a structural union cannot hold.
  for (const m of file.text.matchAll(/ctx\.renderer\.info as\s*\|\s*\{ render\?: \{ drawCalls\?: number; triangles\?: number \} \}\s*\|\s*undefined/g))
    edits.push([m.index,m.index+m[0].length,"ctx.renderer.info"]);
  if(file.text.includes("buildWoodlandFloor(ctx.assets, vale)")){
    swap("buildWoodlandFloor(ctx.assets, vale)", "buildWoodlandFloor({model:(path:string)=>ctx.assets.model<{scene:import('three').Object3D}>(path)},vale)");
    swap("warmUnculled(ctx, grass)", "warmUnculled({beforeRender:(fn:()=>void)=>{ctx.beforeRender(fn);}},grass)");
    swap("rig.yaw,", "rig.yaw(),");
  }
  if(file.fileName.endsWith("/render/camera.ts") && file.text.includes("get yaw(): number")){
    swap("readonly yaw: number;", "yaw(): number;");
    swap("get yaw(): number", "yaw(): number");
  }
  if(file.fileName.endsWith("/render/foliage.ts") && file.text.includes("const cluster = (head: number)")){
    swap("g.attributes.uv !== undefined",'g.hasAttribute("uv")');
    for(const m of file.text.matchAll(/g\.attributes\.normal === undefined/g))edits.push([m.index,m.index+m[0].length,'!g.hasAttribute("normal")']);
    swap("Array.from({ length: 5 }, (_, i) => {","Array.from({ length: 5 }, (_, i): [BufferGeometry,number][] => {");
    swap("] as const;\n      }).flat(),","];\n      }).flat(),");
  }
  if(file.text.includes("color as colorNode") && file.text.includes("colorNode(new Color(color))")) {
    swap("type Mesh,", "Mesh,");
    swap("type MeshStandardMaterial,", "MeshStandardMaterial,");
    swap("String(color)", "String(new Color(color).getHex())");
    swap("if (!(object as Mesh).isMesh) return;", "if (!(object instanceof Mesh)) return;");
    swap("[(object as Mesh).material].flat()", "[object.material]");
    swap("const plain = material as MeshStandardMaterial | null;", "if(!(material instanceof MeshStandardMaterial))continue; const plain = material;");
    edits.push([0,0,'function linearColour(c:Color){return vec3(c.r,c.g,c.b); }\n']);
    const start=file.text.indexOf("colorNode(new Color(color))");
    edits.push([start,start+"colorNode".length,"linearColour"]);
  }
  // Scriptw records snapshot getters. Preserve live camera state and draw counts.
  if (file.fileName.endsWith("/render/camera.ts") && file.text.includes("interface ICameraRig")) {
    swap("readonly heading: number;", "heading(): number;");
    swap("readonly manual: boolean;", "manual(): boolean;");
    swap("get heading()", "heading()");
    swap("get manual()", "manual()");
    swap("input: ICameraInput", 'input: import("@threenative/core").InputMap');
  }
  if (file.fileName.endsWith("/render/rain.ts")) {
    swap("readonly instanceCount: number;", "instanceCount(): number;");
    swap("get instanceCount()", "instanceCount()");
  }
  if (file.fileName.endsWith("/scenes/Boot.ts") && file.text.includes("createCameraRig(")) {
    for(const match of file.text.matchAll(/\b(?:rig\.(?:manual|heading)|rain\.instanceCount)\b/g))
      edits.push([match.index,match.index+match[0].length,match[0]+"()"]);
  }
  if (file.fileName.endsWith("/render/postprocessing.ts") && file.text.includes("interface IStormPost")) {
    swap("OutputRenderer & IRendererSurface", "OutputRenderer");
    swap("function stormStage(): ChainStage", "function stormStage()");
    swap('get applied(): IStormPost["applied"] {\n      return applied;\n    },',"applied,");
  }
  if (file.fileName.endsWith("/render/lightning.ts"))
    swap(": String(v);", ': "[object Object]";');
  if (file.fileName.endsWith("/render/ocean.ts") && file.text.includes("function cascadeAt(")) {
    for(const found of file.text.matchAll(/\bNode<"(?:float|vec[234])">/g))
      edits.push([found.index,found.index+found[0].length,'import("three").TslNode']);
  }
  if (file.fileName.endsWith("/scenes/Sailing.ts"))
    swap("followSun(sun, ship.visual.position);", "const sunTarget=ship.visual.position; followSun(sun,{x:sunTarget.x,y:sunTarget.y,z:sunTarget.z});");
  if (file.fileName.endsWith("/scenes/Boot.ts") && file.text.includes("loadShipModel(ctx.assets)")) {
    const options=file.text.match(/override async load\(ctx: \{[\s\S]+?\}\): Promise<void>/);
    if(options)swap(options[0],'override async load(ctx: import("@threenative/core").ICtx): Promise<void>');
    swap('ctx: Parameters<Sailing["enter"]>[0]', 'ctx: import("@threenative/core").ICtx');
  }
  if (file.fileName.endsWith("/render/props.ts"))
    swap('assets: {\n  model<T>(path: string): Promise<T>;\n}', 'assets: import("player-context").Assets');
  if (file.fileName.endsWith("/render/sky.ts"))
    swap('loadSky(assets: { texture(path: string): Promise<Texture> })', 'loadSky(assets: import("player-context").Assets)');
  if (file.fileName.endsWith("/render/sky.ts")) {
    swap("scene.backgroundRotation = new Euler(0, SKY_YAW, 0);", "scene.backgroundRotation.x=0; scene.backgroundRotation.y=SKY_YAW; scene.backgroundRotation.z=0;");
    swap("scene.environmentRotation = new Euler(0, SKY_YAW, 0);", "scene.environmentRotation.x=0; scene.environmentRotation.y=SKY_YAW; scene.environmentRotation.z=0;");
  }
  if (file.fileName.endsWith("/render/props.ts"))
    swap("const mesh = child as Partial<Mesh> & { readonly isMesh?: boolean };\n    if (mesh.isMesh !== true) return;",
      "if (!(child instanceof Mesh)) return; const mesh = child;");
  if (file.fileName.endsWith("/render/ocean.ts"))
    swap("mirror: ISeaMirror,", 'mirror: import("@threenative/core").WaterSurface3D,');
  if (file.fileName.endsWith("/scenes/ocean-readiness.ts")) {
    swap('Pick<ICtx, "beforeRender" | "startup">', 'ICtx');
    swap('Pick<SpectralOcean, "process" | "sampleHeight">', 'SpectralOcean');
  }
  if(file.fileName.endsWith("/audio/storm.ts")) {
    const ramp=/const param = voice.gain.gain;[\s\S]*?else voice.setVolume\(target\);/.exec(file.text);
    if(ramp)swap(ramp[0],"voice.setVolume(target,tau);");
  }
  // Scriptw separates class handles from structural records. Project coordinates
  // read this step, but delegate suspension and rescue methods to the live car.
  if (file.fileName.endsWith("/scenes/Race.ts") && file.text.includes("sector.rescue(car)")) {
    edits.push([0,0,'function followXZ(v:import("three").Vector3){return {x:v.x,z:v.z};}\n']);
    swap("heading: car.forward }, 0)", "heading: followXZ(car.forward) }, 0)");
    swap("heading: car.travelDirection,", "heading: followXZ(car.travelDirection),");
    swap("sector.rescue(car)", "sector.rescue({mesh:car.mesh,body:{teleport:(p,yaw)=>car.body.teleport(p,yaw)},setHeading:h=>car.setHeading(h)})");
  }
  if (file.fileName.endsWith("/entities/RacingCar.ts")) {
    swap("this.drive(move, handbrake, kick)", "this.drive({x:move.x,y:move.y}, handbrake, kick)");
    swap("body.applyForce(this.#push)", "body.applyForce({x:this.#push.x,y:this.#push.y,z:this.#push.z})");
  }
  if (file.fileName.endsWith("/entities/CarBody.ts"))
    swap("this.#mount.settle(this.body)", "this.#mount.settle({steering:this.body.steering,wheelRotation:i=>this.body.wheelRotation(i),wheelSuspensionLength:i=>this.body.wheelSuspensionLength(i)})");
  if (file.fileName.endsWith("/track/rescue.ts"))
    swap("target.body.teleport(position,", "target.body.teleport({x:position.x,y:position.y,z:position.z},");
  // Native builds carry no import.meta.env. Match the production (non-development) branch.
  swap("(import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV === true","false");
  if(file.fileName.endsWith("/render/materials.ts") && file.text.includes("color: ColorRepresentation")) {
    for(const match of file.text.matchAll(/String\(color\)/g))
      edits.push([match.index,match.index+match[0].length,'typeof color==="object"?"[object Object]":String(color)']);
  }
  if(file.fileName.endsWith("/render/surface.ts")) swap("loadSurfaces(assets: TextureLoader)",'loadSurfaces(assets: import("player-context").Assets)');
  if(file.fileName.endsWith("/render/water.ts")) swap("swell: ISwell",'swell: import("@threenative/core").WaveField');
  // Keep the captured values live. The native record representation snapshots a getter.
  if(file.fileName.endsWith("/render/camera.ts") && file.text.includes("interface IOrbitCamera")){
    swap("readonly yaw: number;","yaw(): number;");
    swap("get yaw()", "yaw()");
    swap("debug(): Record<string, unknown>;","debug(): {closest:number;cuts:number;distance:number;elevation:number;peakElevation:number;pulledIn:boolean;tilt:number;yaw:number};");
  }
  if(file.fileName.endsWith("/level/Course.ts") && file.text.includes("get audit()")){
    swap("readonly audit:","audit():");
    swap('let audit: ICourse["audit"]','let audit: ReturnType<ICourse["audit"]>');
    swap("get audit()","audit()");
  }
  if(file.fileName.endsWith("/scenes/Play.ts")){
    swap("() => course.audit }","() => course.audit() }");
    swap("orbit.yaw,","orbit.yaw(),");
  }
  if(file.fileName.endsWith("/render/foliage.ts")){
    swap("readonly drawn: number;","drawn(): number;");
    swap("get drawn()","drawn()");
  }
  if(file.fileName.endsWith("/render/castle.ts"))
    swap("...(sails.children as Mesh[])","...sails.children.map(child=>child as Mesh)");
  // Some surfaces (grass, birch) have an albedo but intentionally no normal map.
  if(file.fileName.endsWith("/render/surface.ts")) swap("const normal = s.normal[name];","const normal = name in s.normal ? s.normal[name] : undefined;");
  // An assertion would downcast every bone and group before the suit check.
  if (file.fileName.endsWith("/entities/HeroRig.ts") && file.text.includes("const skinned = object as SkinnedMesh;")) {
    swap("type SkinnedMesh,", "SkinnedMesh,");
    swap("const skinned = object as SkinnedMesh;", "if (!(object instanceof SkinnedMesh)) return; const skinned = object;");
  }
  // Scriptw cannot represent an intersection that extends a class via Object.assign.
  // Store the same mesh on the live pad before publishing it to the registry.
  if (file.fileName.endsWith("/entities/LaunchPad.ts"))
    swap("export class LaunchPad {", 'export class LaunchPad {\n  mesh!: import("three").Group;');
  if (file.fileName.endsWith("/world.ts") && file.text.includes("const pad = new LaunchPad("))
    swap("return ctx.entities.add(spec.id, Object.assign(pad, { mesh }));",
      "pad.mesh = mesh; return ctx.entities.add(spec.id, pad);");
  // Keep the station tuple as the sole iterable. The empty branch has type never[].
  if (file.fileName.endsWith("/scenes/Play.ts"))
    swap("for (const name of UNDER_PLAYTEST ? STATION_NAMES : [])",
      "if (UNDER_PLAYTEST) for (const name of STATION_NAMES)");
  if(file.fileName.endsWith("/render/temporalDetailStage.ts")) {
    edits.push([0,0,`type DetailChain = { velocityNode?: TextureNode };
interface IDetailStage {
  name:string; before?:string; after?:string;
  available:(chain:DetailChain)=>true|string;
  build:(input:TextureNode, chain:DetailChain)=>TextureNode;
  dispose?:()=>void;
}\n`]);
    swap('Pick<OutputRenderer, "kind" | "raw">','OutputRenderer');
    swap('const info = (renderer.raw as { info?: object }).info;', 'if (!("info" in renderer.raw)) return false; const info=renderer.raw.info; if (!info || typeof info !== "object") return false;');
    swap('[ChainStage, ChainStage]','IDetailStage[]');
    swap('NonNullable<ChainStage["available"]>', 'IDetailStage["available"]');
    for (const found of file.text.matchAll(/\bNode<"(?:vec4|uvec2)">/g)) edits.push([found.index,found.index+found[0].length,'TextureNode']);
  }
  // Math accepts a number[] spread. Read each coordinate of the fixed corner tuple.
  if(file.fileName.endsWith("/render/course.ts")){
    swap('Math.max(...cy) - Math.min(...cy)', 'Math.max(...Array.from(cy)) - Math.min(...Array.from(cy))');
    if (file.text.includes("for (const v of [a, b, d, b, e, d])"))
      swap("positions.push(...v);", "positions.push(v[0],v[1],v[2]);");
  }
  // Every counter key comes from BURSTS. The LLVM record layout cannot be
  // inferred from a spread of the runtime dictionary.
  if(file.fileName.endsWith("/scenes/Race.ts") && file.text.includes("...fired,")){
    const path=join(dirname(file.fileName),"../render/effects.ts");
    const effects=ts.createSourceFile(path,readFileSync(path,"utf8"),ts.ScriptTarget.Latest,true);
    let bursts=effects.statements.filter(ts.isVariableStatement).flatMap(s=>s.declarationList.declarations).find(d=>d.name.getText()==="BURSTS")?.initializer;
    while(bursts && (ts.isSatisfiesExpression(bursts)||ts.isAsExpression(bursts)))bursts=bursts.expression;
    if(bursts && ts.isObjectLiteralExpression(bursts) && bursts.properties.every(p=>ts.isPropertyAssignment(p) && ts.isIdentifier(p.name)))
      swap("...fired,",bursts.properties.map(p=>`${p.name.getText()}:fired[${JSON.stringify(p.name.text)}],`).join(""));
    swap('dt, camera.position);', 'dt, {x:camera.position.x,y:camera.position.y,z:camera.position.z});');
  }
}

// Scriptw gives each Mesh<G, M> specialization its own class: a cast to Mesh
// traps on a Group, and instanceof Mesh narrows to the default specialization,
// so a SkinnedMesh child traps too. A traversal tests the shared MeshBase and
// reads its meshMaterial and meshGeometry slots. The public Three check runs
// on Mesh first; finishMeshBaseTraversal then swaps in the generated MeshBase.
export const MESH_BASE_IMPORT='import { Mesh as TnMeshBase } from "three";';
export const MESH_SLOT="/*tn-mesh-slot*/";
function stageMeshBaseTraversal(file,edits) {
  const isTrue=(c,op)=>ts.isBinaryExpression(c) && c.operatorToken.kind===op &&
    c.right.kind===ts.SyntaxKind.TrueKeyword && ts.isPropertyAccessExpression(c.left) &&
    c.left.name.text==="isMesh" && ts.isIdentifier(c.left.expression);
  // A traversal may hand the mesh on: a Mesh-typed set or variable cannot hold a
  // MeshBase, so a name whose value escapes keeps instanceof Mesh.
  const retyped=file.text.includes("#bodyMeshes: Mesh[] = [];");
  const accepts=(callee)=>/\.(setFromObject|expandByObject)$/.test(callee) ||
    (retyped && ["ownMaterial","this.#bodyMeshes.push"].includes(callee));
  let based=false;
  function stageCallback(body) {
    const casts=[]; const tests=[]; const root=new Map(); const ranges=new Map(); const escaped=new Set();
    body.statements.forEach((statement,i)=>{
      const next=body.statements[i+1];
      const d=ts.isVariableStatement(statement) && statement.declarationList.declarations.length===1 &&
        statement.declarationList.declarations[0];
      const init=d?.initializer;
      if (!init || !ts.isAsExpression(init) || init.type.getText()!=="Mesh" || !ts.isIdentifier(init.expression) ||
          !ts.isIdentifier(d.name) || !next || !ts.isIfStatement(next)) return;
      const name=d.name.text; const c=next.expression;
      const exits=isTrue(c,ts.SyntaxKind.ExclamationEqualsEqualsToken) && ts.isReturnStatement(next.thenStatement);
      if ((!exits && !isTrue(c,ts.SyntaxKind.EqualsEqualsEqualsToken)) || c.left.expression.text!==name) return;
      casts.push({name,init,c,exits});
      root.set(name,name);
      ranges.set(name,exits ? null : [next.thenStatement.getStart(),next.thenStatement.end]);
    });
    (function find(node) {
      if (ts.isBinaryExpression(node) && node.operatorToken.kind===ts.SyntaxKind.InstanceOfKeyword &&
          ts.isIdentifier(node.left) && ts.isIdentifier(node.right) && node.right.text==="Mesh") {
        tests.push(node);
        if (!root.has(node.left.text)) root.set(node.left.text,node.left.text);
        if (!ranges.has(node.left.text)) ranges.set(node.left.text,null);
      }
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer &&
          ts.isIdentifier(node.initializer) && root.has(node.initializer.text)) {
        root.set(node.name.text,root.get(node.initializer.text));
        ranges.set(node.name.text,null);
      }
      ts.forEachChild(node,find);
    })(body);
    (function escapes(node) {
      if (ts.isIdentifier(node) && root.has(node.text)) {
        const p=node.parent;
        const kept=(ts.isPropertyAccessExpression(p) && p.expression===node && p.name.text!=="clone") ||
          (ts.isBinaryExpression(p) && p.operatorToken.kind===ts.SyntaxKind.InstanceOfKeyword && p.left===node) ||
          (ts.isVariableDeclaration(p) && (p.initializer===node || p.name===node)) ||
          (ts.isCallExpression(p) && p.arguments.includes(node) && accepts(p.expression.getText()));
        if (!kept) escaped.add(root.get(node.text));
      }
      ts.forEachChild(node,escapes);
    })(body);
    const base=(name)=>!escaped.has(root.get(name));
    const cls=(name)=>base(name) ? "TnMeshBase" : "Mesh";
    for (const {name,init,c,exits} of casts)
      edits.push([init.expression.end,init.end,""],
        [c.getStart(),c.end,exits ? `!(${name} instanceof ${cls(name)})` : `${name} instanceof ${cls(name)}`]);
    for (const test of tests) if (base(test.left.text)) edits.push([test.right.getStart(),test.right.end,"TnMeshBase"]);
    based ||= [...root.keys()].some(base);
    (function rename(node) {
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && root.has(node.expression.text) &&
          ["material","geometry"].includes(node.name.text)) {
        const name=node.expression.text; const range=ranges.get(name);
        const slot=node.name.text+(base(name) ? MESH_SLOT : "");
        // A child that is not a mesh has no material, which JavaScript reads as undefined.
        if (range && (node.getStart()<range[0] || node.end>range[1])) {
          // Cast the slot inside the test: Scriptw cannot convert the union after it.
          const cast=node.parent;
          const arms=ts.isAsExpression(cast) && ts.isUnionTypeNode(cast.type) &&
            cast.type.types.filter(t=>t.kind!==ts.SyntaxKind.UndefinedKeyword).map(t=>t.getText());
          const target=arms && arms.length<cast.type.types.length ? cast : node;
          const read=target===cast ? `(${name}.${slot} as ${arms.join(" | ")})` : `${name}.${slot}`;
          edits.push([target.getStart(),target.end,`(${name} instanceof ${cls(name)} ? ${read} : undefined)`]);
        }
        else if (base(name)) edits.push([node.name.end,node.name.end,MESH_SLOT]);
        return;
      }
      ts.forEachChild(node,rename);
    })(body);
  }
  (function visit(node) {
    const callback=ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text==="traverse" && node.arguments[0];
    if (callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) && ts.isBlock(callback.body))
      stageCallback(callback.body);
    else ts.forEachChild(node,visit);
  })(file);
  if (!based) return;
  edits.push([0,0,MESH_BASE_IMPORT+"\n"]);
  // A soldier's body list holds the SkinnedMesh children its traversal found.
  const swapAll=(from,to,find,replace,[type,retyped]=["",""])=>{
    const a=file.text.indexOf(from); const b=file.text.indexOf(to,a);
    if (a>=0 && b>a) edits.push([a,b,file.text.slice(a,b).replaceAll(find,replace).replace(type,retyped)]);
  };
  if (retyped) {
    swapAll("#bodyMeshes: Mesh[] = [];","\n","Mesh[]","TnMeshBase[]");
    swapAll("function ownMaterial(mesh: Mesh): void {","\n}\n","mesh.material","mesh.material"+MESH_SLOT,["mesh: Mesh","mesh: TnMeshBase"]);
    swapAll("this.#bodyMeshes.every((mesh) =>","materialOpacityFloor","mesh.material","mesh.material"+MESH_SLOT);
  }
}

function rewriteArrayMaterialChecks(code, path) {
  const sf = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true);
  const edits = [];
  const covered = new Set();
  const unparens = (n) => {
    let cur = n;
    while (cur && ts.isParenthesizedExpression(cur)) cur = cur.expression;
    return cur;
  };
  const isMaterialProp = (n, baseText) =>
    Boolean(n) &&
    ts.isPropertyAccessExpression(n) &&
    n.name.text === "material" &&
    (baseText === undefined || n.expression.getText(sf) === baseText);
  const isWriteTarget = (n) =>
    Boolean(n.parent) &&
    ts.isBinaryExpression(n.parent) &&
    n.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    n.parent.left === n;
  const swapMaterialReads = (root, baseText) => {
    (function walk(node) {
      if (isMaterialProp(node, baseText) && !isWriteTarget(node)) {
        const key = `${node.name.getStart(sf)}:${node.name.end}`;
        if (!covered.has(key)) {
          covered.add(key);
          edits.push([node.name.getStart(sf), node.name.end, "meshMaterial"]);
        }
        return;
      }
      ts.forEachChild(node, walk);
    })(root);
  };
  const isArrayMaterialCheck = (node) => {
    if (!ts.isCallExpression(node) || node.arguments.length !== 1) return null;
    const callee = node.expression;
    if (
      !ts.isPropertyAccessExpression(callee) ||
      !ts.isIdentifier(callee.expression) ||
      callee.expression.text !== "Array" ||
      callee.name.text !== "isArray"
    ) {
      return null;
    }
    const arg = unparens(node.arguments[0]);
    if (!isMaterialProp(arg)) return null;
    const baseText = arg.expression.getText(sf);
    if (!/^[A-Za-z_$][\w$.]*$/.test(baseText)) return null;
    return { arg, baseText };
  };
  (function visit(node) {
    const hit = isArrayMaterialCheck(node);
    if (hit) {
      const { arg, baseText } = hit;
      const parent = node.parent;
      if (ts.isConditionalExpression(parent) && parent.condition === node) {
        const whenTrue = unparens(parent.whenTrue);
        const whenFalse = unparens(parent.whenFalse);
        if (
          isMaterialProp(whenTrue, baseText) &&
          ts.isArrayLiteralExpression(whenFalse) &&
          whenFalse.elements.length === 1 &&
          isMaterialProp(unparens(whenFalse.elements[0]), baseText)
        ) {
          edits.push([parent.getStart(sf), parent.end, `${baseText}.materialSlots()`]);
          return;
        }
        if (
          ts.isElementAccessExpression(whenTrue) &&
          isMaterialProp(unparens(whenTrue.expression), baseText) &&
          whenTrue.argumentExpression.getText(sf) === "0" &&
          isMaterialProp(whenFalse, baseText)
        ) {
          edits.push([
            parent.getStart(sf),
            parent.end,
            `(${baseText}.materialSlots()[0] ?? ${baseText}.material)`,
          ]);
          return;
        }
        swapMaterialReads(arg, baseText);
        swapMaterialReads(parent.whenTrue, baseText);
        visit(parent.whenFalse);
        return;
      }
      swapMaterialReads(arg, baseText);
      if (
        ts.isBinaryExpression(parent) &&
        parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
        parent.left === node
      ) {
        swapMaterialReads(parent.right, baseText);
      } else if (ts.isIfStatement(parent) && parent.expression === node) {
        swapMaterialReads(parent.thenStatement, baseText);
      }
      return;
    }
    ts.forEachChild(node, visit);
  })(sf);
  if (!edits.length) return code;
  edits.sort((a, b) => b[0] - a[0]);
  let out = code;
  for (const [start, end, replacement] of edits) {
    out = out.slice(0, start) + replacement + out.slice(end);
  }
  return out;
}

export function finishMeshBaseTraversal(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;
    const path = join(entry.parentPath, entry.name);
    const code = readFileSync(path, "utf8");
    let next = code;
    if (next.startsWith(MESH_BASE_IMPORT) || next.includes(`\n${MESH_BASE_IMPORT}`)) {
      next = next
        .replace(MESH_BASE_IMPORT, 'import { MeshBase as TnMeshBase } from "three";')
        .replaceAll(`.material${MESH_SLOT}`, ".meshMaterial")
        .replaceAll(`.geometry${MESH_SLOT}`, ".meshGeometry");
    }
    if (next.includes("Array.isArray(") && next.includes(".material")) {
      next = rewriteArrayMaterialChecks(next, path);
    }
    if (
      next.includes("captureEnvironmentSnapshot(scene: Scene): IEnvironmentSourceSnapshot") &&
      next.includes("image: source?.image ?? null,")
    ) {
      next = next
        .replace(
          "readonly image: unknown;",
          'readonly image: { readonly canvas: ReturnType<Texture["canvasImage"]>; readonly pixels: ReturnType<Texture["pixelImage"]> | null } | null;',
        )
        .replace(
          "image: source?.image ?? null,",
          "image: source === null ? null : { canvas: source.canvasImage(), pixels: source.canvasImage() === null ? source.pixelImage() : null },",
        )
        .replace(
          "(source?.image ?? null) === snapshot.image",
          "(source === null ? snapshot.image === null : snapshot.image !== null && source.canvasImage() === snapshot.image.canvas && (source.canvasImage() !== null || source.pixelImage() === snapshot.image.pixels))",
        );
    }
    if (next !== code) writeFileSync(path, next);
  }
}
