// Specialize the typed scene hierarchy before LLVM lowering. Scriptw 0.5.1
// cannot extend generic classes or vary the return type of an override.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";

function parse(path) {
  return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
}

function edit(text, edits) {
  return edits
    .sort((a, b) => b[0] - a[0])
    .reduce((s, [a, b, v]) => s.slice(0, a) + v + s.slice(b), text);
}

function field(obj, key) {
  if (!ts.isObjectLiteralExpression(obj))
    throw new Error(`TN_PLAYER_CONFIG expected a literal containing ${key}`);
  const value = obj.properties.find((p) => p.name?.text === key)?.initializer;
  if (!value) throw new Error("TN_PLAYER_CONFIG " + key);
  return value;
}

// A module namespace has no runtime object in Scriptw. Inline a private helper's
// first parameter only when every call passes the same Three namespace.
function specializeNamespace(file, edits) {
  if (!file.text.includes("typeof ") || !file.text.includes("import * as")) return;
  const program = ts.createProgram([file.fileName], {noResolve:true,noLib:true,types:[]});
  const source = program.getSourceFile(file.fileName);
  const checker = program.getTypeChecker();
  const symbol = node => checker.getSymbolAtLocation(node);
  for (const fn of source.statements) {
    if (!ts.isFunctionDeclaration(fn) || !fn.name || !fn.body || fn.modifiers?.length) continue;
    const param = fn.parameters[0];
    if (!param?.type || !ts.isTypeQueryNode(param.type) || !ts.isIdentifier(param.name)) continue;
    const ref = param.type.exprName;
    const ns = symbol(ref)?.declarations?.[0];
    if (!ns || !ts.isNamespaceImport(ns) || ns.parent.parent.moduleSpecifier.text !== "three") continue;
    const changes = [[param.getStart(),fn.parameters[1]?.getStart() ?? param.end,""]];
    let safe = true;
    function visit(n) {
      if (ts.isIdentifier(n) && n!==fn.name && n.text===fn.name.text && symbol(n)===symbol(fn.name)) {
        const call=n.parent;
        if (!ts.isCallExpression(call) || call.expression!==n || !call.arguments.length ||
          symbol(call.arguments[0])!==symbol(ref)) safe=false;
        else changes.push([call.arguments[0].getStart(),call.arguments[1]?.getStart() ?? call.arguments[0].end,""]);
      }
      if (ts.isIdentifier(n) && n!==param.name && n.text===param.name.text && symbol(n)===symbol(param.name)) {
        if (!ts.isPropertyAccessExpression(n.parent) || n.parent.expression!==n ||
          checker.resolveName(ref.text,n,ts.SymbolFlags.Alias,false)!==symbol(ref)) safe=false;
        else changes.push([n.getStart(),n.end,ref.text]);
      }
      ts.forEachChild(n,visit);
    }
    visit(source);
    if(safe) edits.push(...changes);
  }
}

// A generic function cannot live in an LLVM field (SC2005). Specialize direct
// calls from the original builder's return type. A passed-around memo needs
// one concrete signature throughout the game, or we must refuse the build.
function nativeMemo(checker, node, name) {
  const fn = node.arguments[1];
  const build = checker.getTypeAtLocation(fn).getCallSignatures()[0];
  const result = build?.getReturnType();
  const record = result && checker.getAwaitedType(result);
  const fail = () => { throw new Error("TN_PLAYER_MEMO_TYPE " + node.getSourceFile().fileName + " " + node.getText()); };
  if (!record?.getProperties().length) fail();
  const fields = record.getProperties().map((field) => {
    const type = checker.getTypeOfSymbolAtLocation(field,fn).symbol?.name;
    if (!/^(?:Float32|Float64|Int8|Int16|Int32|Uint8|Uint8Clamped|Uint16|Uint32)Array$/.test(type)) fail();
    return JSON.stringify(field.name) + ":" + type;
  });
  const shape = "{" + fields.join(";") + "}";
  const value = result === record ? shape : "Promise<" + shape + ">";
  return `readonly ${name} = async (key:string, build:()=>${value}):Promise<${shape}> => {
    if (!key) throw new Error("TN_ASSET_MEMO_INVALID key");
    const data = ${result === record ? "" : "await "}build();
    console.info("TN_ASSET_MEMO native rebuild " + key);
    return data;
  };`;
}

function assetBuilders(entry, packages) {
  let program;
  const builders = new Map();
  function specialize(file, edits) {
    if (!/\b(memo|range|pick|Vector2|Vector3)\b/.test(file.text)) return;
    program ??= ts.createProgram([entry], {
      strict: true, skipLibCheck: true, target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
      paths: { three: [join(packages, "../node_modules/@types/three/index.d.ts")], "@threenative/core": [join(packages, "core/dist/index.d.ts")] },
    });
    const checker = program.getTypeChecker();
    const original = program.getSourceFile(file.fileName);
    if (!original) throw new Error("TN_PLAYER_MEMO_SOURCE " + file.fileName);
    const helpers = new Set();
    const projections = new Set();
    function readsCoordinatesOnly(fn,parameter) {
      if(!fn.body || !ts.isIdentifier(parameter.name))return false;
      function unsafe(node) {
        if(ts.isIdentifier(node) && node.text===parameter.name.text){
          const field=node.parent;
          if(!ts.isPropertyAccessExpression(field) || field.expression!==node)return true;
          // Only accept numeric operands. Writes or passing the object through
          // would change behaviour if the caller projected a copy.
          const op=field.parent;
          return !(ts.isBinaryExpression(op) && op.operatorToken.kind>=ts.SyntaxKind.FirstBinaryOperator &&
            op.operatorToken.kind<ts.SyntaxKind.FirstAssignment);
        }
        return ts.forEachChild(node,unsafe);
      }
      return !unsafe(fn.body);
    }
    function visit(node) {
      ts.forEachChild(node, visit);
      if (!ts.isCallExpression(node)) return;
      const callee = node.expression;
      // LLVM cannot pass a vector handle where a local function reads a
      // coordinate record. Only copy coordinates known to be read-only here.
      const declaration=checker.getResolvedSignature(node)?.declaration;
      if(declaration && !declaration.getSourceFile().isDeclarationFile && declaration.getSourceFile().fileName.includes("/src/")) {
        node.arguments.forEach((arg,i)=>{
          const type=declaration.parameters[i]?.type;
          if(!type||!ts.isTypeLiteralNode(type)||!type.members.length||!type.members.every(m=>
            ts.isPropertySignature(m)&&
            (m.modifiers?.some(t=>t.kind===ts.SyntaxKind.ReadonlyKeyword)||readsCoordinatesOnly(declaration,declaration.parameters[i]))&&
            m.type?.kind===ts.SyntaxKind.NumberKeyword&&/^[xyz]$/.test(m.name.getText())))return;
          const vector=checker.getTypeAtLocation(arg).symbol?.name;
          if(!["Vector2","Vector3"].includes(vector))return;
          const keys=type.members.map(m=>m.name.text);
          const helper="scriptw"+vector+keys.join("");
          projections.add("function "+helper+'(v:import("three").'+vector+'){return {'+keys.map(k=>k+":v."+k).join(",")+'};}');
          edits.push([arg.getStart(),arg.getStart(),helper+"("],[arg.end,arg.end,")"]);
        });
      }
      // Scriptw closures have no properties. Keep the same stream for method calls.
      if (ts.isPropertyAccessExpression(callee) && ["range","pick"].includes(callee.name.text) &&
          checker.getResolvedSignature(node)?.declaration?.parent?.name?.text === "IRandom") {
        const helper = callee.name.text === "range" ? "randomRange" : "randomPick";
        helpers.add(helper);
        edits.push([callee.getStart(),node.arguments.pos,helper+"("+callee.expression.getText()+","]);
        return;
      }
      const direct = ts.isPropertyAccessExpression(callee) && callee.name.text === "memo";
      if (!direct && !ts.isIdentifier(callee)) return;
      if (checker.getResolvedSignature(node)?.declaration?.parent?.name?.text !== "AssetMemo") return;
      const name = direct ? "memo" + builders.size : "memo";
      const code = nativeMemo(checker, node, name);
      if (builders.has(name) && builders.get(name) !== code)
        throw new Error("TN_PLAYER_MEMO_CONFLICT " + file.fileName);
      builders.set(name, code);
      if (direct) edits.push([callee.name.getStart(), callee.name.end, name]);
    }
    visit(original);
    if(projections.size) edits.push([0,0,[...projections].join("\n")+"\n"]);
    if (helpers.size) edits.push([0,0,'import {'+[...helpers].join(",")+'} from "player-random";\n']);
  }
  return { specialize, builders };
}

// Scriptw records cannot hold live accessors. Retain the kit's settings object
// and admission predicate on a class, as in the Platformer template.
function controlsClass(file) {
  if (!file.text.includes("get rimGain()")) return undefined;
  const fn = file.statements.find(s=>ts.isFunctionDeclaration(s) && s.name?.text==="createMaterialLighting");
  const controls = fn?.body?.statements.flatMap(s=>ts.isVariableStatement(s)?[...s.declarationList.declarations]:[])
    .find(d=>d.name.getText()==="controls" && d.type?.getText()==="IBacklightControls");
  if (!controls || !ts.isObjectLiteralExpression(controls.initializer)) return undefined;
  const props=controls.initializer.properties;
  const predicate=props.find(p=>ts.isGetAccessorDeclaration(p) && p.name.getText()==="fillAdmitted");
  if (!predicate) return undefined;
  const fields=props.filter(p=>ts.isGetAccessorDeclaration(p)||ts.isSetAccessorDeclaration(p))
    .map(p=>p===predicate?"get fillAdmitted():boolean{return this.admitted();}":p.getText()
      .replaceAll("settings.", "this.settings.").replace("(value)", "(value:number)")).join("\n");
  return [controls,`export class BacklightControls {
    constructor(readonly key:DirectionalLight,readonly scene:Scene,readonly camera:Camera,
      private readonly settings:ILightingConvention,private readonly admitted:()=>boolean){}
    get fillColor(){return this.settings.fillColor;}
    get fillDirection(){return this.settings.fillDirection;}
    ${fields}
  }`,predicate.body.getText()];
}

// Keep both accessors live across frames. A record conversion would snapshot them.
function stageTarget(enter, edits) {
  const target=enter.body.statements.filter(ts.isVariableStatement)
    .flatMap(s=>s.declarationList.declarations).find(d=>d.name.getText()==="target")?.initializer;
  if(!target || !ts.isObjectLiteralExpression(target) || target.properties.length!==4) return;
  const [dead,feet,position,hit]=target.properties;
  if(!ts.isGetAccessorDeclaration(dead) || !ts.isGetAccessorDeclaration(feet) ||
    !ts.isPropertyAssignment(position) || !ts.isPropertyAssignment(hit) ||
    target.properties.map(p=>p.name?.getText()).join()!=="dead,feetY,position,takeHit") return;
  const accessors=[dead,feet].map(g=>g.getText().replaceAll("player.", "this.player.")).join("\n");
  edits.push([0,0,`export class PlayerTarget {
            constructor(private readonly player:Player, readonly position:Vector3, readonly takeHit:(power:number)=>boolean){}
            ${accessors}
          }\n`],[target.getStart(),target.end,`new PlayerTarget(player,${position.initializer.getText()},${hit.initializer.getText()})`]);
}

function stageScene(file, assets) {
  const edits = [];
  specializeNamespace(file,edits);
  assets.specialize(file,edits);
  const sunShape="{ color: { setRGB(r: number, g: number, b: number): unknown } }";
  const slot=file.text.indexOf(sunShape);
  if (slot>=0 && file.text.includes("sunLight")) edits.push([slot,slot+sunShape.length,'import("three").DirectionalLight']);
  const live=controlsClass(file);
  if (live) {
    const [controls,definition,predicate]=live;
    edits.push([0,0,definition+"\n"],[controls.getStart(),controls.end,
      "controls = new BacklightControls(key,scene,camera,settings,()=>"+predicate+")"]);
  }
  if (file.text.includes("class GpuSkyNode extends Node")) {
    // Keep the Node base class. TSL expressions return its non-generic base.
    function specialize(node) {
      if (ts.isTypeReferenceNode(node) && node.typeName.getText()==="Node")
        edits.push([node.getStart(),node.end,'import("three").TslNode']);
      if (ts.isCallExpression(node) && ["viewDistanceSkyLight","bakeSkyRadiance","bakeCloudRadiance"].includes(node.expression.getText())) {
        const sun=node.arguments.find(a=>a.getText()==="sun");
        if (sun) edits.push([sun.getStart(),sun.end,"{x:sun.x,y:sun.y,z:sun.z}"]);
      }
      ts.forEachChild(node,specialize);
    }
    specialize(file);
  }
  // Both paths of the material restoration must have the same native type.
  const original="originalOf = new Map<Material, MeshStandardMaterial>()";
  const at=file.text.indexOf(original);
  if(at>=0) edits.push([at,at+original.length,"originalOf = new Map<Material, Material>()"]);
  for (const node of file.statements) {
    // Only the production collector injects this global. The standalone player uses
    // the actual adapter and any explicit tier supplied by the game.
    if (ts.isFunctionDeclaration(node) && node.name?.text === "setupPost") {
      for (const statement of node.body?.statements ?? []) {
        if (!ts.isVariableStatement(statement)) continue;
        for (const declaration of statement.declarationList.declarations) {
          const value = declaration.initializer;
          if (value?.getText() === "(globalThis as ProfileGlobals).__THREENATIVE_PROFILE__?.hostedSoftware === true")
            edits.push([value.getStart(), value.end, "false"]);
        }
      }
    }
    // ReadonlyMap values need one layout across the producer and consumer.
    if(ts.isInterfaceDeclaration(node) && node.name.text==="ITouchPointer" &&
        node.members.length===1 && node.members[0].name?.text==="position" && node.members[0].type?.getText()==="Vector2")
      edits.push([node.members.pos,node.members.pos,"readonly pointerType?: string;"]);
    if(ts.isInterfaceDeclaration(node) && node.name.text==="ISentryTarget" && file.fileName.endsWith("/entities/Sentry.ts"))
      edits.push([node.getStart(),node.end,'export type ISentryTarget = import("../scenes/Play.js").PlayerTarget;']);
    // A record conversion snapshots fillAdmitted. Keep the kit's live getter on its class.
    if(ts.isInterfaceDeclaration(node) && node.name.text==="IBacklightControls"){
      const lighting=join(dirname(file.fileName),"materialLighting.ts");
      if(existsSync(lighting) && (controlsClass(parse(lighting)) || parse(lighting).statements.some(s=>ts.isClassDeclaration(s) && s.name?.text==="BacklightControls")))
        edits.push([node.getStart(),node.end,'export type IBacklightControls = import("./materialLighting.js").BacklightControls;']);
    }
    // The generated Mesh constructor loses inference. Carry the loading factory's result type.
    if(ts.isFunctionDeclaration(node) && node.name?.text==="meshFor" && node.type?.getText()==="Mesh<PlaneGeometry, MeshBasicMaterial>"){
      const first=node.body?.statements[0];
      const mesh=first && ts.isVariableStatement(first) && first.declarationList.declarations[0]?.initializer;
      if(mesh && ts.isNewExpression(mesh) && mesh.expression.getText()==="Mesh" && !mesh.typeArguments)
        edits.push([mesh.expression.getStart(),mesh.expression.end,node.type.getText()]);
    }
    // Keep the concrete receiver. Lowering a class to a record loses bound methods (SC2002).
    if(ts.isFunctionDeclaration(node) && node.name?.text==="createLoadingScreen"){
      const host=node.parameters[0]?.type;
      if(host?.getText()==="ILoadingHost") edits.push([host.getStart(),host.end,'import("@threenative/core").ICtx']);
    }
    if (!ts.isClassDeclaration(node)) continue;
    const base = node.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)
      ?.types[0];
    if (base?.expression.getText() !== "Scene" || !base.typeArguments) continue;
    edits.push([base.expression.end, base.end, ""]);
    const enter = node.members.find((m) => m.name?.text === "enter");
    if (enter?.type && enter.body) {
      if (file.text.includes("new Sentry(")) stageTarget(enter,edits);
      if (enter.type.kind === ts.SyntaxKind.VoidKeyword) {
        edits.push([
          enter.type.getStart(),
          enter.type.end,
          'import("@threenative/core").SceneFrame | undefined',
        ]);
        edits.push([enter.body.end - 1, enter.body.end - 1, "\nreturn undefined;\n"]);
      } else if (
        ts.isTypeReferenceNode(enter.type) &&
        enter.type.typeName.getText() === "SceneFrame"
      )
        edits.push([enter.type.end, enter.type.end, " | undefined"]);
    }
  }
  return edit(file.text, edits);
}

// Follow a local type alias only when it names the engine physics context.
function physicsAlias(game, name) {
  const from = game.statements.find((s) =>
    s.importClause?.namedBindings?.elements?.some((item) => item.name.text === name));
  const path = from?.moduleSpecifier.text;
  if (!path?.startsWith("./")) return false;
  const module = parse(resolve(dirname(game.fileName), path.replace(/\.js$/, ".ts")));
  return module.statements.some((s) => ts.isTypeAliasDeclaration(s) &&
    s.name.text === name && s.type.getText() === "IPhysicsContext") &&
    module.statements.some((s) => s.moduleSpecifier?.text === "@threenative/physics" &&
      s.importClause?.namedBindings?.elements?.some((i) => i.name.text === "IPhysicsContext" && !i.propertyName));
}

export function nativeKit(out, entry, packages, lifecycle) {
  const game = parse(resolve(entry));
  const call = game.statements
    .filter(ts.isVariableStatement)
    .flatMap((s) => s.declarationList.declarations)
    .map((d) => d.initializer)
    .find(
      (c) =>
        c && ts.isCallExpression(c) && c.expression.getText() === "defineGame" && c.typeArguments,
    );
  if (!call) return { game: entry, core: lifecycle };
  const types = call.typeArguments.map((t) => t.getText()).join(",");
  const physics = types === "GameState,IPhysicsContext" ||
    (types.startsWith("GameState,") && physicsAlias(game, types.slice("GameState,".length)));
  if (!physics && types !== "GameState" && types !== "GameState,undefined")
    throw new Error(`TN_PLAYER_CONFIG ${entry} requires GameState with optional IPhysicsContext`);
  const config = call.arguments[0];
  const plugins = field(config, "plugins");
  if (
    !ts.isArrayLiteralExpression(plugins) ||
    plugins.elements.length !== (physics ? 2 : 1) ||
    plugins.elements.at(-1).expression?.getText() !== "playtest"
  )
    return { game: entry, core: lifecycle };
  const scenes = field(config, "scenes");
  const start = field(config, "start");
  const initial = field(scenes, start.text);
  const input = field(config, "input");
  const edits = [
    [call.expression.end, config.getStart(), "("],
    [
      plugins.parent.getStart(),
      plugins.end,
      (physics ? `physics:${plugins.elements[0].getText()},` : "") + `probe:${plugins.elements.at(-1).getText()}`,
    ],
    [
      scenes.getStart(),
      scenes.end,
      `[${scenes.properties.map((p) => `{name:${JSON.stringify(p.name.text)},create:()=>new ${p.initializer.getText()}(${JSON.stringify(p.name.text)})}`)}],initialState:${initial.getText()}.initialState`,
    ],
    [
      input.getStart(),
      input.end,
      `[${input.properties.map((p) => ts.isSpreadAssignment(p)
        ? `...Object.entries(${p.expression.getText()}).map(([name,binding])=>({name,binding}))`
        : `{name:${JSON.stringify(p.name.text)},binding:${p.initializer.getText()}}`)}]`,
    ],
  ];
  const source = dirname(game.fileName);
  const root = join(out, "kit");
  const dest = join(root, "src");
  mkdirSync(dest, { recursive: true });
  const assets = assetBuilders(game.fileName, packages);
  const visited = new Set();
  function stage(file) {
    if (visited.has(file.fileName)) return;
    visited.add(file.fileName);
    const target = join(dest, file.fileName.slice(source.length + 1));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file === game ? edit(game.text, edits) : stageScene(file, assets));
    for (const item of file.statements) {
      const path = item.moduleSpecifier?.text;
      if (!path?.startsWith(".")) continue;
      const child = resolve(dirname(file.fileName), path.replace(/\.js$/, ".ts"));
      if (child === resolve(source, "../threenative.config.ts")) {
        writeFileSync(join(root, "threenative.config.ts"), readFileSync(child));
      } else if (child.startsWith(source + "/") && !visited.has(child)) stage(parse(child));
    }
  }
  stage(game);
  const scriptw = parse(join(packages, "core/src/scriptw.ts"));
  const context = join(out,"context.ts");
  writeFileSync(context, 'import {decodeModel} from "./gen/bindings.js";\n' + scriptw.text.replace("class Assets {", "export class Assets {\nasync model<T>(path:string):Promise<T>{return decodeModel(await this.load(path)) as T;}\n" + [...assets.builders.values()].join("\n")));
  const scene = scriptw.statements.find((s) => s.name?.text === "Scene");
  const loop = parse(lifecycle);
  const stateImport = game.statements.find((node) =>
    node.importClause?.namedBindings?.elements?.some((item) => item.name.text === "GameState"));
  const stateModule = stateImport?.moduleSpecifier.text;
  if (!stateModule?.startsWith("./")) throw new Error("TN_PLAYER_CONFIG expected a local GameState import");
  const state = parse(join(dest, stateModule.replace(/\.js$/, ".ts"))).statements.find((s) => s.name?.text === "GameState");
  if (!state?.type || !ts.isTypeLiteralNode(state.type) || !state.type.members.length)
    throw new Error("TN_PLAYER_CONFIG expected a GameState record");
  const keys = state.type.members.map((m) => {
    if (!ts.isPropertySignature(m) || !ts.isIdentifier(m.name))
      throw new Error("TN_PLAYER_STATE " + m.getText());
    return m.name.text;
  });
  const core = join(out, "kit-runtime.ts");
  writeFileSync(
    core,
    [
      parse(join(packages, "core/src/playtest.ts")).statements.find((s) =>
        s.declarationList?.declarations[0].name.text === "PLAYTEST_RUNNER_EXPECTED_GLOBAL").getText(),
      readFileSync(new URL("kit-runtime.ts", import.meta.url), "utf8")
      .replace("./kit/src/state.js", "./kit/src/" + stateModule.slice(2))
      .replace("IPhysicsContext | undefined", physics ? "IPhysicsContext" : "undefined")
      .replace("game.physics?.physics", physics ? "game.physics.physics" : "undefined")
      .replace("physics?: PhysicsPlugin", physics ? "physics: PhysicsPlugin" : "physics?: PhysicsPlugin")
      .replace("PhysicsPlugin | undefined", physics ? "PhysicsPlugin" : "PhysicsPlugin | undefined")
      .replace(
        "/* apply patch */",
        keys
          .map(
            (k) =>
              `if(patch.${k}!==undefined && !Object.is(this.current.${k},patch.${k})){this.current.${k}=patch.${k};this.dirty=true;}`,
          )
          .join("\n"),
      ),
      scene
        .getText()
        .replace(
          "class Scene {",
          "class Scene { static readonly initialState: GameState | undefined = undefined;",
        ),
      ...loop.statements
        .filter((s) => ["enterScene", "runGame"].includes(s.name?.text))
        .map((s) => s.getText().replace("let pixels = render(ctx.scene, ctx.camera);",
          "let pixels = ctx.renderer.draw(ctx.scene, ctx.camera, render);")),
    ].join("\n"),
  );
  return { game: join(dest, "game.ts"), core, context };
}
