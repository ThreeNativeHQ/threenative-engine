import {stageControls} from "./starter.mjs";
import {stagePost} from "./post.mjs";
// Specialize the typed scene hierarchy before LLVM lowering. Scriptw 0.5.1
// cannot extend generic classes or vary the return type of an override.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
import {stageSnowSurface} from "./world.mjs";
import { stageFlight } from "./flight.mjs";
import { stageSceneExtras } from "./scene-extra.mjs";
import { MIDWAY_USER_DATA, midwayUserDataUsed, stageMidway, stagePlayerRead } from "./midway.mjs";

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
  let layouts;
  const builders = new Map();
  function specialize(file, edits) {
    if (!/\b(memo|range|pick|performance|toArray|Vector2|Vector3|implements|interface|InstancedBatch|Fn|Matrix4|Path|entries|state|position|order|Order)\b/.test(file.text)) return;
    program ??= ts.createProgram([entry], {
      strict: true, skipLibCheck: true, allowJs: true, target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
      paths: { three: [join(packages, "../node_modules/@types/three/index.d.ts")], "@threenative/core": [join(packages, "core/dist/index.d.ts")] },
    });
    const checker = program.getTypeChecker();
    const original = program.getSourceFile(file.fileName);
    if (!original) throw new Error("TN_PLAYER_MEMO_SOURCE " + file.fileName);
    const helpers = new Set();
    const concrete = new Set();
    // Resolve classes by symbol, so unrelated interfaces sharing a name stay separate.
    const declarationOf = node => {
      const symbol = checker.getSymbolAtLocation(node);
      return (symbol?.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol)?.declarations?.[0];
    };
    if (!layouts) {
      layouts = new Map();
      for (const file of program.getSourceFiles()) {
        if (file.isDeclarationFile || !file.fileName.startsWith(dirname(entry)+"/")) continue;
        for (const c of file.statements) {
          if (!ts.isClassDeclaration(c) || !c.name || c.typeParameters) continue;
          const clause = c.heritageClauses?.find(h => h.token === ts.SyntaxKind.ImplementsKeyword);
          if (clause?.types.length !== 1) continue;
          const d = declarationOf(clause.types[0].expression);
          if (!d || !ts.isInterfaceDeclaration(d) || d.typeParameters || d.heritageClauses ||
              !d.members.some(ts.isMethodSignature) || !d.getSourceFile().fileName.startsWith(dirname(entry)+"/")) continue;
          if (!layouts.has(d)) layouts.set(d, []);
          layouts.get(d).push(c);
        }
      }
      for (const [d, classes] of layouts) if (classes.length < 2 && !d.members.some(ts.isPropertySignature)) layouts.delete(d);
      // A readonly interface used for arrays of one concrete class needs to
      // preserve identity and live getters when a caller keeps a member.
      const concreteArrays = new Map();
      function findClasses(node) {
        if (ts.isCallExpression(node)) {
          const params=checker.getResolvedSignature(node)?.declaration?.parameters;
          node.arguments.forEach((arg,i)=>{
            const param=params?.[i];
            if (!param?.type || !ts.isTypeOperatorNode(param.type) || !ts.isArrayTypeNode(param.type.type)) return;
            const d=checker.getTypeAtLocation(param).getNumberIndexType()?.symbol?.declarations?.[0];
            if (!d || !ts.isInterfaceDeclaration(d) || d.typeParameters || d.heritageClauses || d.members.length<2 || layouts.has(d) ||
                !d.getSourceFile().fileName.startsWith(dirname(entry)+"/") ||
                !d.members.every(m=>ts.isPropertySignature(m)&&m.modifiers?.some(t=>t.kind===ts.SyntaxKind.ReadonlyKeyword))) return;
            const c=checker.getTypeAtLocation(arg).getNumberIndexType()?.symbol?.declarations?.[0];
            if (d===c) return;
            if (!concreteArrays.has(d)) concreteArrays.set(d,new Set());
            concreteArrays.get(d).add(c);
          });
        }
        ts.forEachChild(node,findClasses);
      }
      for (const file of program.getSourceFiles()) if (!file.isDeclarationFile && file.fileName.startsWith(dirname(entry)+"/")) findClasses(file);
      for (const [d,classes] of concreteArrays) {
        const [c]=classes;
        if(classes.size===1 && c && ts.isClassDeclaration(c) && c.name && !c.typeParameters &&
           c.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword) &&
           dirname(c.getSourceFile().fileName)===dirname(d.getSourceFile().fileName)) layouts.set(d,[c]);
      }
    }
    // Keep getters and method receivers live across heterogeneous array spreads.
    for (const s of original.statements) {
      const classes = layouts.get(s);
      if (classes) {
        const arms = classes.map(c => {
          const path = relative(dirname(file.fileName), c.getSourceFile().fileName).replace(/\.ts$/, ".js");
          return 'import("'+(path.startsWith(".")?"":"./")+path+'").'+c.name.text;
        });
        edits.push([s.getStart(),s.end,"export type "+s.name.text+" = "+arms.join(" | ")+";"]);
      }
      if (ts.isClassDeclaration(s)) for (const h of s.heritageClauses ?? []) {
        if (h.token !== ts.SyntaxKind.ImplementsKeyword || h.types.length !== 1 ||
            !layouts.get(declarationOf(h.types[0].expression))?.includes(s)) continue;
        edits.push([h.getStart(),h.end,""]);
        if (!s.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword)) edits.push([s.getStart(),s.getStart(),"export "]);
        // An optional interface method the class omits stays readable on the class union.
        const own = new Set(s.members.map(m=>m.name?.getText()));
        const absent = declarationOf(h.types[0].expression).members.filter(m=>ts.isMethodSignature(m) && m.questionToken && !own.has(m.name.getText()))
          .map(m=>`\n  readonly ${m.name.getText()}?: (${m.parameters.map(p=>p.getText()).join(", ")}) => ${m.type?.getText() ?? "void"} = undefined;`);
        if (absent.length) edits.push([s.members.pos,s.members.pos,absent.join("")]);
      }
    }
    const playerSource = /\/(sim\/battle|scenes\/Midway)\.ts$/.test(file.fileName);
    const projections = new Set();
    function readsCoordinatesOnly(fn,parameter,forwarded=false) {
      if(!fn.body || !ts.isIdentifier(parameter.name))return false;
      function unsafe(node) {
        if(ts.isIdentifier(node) && node.text===parameter.name.text){
          const field=node.parent;
          if (!forwarded && ts.isCallExpression(field) && ts.isIdentifier(field.expression)) {
            const callee=checker.getResolvedSignature(field)?.declaration;
            const next=callee?.parameters[field.arguments.indexOf(node)];
            if(next && callee.getSourceFile()===fn.getSourceFile() && readsCoordinatesOnly(callee,next,true))return false;
          }
          if(!ts.isPropertyAccessExpression(field) || field.expression!==node)return true;
          // Only accept numeric operands. Writes or passing the object through
          // would change behaviour if the caller projected a copy.
          const op=field.parent;
          if(ts.isCallExpression(op)&&op.expression.getText()==="Math.abs")return false;
          return !(ts.isBinaryExpression(op) && op.operatorToken.kind>=ts.SyntaxKind.FirstBinaryOperator &&
            op.operatorToken.kind<ts.SyntaxKind.FirstAssignment);
        }
        return ts.forEachChild(node,unsafe);
      }
      return !unsafe(fn.body);
    }
    function visit(node) {
      ts.forEachChild(node, visit);
      if (playerSource && ts.isPropertyAccessExpression(node)) stagePlayerRead(node,checker,edits);
      // A clock alias cannot carry the browser Performance object through Scriptw.
      // The player clock is monotonic in seconds. Preserve now()'s milliseconds.
      if(ts.isConditionalExpression(node) && node.getText()==='typeof performance === "undefined" ? Date : performance'){
        projections.add("declare function playerClock(): number;");
        edits.push([node.getStart(),node.end,"{ now: () => playerClock() * 1000 }"]);
      }
      // A fresh Vector3 passed as a Vector3Like field needs only its coordinates.
      if(ts.isNewExpression(node) && ts.isPropertyAssignment(node.parent) &&
         node.arguments?.length===3 && node.arguments.every(a=>!ts.isSpreadElement(a)) &&
         checker.getTypeAtLocation(node).symbol?.name==="Vector3" &&
         checker.getContextualType(node)?.symbol?.name==="Vector3Like"){
        edits.push([node.getStart(),node.arguments[0].getStart(),"{x:"],
          [node.arguments[1].getStart(),node.arguments[1].getStart(),"y:"],
          [node.arguments[2].getStart(),node.arguments[2].getStart(),"z:"],
          [node.end-1,node.end,"}"]);
      }
      // A Shape already is a Path. Retain its receiver when methods return this.
      if(ts.isUnionTypeNode(node) && ts.isParameter(node.parent) &&
         node.types.length===2 && node.types.map(t=>t.getText()).sort().join("|")==="Path|Shape" &&
         node.types.every(t=>checker.getTypeAtLocation(t).symbol?.declarations?.some(d=>
           d.getSourceFile().fileName.includes("/@types/three/"))))
        edits.push([node.getStart(),node.end,"Path"]);
      // Empty array callbacks lose their contextual element type in Scriptw.
      if(ts.isVariableDeclaration(node) && node.type && ts.isArrayTypeNode(node.type) &&
         ts.isArrayTypeNode(node.type.elementType) && node.initializer && ts.isCallExpression(node.initializer) &&
         ts.isPropertyAccessExpression(node.initializer.expression) && node.initializer.expression.name.text==="map") {
        const callback=node.initializer.arguments[0];
        if(callback && ts.isArrowFunction(callback) && !callback.type && !callback.parameters.length &&
           ts.isArrayLiteralExpression(callback.body) && !callback.body.elements.length)
          edits.push([callback.equalsGreaterThanToken.getStart(),callback.equalsGreaterThanToken.getStart(),": "+node.type.elementType.getText()+" "]);
      }
      // Explicit entry tuples already provide a concrete layout for a string table.
      if(ts.isAsExpression(node) && ts.isCallExpression(node.expression) &&
         node.expression.expression.getText()==="Object.entries" && ts.isArrayTypeNode(node.type) &&
         ts.isTupleTypeNode(node.type.elementType) && node.type.elementType.elements.length===2 &&
         node.type.elementType.elements[1].kind===ts.SyntaxKind.NumberKeyword) {
        const table=node.expression.arguments[0];
        if(table && checker.typeToString(checker.getTypeAtLocation(table),node).startsWith("Readonly<Record<"))
          edits.push([table.end,table.end," as Record<string,number>"]);
      }
      // A Pick of InputMap still needs the live receiver for each action.
      if (ts.isTypeReferenceNode(node) && node.typeName.getText()==="Pick" &&
          node.typeArguments?.[0].getText()==="InputMap" && ts.isParameter(node.parent))
        edits.push([node.getStart(),node.end,"InputMap"]);
      // A pooled discriminated record must keep one writable layout when reused.
      if (ts.isTypeAliasDeclaration(node) && node.name.text==="Order" && ts.isUnionTypeNode(node.type) &&
          node.type.types.every(t=>ts.isTypeLiteralNode(t) && t.members[0]?.name?.getText()==="kind") &&
          file.fileName.endsWith("/sim/types.ts")) {
        const kinds = node.type.types.map(t=>t.members[0].type.getText());
        edits.push([node.type.getStart(),node.type.end,'{kind:'+kinds.join("|")+';x?:number;z?:number;id?:number;phase?:"out"|"return"}']);
      }
      if (ts.isPropertyAccessExpression(node) && ["x","z","id"].includes(node.name.text) && file.fileName.includes("/sim/")) {
        const declaration=checker.getSymbolAtLocation(node.name)?.declarations?.[0]?.parent?.parent?.parent;
        if(declaration && ts.isTypeAliasDeclaration(declaration) && declaration.name.text==="Order" &&
          !(ts.isBinaryExpression(node.parent)&&node.parent.left===node&&ts.isAssignmentOperator(node.parent.operatorToken.kind)))
          edits.push([node.end,node.end,"!"]);
      }
      if (ts.isArrayLiteralExpression(node)) {
        const expected = checker.getContextualType(node);
        const shape = expected?.aliasSymbol?.declarations?.[0];
        // Scriptw has a single tuple width. Materialize a missing final
        // coordinate as undefined so the original destructuring default runs.
        if (shape && ts.isTypeAliasDeclaration(shape) && shape.getSourceFile() === original &&
            !shape.modifiers && ts.isTypeOperatorNode(shape.type) && ts.isTupleTypeNode(shape.type.type)) {
          const fields = shape.type.type.elements;
          const last = fields.at(-1);
          if (last?.questionToken && ts.isNamedTupleMember(last) && !fields.slice(0,-1).some(m=>m.questionToken)) {
            if (!concrete.has(shape)) {
              concrete.add(shape);
              edits.push([last.questionToken.getStart(),last.questionToken.end,""],[last.type.end,last.type.end," | undefined"]);
            }
            if (node.elements.length===fields.length-1) {
              const pos = node.elements.end;
              edits.push([pos,pos,node.elements.hasTrailingComma ? "undefined" : ",undefined"]);
            }
          }
        }
        if (node.elements.some(ts.isSpreadElement)) {
          const type = expected?.getNumberIndexType();
          if (layouts.has(type?.symbol?.declarations?.[0])) for (const spread of node.elements) {
            if (!ts.isSpreadElement(spread) || checker.getTypeAtLocation(spread.expression).getNumberIndexType()?.symbol === type.symbol) continue;
            edits.push([spread.expression.getStart(),spread.expression.getStart(),"("],
              [spread.end,spread.end,").map((item):"+checker.typeToString(type,node)+"=>item)"]);
          }
        }
      }
      if (ts.isReturnStatement(node) && node.expression && ts.isCallExpression(node.expression) &&
          ts.isPropertyAccessExpression(node.expression.expression) && node.expression.expression.name.text==="build" &&
          checker.getTypeAtLocation(node.expression.expression.expression).symbol?.name==="InstancedBatch") {
        const fn=node.parent.parent;
        if(ts.isFunctionDeclaration(fn)&&fn.type?.getText()==="Mesh | undefined" &&
           fn.body.statements.filter(ts.isReturnStatement).length===1)
          edits.push([fn.type.getStart(),fn.type.end,'import("three").InstancedMesh | undefined']);
      }
      if (!ts.isCallExpression(node)) return;
      const callee = node.expression;
      // The optional no-argument overload returns a number array, not the
      // union of all typed-array destinations accepted by the implementation.
      if(ts.isPropertyAccessExpression(callee) && callee.questionDotToken &&
         callee.name.text==="toArray" && !node.arguments.length &&
         checker.getNonNullableType(checker.getTypeAtLocation(callee.expression)).symbol?.name==="Vector3"){
        projections.add('function scriptwVector3Array(v:import("three").Vector3|null|undefined):number[]|undefined{return v==null?undefined:[v.x,v.y,v.z];}');
        edits.push([node.getStart(),node.getStart(),"scriptwVector3Array("],
          [callee.expression.end,node.end,")"]);
      }
      // Function inputs are carried in the shader argument array; a fixed tuple
      // has a different LLVM layout even when every value is a TSL node.
      if (ts.isIdentifier(callee) && callee.text==="Fn" && node.arguments.length===1) {
        const callback=node.arguments[0];
        const arg=ts.isArrowFunction(callback) && callback.parameters[0];
        if(arg && ts.isArrayBindingPattern(arg.name) && arg.type && ts.isTupleTypeNode(arg.type) &&
            arg.type.elements.every(t=>ts.isTypeReferenceNode(t)&&t.typeName.getText()==="Node"))
          edits.push([arg.type.getStart(),arg.type.end,'import("three/tsl").TslNode[]']);
      }
      // A spread of fixed numeric triples has six scalar arguments in the
      // tracer ABI. Evaluate each readonly tuple only at its original call.
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === "aim" &&
          node.arguments.length === 2 && node.arguments.every(arg => {
            if (!ts.isSpreadElement(arg) || !ts.isPropertyAccessExpression(arg.expression) ||
                !ts.isIdentifier(arg.expression.expression)) return false;
            const tuple = checker.getTypeAtLocation(arg.expression);
            return checker.isTupleType(tuple) && tuple.target.readonly &&
              tuple.target.fixedLength === 3 && tuple.target.minLength === 3;
          })) {
        for (const arg of node.arguments) {
          const tuple = arg.expression.getText();
          edits.push([arg.getStart(),arg.end,[0,1,2].map(i=>tuple+"["+i+"]").join(",")]);
        }
      }
      // LLVM cannot pass a vector handle where a local function reads a
      // coordinate record. Only copy coordinates known to be read-only here.
      const declaration=checker.getResolvedSignature(node)?.declaration;
      if(declaration && !declaration.getSourceFile().isDeclarationFile && declaration.getSourceFile().fileName.includes("/src/")) {
        node.arguments.forEach((arg,i)=>{
          const type=declaration.parameters[i]?.type;
          // Preserve the live game store receiver when passing a structural reader or writer.
          if (type && ts.isPropertyAccessExpression(arg) && ts.isIdentifier(arg.expression) && arg.name.text==="state") {
            const [reader,...rest]=checker.getTypeAtLocation(type).getProperties();
            const method=reader?.declarations?.[0];
            if (!rest.length && reader?.name==="getState" && method && ts.isMethodSignature(method) && !method.parameters.length)
              edits.push([arg.getStart(),arg.end,"{getState:()=>"+arg.getText()+".getState()}"]);
            if (!rest.length && reader?.name==="set" && method && ts.isMethodSignature(method) && method.parameters.length===1)
              edits.push([arg.getStart(),arg.end,"{set:(patch)=>"+arg.getText()+".set(patch)}"]);
          }
          const shape=type&&ts.isTypeReferenceNode(type)?declarationOf(type.typeName):type;
          if(!shape||!(ts.isTypeLiteralNode(shape)||ts.isInterfaceDeclaration(shape))||!shape.members.length||!shape.members.every(m=>
            ts.isPropertySignature(m)&&
            (m.modifiers?.some(t=>t.kind===ts.SyntaxKind.ReadonlyKeyword)||readsCoordinatesOnly(declaration,declaration.parameters[i]))&&
            m.type?.kind===ts.SyntaxKind.NumberKeyword&&/^[xyz]$/.test(m.name.getText())))return;
          const vector=checker.getTypeAtLocation(arg).symbol?.name;
          if(!["Vector2","Vector3"].includes(vector))return;
          const keys=shape.members.map(m=>m.name.text);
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

// Specialize structural parameters at the declaration. Copying coordinates
// would lose collision corrections and copying a mesh would lose its identity.
function stageHandles(file, edits) {
  for (const fn of file.statements) {
    if (ts.isInterfaceDeclaration(fn) && fn.name.text === "ITarget" &&
        fn.members.length === 1 && fn.members[0].getText() === "readonly mesh: Object3D;" &&
        existsSync(join(dirname(file.fileName),"Zombie.ts")) &&
        file.statements.some(s => ts.isClassDeclaration(s) && s.name?.text === "Survivor")) {
      edits.push([fn.getStart(),fn.end,'export type ITarget = import("./Zombie.js").Zombie;']);
    }
    if (!ts.isFunctionDeclaration(fn) || !fn.body) continue;
    const type = fn.parameters[0]?.type;
    if (!type) continue;
    const shape = type.getText();
    const name = fn.name?.text;
    if (name === "scatter" && fn.type?.getText() === "InstancedMesh" && fn.parameters[1]?.type?.getText() === "Material") {
      const material=fn.parameters[1].type;
      edits.push([material.getStart(),material.end,'import("three").Material']);
    }
    // Mutable x/z movement must write the live vector, including early returns.
    if ((name === "pushOutOfRocks" || (name === "groundMove" && fn.parameters.length===5 && fn.parameters[0].name.getText()==="velocity")) &&
        shape === "{ x: number; z: number }")
      edits.push([type.getStart(),type.end,'import("three").Vector3']);
    if (name === "dress" && shape === "{ traverse: (visit: (object: unknown) => void) => void }") {
      edits.push([type.getStart(),type.end,'import("three").Object3D']);
      // Narrow after the traversal reaches a skin. The root group is not a mesh.
      const cast = "const mesh = object as Mesh & { isSkinnedMesh?: boolean };";
      const pos = file.text.indexOf(cast, fn.body.getStart());
      if (pos >= 0 && pos < fn.body.end) edits.push(
        [0,0,'import {SkinnedMesh as PlayerSkin} from "three";\n'],
        [pos,pos+cast.length,"if (!(object instanceof PlayerSkin)) return; const mesh=object;"],
      );
    }
    if (name === "mark" && shape === "RingGeometry | PlaneGeometry")
      edits.push([type.getStart(),type.end,'import("three").BufferGeometry']);
  }
}

// A game types TSL values as three's Node<kind>, and every TSL call returns the player's one node class.
// A type-only Node import names that class (TslNodeOf); a value import still extends Node.
function stageNodeTypes(file, edits) {
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== "three/webgpu") continue;
    const clause = statement.importClause;
    if (!clause?.namedBindings || !ts.isNamedImports(clause.namedBindings)) continue;
    for (const element of clause.namedBindings.elements)
      if (element.name.text === "Node" && !element.propertyName && (element.isTypeOnly || clause.isTypeOnly))
        edits.push([element.name.getStart(file), element.name.end, "TslNodeOf as Node"]);
  }
}
function stageScene(file, assets, extra = []) {
  const edits = [...extra];
  stageNodeTypes(file,edits);
  specializeNamespace(file,edits);
  stageFlight(file,edits);
  stageSnowSurface(file,edits);
  stageSceneExtras(file,edits);
  stageMidway(file,edits);
  if (file.fileName.endsWith("/render/army.ts")) {
    const declaration=file.text.indexOf("let camera: Camera;");
    const quad=file.text.indexOf("const quad =");
    if (quad>=0 && declaration>quad) edits.push([declaration,declaration+19,""],[quad,quad,"let camera: Camera;\n  "]);
  }
  if (file.fileName.endsWith("/sim/production.ts")) {
    for(const m of file.text.matchAll(/e\.queue\.length -= 1;/g))
      edits.push([m.index,m.index+m[0].length,"e.queue.pop();"]);
  }
  // Fields cleared with the undefined sentinel are optional in the native
  // record. Copy the same declared fields directly to avoid dynamic indexing.
  if (file.fileName.endsWith("/sim/types.ts")) {
    const event=file.statements.find(s=>ts.isInterfaceDeclaration(s)&&s.name.text==="IGameEvent");
    const keys=file.statements.find(s=>s.declarationList?.declarations[0]?.name.getText()==="EVENT_FIELDS");
    if(event && keys) for (const field of event.members)
      if (!field.questionToken && keys.getText().includes('"'+field.name.text+'"')) edits.push([field.name.end,field.name.end,"?"]);
  }
  if (file.fileName.endsWith("/sim/game.ts")) {
    const empty = file.statements.find(s=>s.getText()==="const EMPTY = undefined as unknown as never;");
    if (empty) {
      const types=parse(join(dirname(file.fileName),"types.ts"));
      const keys=types.statements.find(s=>s.declarationList?.declarations[0]?.name.getText()==="EVENT_FIELDS");
      const game=file.statements.find(s=>ts.isClassDeclaration(s)&&s.name?.text==="Game");
      const emit=game?.members.find(m=>m.name?.getText()==="emit");
      const loop=emit?.body?.statements.find(s=>ts.isForStatement(s)&&s.getText().includes("payload[key] ?? EMPTY"));
      const fields=[...(keys?.getText()??"").matchAll(/"(\w+)"/g)].map(m=>m[1]);
      if (loop && fields.length) edits.push([empty.getStart(),empty.end,""],[loop.getStart(),loop.end,fields.map(k=>"slot."+k+"=payload."+k+";").join("\n")]);
    }
    const copy=file.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text==="copyOrder");
    if(copy?.body?.statements[0]?.getText().startsWith("const to = record as unknown as"))
      edits.push([copy.body.statements[0].getStart(),copy.body.statements[1].end,"const to = record; const from = next;"]);
  }
  stageHandles(file,edits);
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
  if (file.text.includes('import type { Node } from "three/webgpu"') ||
      file.text.includes("class GpuSkyNode extends Node") ||
      (file.text.includes("type Node") && file.text.includes("three/tsl") && file.text.includes("Node<")) ||
      (file.text.includes("births.toAttribute()") && file.text.includes("three/tsl"))) {
    // Each native offscreen draw already uses an isolated renderer. Only
    // the selected target is shared across the sky's nested quad passes.
    const reset = /RendererUtils\.resetRendererState\(\s*renderer,\s*RendererUtils\.saveRendererState\(renderer\),?\s*\)/.exec(file.text);
    const restore = "RendererUtils.restoreRendererState(renderer, state)";
    const end = file.text.indexOf(restore);
    if (reset && end>=0) edits.push([reset.index,reset.index+reset[0].length,"renderer.getRenderTarget()"],
      [end,end+restore.length,"renderer.setRenderTarget(state)"]);
    // Keep the Node base class. TSL expressions return its non-generic base.
    function specialize(node) {
      if (ts.isTypeReferenceNode(node) && node.typeName.getText()==="Node" && !edits.some(([start,end])=>start<=node.getStart()&&node.end<=end))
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
    // A literal table's values may have different optional fields. Give
    // Scriptw the declared common layout for lookup by key or Object.values.
    if (ts.isVariableStatement(node)) for(const entry of node.declarationList.declarations) {
      const value=entry.initializer;
      if (!value || !ts.isSatisfiesExpression(value) || !ts.isAsExpression(value.expression) ||
          value.expression.type.getText()!=="const" || !ts.isObjectLiteralExpression(value.expression.expression) ||
          !ts.isTypeReferenceNode(value.type) || value.type.typeName.getText()!=="Record" ||
          !file.text.includes("Object.values("+entry.name.getText()+")")) continue;
      edits.push([entry.name.end,entry.name.end,": "+value.type.getText()],
        [value.expression.expression.end,value.end,""]);
    }
    // Scriptw gives Partial<Record<K, V>> a slot per key, and converting an
    // Object.fromEntries map with fewer keys aborts. A keyed table reads undefined.
    if (ts.isVariableStatement(node)) for(const entry of node.declarationList.declarations) {
      const type=entry.type;
      if (!type || !ts.isTypeReferenceNode(type) || type.typeName.getText()!=="Partial") continue;
      const record=type.typeArguments?.[0];
      if (!record || !ts.isTypeReferenceNode(record) || record.typeName.getText()!=="Record" ||
          !file.text.includes(entry.name.getText()+" = Object.fromEntries(")) continue;
      edits.push([type.getStart(),type.end,`{ [key: string]: ${record.typeArguments[1].getText()} | undefined }`]);
    }
    // Only the production collector injects this global. The standalone player uses
    // the actual adapter and any explicit tier supplied by the game.
    if (ts.isFunctionDeclaration(node) && (node.name?.text === "setupPost" || node.name?.text === "postTier")) {
      for (const statement of node.body?.statements ?? []) {
        if (!ts.isVariableStatement(statement)) continue;
        for (const declaration of statement.declarationList.declarations) {
          const value = declaration.initializer;
          if (value?.getText() === "(globalThis as ProfileGlobals).__THREENATIVE_PROFILE__?.hostedSoftware === true")
            edits.push([value.getStart(), value.end, "false"]);
        }
      }
    }
    // The native binding takes range coordinates through the Three API.
    if (ts.isFunctionDeclaration(node) && node.parameters[0]?.type?.getText()==="BufferAttribute") {
      const call = node.body?.statements.find(s=>s.getText()==="attribute.updateRanges.push(range);");
      if (call) edits.push([call.getStart(),call.end,"attribute.addUpdateRange(range.start,range.count);"]);
    }
    // ReadonlyMap values need one layout across the producer and consumer.
    if (ts.isInterfaceDeclaration(node) && node.name.text==="ITouchPointerEdge" &&
        node.members.map(m=>m.name?.getText()).join(",")==="pointerType,position,type")
      edits.push([node.getStart(),node.end,'type ITouchPointerEdge = import("@threenative/core").IRawInputPointerEdge;']);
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
      if(host && /LoadingHost$/.test(host.getText())) edits.push([host.getStart(),host.end,'import("@threenative/core").ICtx']);
    }
    if (!ts.isClassDeclaration(node)) continue;
    // A debug record can be spread into the next probe. Keep its inferred
    // fields instead of asking LLVM to spread an unknown dictionary.
    for (const method of node.members) {
      if (!ts.isMethodDeclaration(method) || method.name.getText()!=="debug" ||
          method.type?.getText()!=="Record<string, unknown>" || !method.body) continue;
      const last=method.body.statements.at(-1);
      if(last && ts.isReturnStatement(last) && last.expression && ts.isObjectLiteralExpression(last.expression))
        edits.push([method.type.pos-1,method.type.end,""]);
    }
    const base = node.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)
      ?.types[0];
    if (base?.expression.getText() !== "Scene" || !base.typeArguments) continue;
    edits.push([base.expression.end, base.end, ""]);
    // The lifecycle awaits every load. Give synchronous scene overrides the
    // promise signature of the native base without delaying their body.
    const load = node.members.find((m) => ts.isMethodDeclaration(m) && m.name.getText() === "load");
    if (load?.body && load.type?.kind === ts.SyntaxKind.VoidKeyword) {
      edits.push([load.name.getStart(), load.name.getStart(), "async "], [load.type.getStart(), load.type.end, "Promise<void>"]);
    }
    const enter = node.members.find((m) => m.name?.text === "enter");
    if (enter?.type && enter.body) {
      if (file.text.includes("new Sentry(")) stageTarget(enter,edits);
      if (enter.type.kind === ts.SyntaxKind.VoidKeyword || enter.type.kind === ts.SyntaxKind.UndefinedKeyword) {
        edits.push([
          enter.type.getStart(),
          enter.type.end,
          'import("@threenative/core").SceneFrame | undefined',
        ]);
        if (enter.type.kind === ts.SyntaxKind.VoidKeyword) edits.push([enter.body.end - 1, enter.body.end - 1, "\nreturn undefined;\n"]);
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
  const postPath = join(dirname(entry), "render/postprocessing.ts");
  const adaptiveTier = existsSync(postPath) && readFileSync(postPath,"utf8").includes("get tier(): QualityTier");
  const call = game.statements
    .filter(ts.isVariableStatement)
    .flatMap((s) => s.declarationList.declarations)
    .map((d) => d.initializer)
    .find(
      (c) =>
        c && ts.isCallExpression(c) && c.expression.getText() === "defineGame" && c.typeArguments,
    );
  if (!call) return { game: entry, core: lifecycle };
  const typeArgs = call.typeArguments.map((t) => t.getText().trim());
  const physics = typeArgs.length === 2 &&
    (typeArgs[1] === "IPhysicsContext" || physicsAlias(game, typeArgs[1]));
  if (typeArgs.length > 2 || (typeArgs.length === 2 && !physics && typeArgs[1] !== "undefined"))
    throw new Error(`TN_PLAYER_CONFIG ${entry} requires a state type with optional IPhysicsContext`);
  const config = call.arguments[0];
  const pluginsProp = config.properties.find((p) => p.name?.text === "plugins");
  const plugins = pluginsProp?.initializer;
  if (plugins && (!ts.isArrayLiteralExpression(plugins) ||
      plugins.elements.at(-1)?.expression?.getText() !== "playtest"))
    return { game: entry, core: lifecycle };
  const pluginElements = plugins ? plugins.elements : [];
  const extra = pluginElements.slice(physics ? 1 : 0,-1)
    .filter(c => !(ts.isCallExpression(c) && c.expression.getText() === "recast"));
  const replayIndex=extra.findIndex(c=>ts.isCallExpression(c) && c.expression.getText()==="replay");
  const recorder=replayIndex===-1?undefined:extra[replayIndex];
  const hooks=extra.filter(c=>c!==recorder);
  if(hooks.some(c=>!ts.isIdentifier(c)))throw new Error("TN_SCRIPTW_PLUGIN expected named hooks");
  const scenes = field(config, "scenes");
  const start = field(config, "start");
  const initial = ts.isConditionalExpression(start)
    ? `(${start.condition.getText()} ? ${field(scenes,start.whenTrue.text).getText()}.initialState : ${field(scenes,start.whenFalse.text).getText()}.initialState)`
    : `${field(scenes, start.text).getText()}.initialState`;
  const input = config.properties.find((p) => p.name?.text === "input");
  const edits = [
    [call.expression.end, config.getStart(), "("],
    ...(plugins ? [[
      pluginsProp.getStart(),
      plugins.end,
      (physics ? `physics:${pluginElements[0].getText()},` : "") + (recorder ? `recorder:${recorder.getText()},` : "") + (hooks.length?`hooks:[${hooks.map(c=>c.getText())}],`:"") + `probe:${pluginElements.at(-1).getText()}`,
    ]] : []),
    [
      scenes.getStart(),
      scenes.end,
      `[${scenes.properties.map((p) => `{name:${JSON.stringify(p.name.text)},create:()=>new ${p.initializer.getText()}(${JSON.stringify(p.name.text)})}`)}],initialState:${initial}`,
    ],
    ...(input ? (() => { const value = input.initializer ?? input; return [[
      value.getStart(),
      value.end,
      `[${value.properties.map((p) => ts.isSpreadAssignment(p)
        ? `...Object.entries(${p.expression.getText()}).map(([name,binding])=>({name,binding}))`
        : `{name:${JSON.stringify(p.name.text)},binding:${p.initializer.getText()}}`)}]`,
    ]]; })() : (() => {
      const tail = game.text.slice(0, config.getEnd() - 1).trimEnd();
      return [[config.getEnd() - 1, config.getEnd() - 1, `${tail.endsWith(",") ? "" : ","} input: [] `]];
    })()),
  ];
  const source = dirname(game.fileName);
  const root = join(out, "kit");
  const dest = join(root, "src");
  mkdirSync(dest, { recursive: true });
  const assets = assetBuilders(game.fileName, packages);
  let spells=false;
  let fields=false;
  let storage=false;
  let audio=false;let timers=false;
  let pointer=false;
  let threeExtras=false;
  const visited = new Set();
  function stage(file) {
    if (visited.has(file.fileName)) return;
    visited.add(file.fileName);
    if(/\b(GrassField3D|ScatterField3D)\b/.test(file.text))fields=true;
    const target = join(dest, file.fileName.slice(source.length + 1));
    mkdirSync(dirname(target), { recursive: true });
    if (/\.pointer\??\.on\(/.test(file.text)) pointer=true;
    let code=stageScene(file, assets, file === game ? edits : []);
    // A style import is Vite's, not the player's: the native shell has no CSS pipeline.
    code=code.replace(/^\s*import\s+["'][^"']+\.css["'];?\s*$/gm,"");
    // Vite build flags are baked into the bundle; the native player has no import.meta.env.
    code=code.replace(/\bimport\.meta\.env\.[A-Za-z_$][\w$]*/g, "false")
      .replace(/\bimport\.meta\.env\b/g, "({})");
    // The native GLTF loader reads prepared assets; configuring optional decoders is a no-op.
    code=code.replace(/\.set(?:MeshoptDecoder|DRACOLoader|KTX2Loader)\([^()]*\)/g,
      (match) => "." + match.slice(4).split("(")[0] + "()");
    // Native player facades for Three exports the engine does not put in the scriptw catalog.
    const nativeExtras = new Set(["TextureLoader", "AudioLoader", "MeshLambertNodeMaterial"]);
    if ([...nativeExtras].some((name) => code.includes(name))) {
      const sourceFile = ts.createSourceFile(target, code, ts.ScriptTarget.Latest, true);
      const importEdits = [];
      const moved = new Set();
      const changed = [];
      for (const statement of sourceFile.statements) {
        if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
        const moduleName = statement.moduleSpecifier.text;
        if (moduleName !== "three" && moduleName !== "three/webgpu") continue;
        const clause = statement.importClause;
        const named = clause?.namedBindings;
        if (!clause || !named) continue;
        if (ts.isNamespaceImport(named)) {
          const namespace = named.name.text;
          for (const exported of nativeExtras) {
            const re = new RegExp(`\\b${namespace}\\s*\\.\\s*${exported}\\b`, "g");
            let found = false;
            for (const match of code.matchAll(re)) {
              found = true;
              importEdits.push([match.index, match.index + match[0].length, `__tn_${exported}`]);
            }
            if (found) {
              moved.add(`${exported} as __tn_${exported}`);
              if (exported === "AudioLoader") audio = true;
              changed.push(exported);
            }
          }
          continue;
        }
        if (!ts.isNamedImports(named)) continue;
        const keep = [];
        const local = [];
        for (const element of named.elements) {
          const exported = element.propertyName?.text ?? element.name.text;
          if (nativeExtras.has(exported)) {
            moved.add(element.name.text === exported ? exported : `${exported} as ${element.name.text}`);
            if (exported === "AudioLoader") audio = true;
            local.push(element.name.text);
          } else keep.push(element.getText());
        }
        if (!local.length) continue;
        changed.push(...local);
        const parts = [];
        if (clause.name) parts.push(clause.name.text);
        if (keep.length) parts.push(`{ ${keep.join(", ")} }`);
        importEdits.push([
          statement.getStart(),
          statement.end,
          parts.length ? `import ${clause.isTypeOnly ? "type " : ""}${parts.join(", ")} from ${JSON.stringify(moduleName)};` : "",
        ]);
      }
      if (importEdits.length) {
        threeExtras = true;
        const rel = relative(dirname(target), join(dest, "native-three-extras.ts"))
          .replace(/\\/g, "/").replace(/\.ts$/, ".js");
        const specifier = rel.startsWith(".") ? rel : `./${rel}`;
        code = edit(code, importEdits) + `\nimport { ${[...moved].join(", ")} } from ${JSON.stringify(specifier)};\n`;
      }
    }
    if (code.includes("globalThis.localStorage")) {
      const access=[];
      function visit(n){
        if(ts.isPropertyAccessExpression(n) && n.getText()==="globalThis.localStorage")
          access.push([n.getStart(),n.end,"nativeStorage"]);
        ts.forEachChild(n,visit);
      }
      visit(ts.createSourceFile(target,code,ts.ScriptTarget.Latest,true));
      if(access.length) {
        storage=true;
        code='import {localStorage as nativeStorage} from "@threenative/backend";\n'+edit(code,access);
      }
    }
    if(file.statements.some(item=>item.moduleSpecifier?.text==="@threenative/core" && item.importClause?.namedBindings?.elements?.some(i=>(i.propertyName??i.name).text==="AudioBus"))) {
      audio=true;
      const imports=[];
      for(const item of ts.createSourceFile(target, code, ts.ScriptTarget.Latest,true).statements){
        if(item.moduleSpecifier?.text!=="three" || !item.importClause?.isTypeOnly)continue;
        const names=item.importClause.namedBindings?.elements;
        if(!names?.some(i=>i.name.text==="Audio"))continue;
        const rest=names.filter(i=>i.name.text!=="Audio").map(i=>i.getText());
        imports.push([item.getStart(),item.end,rest.length?'import type {'+rest.join(",")+'} from "three";':""]);
      }
      code='import type {Audio,AudioBuffer} from "player-audio";\n'+edit(code,imports);
    }
    // Web Audio's ambient AudioBuffer and AudioParam types name the player's audio classes.
    const ambient=["AudioBuffer","AudioParam"].filter(name=>new RegExp(`\\b${name}\\b`).test(code) &&
      !new RegExp(`(?:import[^;]*[{,\\s]${name}\\b[^;]*from|(?:class|interface|type)\\s+${name}\\b)`).test(code));
    if(ambient.length){
      audio=true;
      code=`import type {${ambient.join(",")}} from "player-audio";\n`+code;
    }
    if(/\.(?:after|tween)\s*\(/u.test(code))timers=true;
    if (file === game && !/\bexport\s+default\b/.test(code) &&
        /(?:const|let)\s+game\s*=\s*defineGame\b/.test(code))
      code += "\nexport default game;\n";
    writeFileSync(target,lowerSnow(file,stagePost(file,code,adaptiveTier)));
    for (const item of file.statements) {
      const path = item.moduleSpecifier?.text;
      if(path==="@threenative/core/spells") spells=true;
      if(file.text.includes("localStorage.") || path==="@threenative/backend") storage=true;
      if (!path?.startsWith(".")) continue;
      if (/\.(?:css|json|glb|png|jpe?g|webp|ktx2|wav|mp3|ogg)$/i.test(path)) continue;
      const tsChild = resolve(dirname(file.fileName), path.replace(/\.js$/, ".ts"));
      const child = existsSync(tsChild) ? tsChild : resolve(dirname(file.fileName), path);
      if (child === resolve(source, "../threenative.config.ts")) {
        writeFileSync(join(root, "threenative.config.ts"), readFileSync(child));
      } else if (child.startsWith(source + "/") && !visited.has(child)) stage(parse(child));
    }
  }
  stage(game);
  if (threeExtras) writeFileSync(join(dest, "native-three-extras.ts"), `import { Texture } from "three";
import { MeshStandardNodeMaterial } from "three/webgpu";
${audio ? 'import type { AudioBuffer } from "player-audio";\nimport { decodeAudio } from "player-audio";\n' : ""}
declare function playerLoad(path: Uint8Array): bigint;
declare function playerPoll(asset: bigint): number;
declare function playerCopy(asset: bigint, out: Uint8Array): boolean;
declare function playerDecodeImage(textureId: number, bytes: Uint8Array): number;
async function readAsset(path: string): Promise<Uint8Array> {
  const assetPath = path.startsWith("/") ? path.slice(1) : path;
  const asset = playerLoad(new TextEncoder().encode(assetPath));
  if (asset === 0n) throw new Error("TN_PLAYER_LOAD " + path);
  for (;;) {
    const size = playerPoll(asset);
    if (size < 0) throw new Error("TN_PLAYER_ASSET " + path);
    if (size > 0) {
      const out = new Uint8Array(size);
      if (!playerCopy(asset, out)) throw new Error("TN_PLAYER_COPY " + path);
      return out;
    }
    await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
  }
}
export class TextureLoader {
  private path = "";
  setPath(path: string): this { this.path = path; return this; }
  setCrossOrigin(): this { return this; }
  load(url: string, onLoad?: (texture: Texture) => void, _onProgress?: unknown, onError?: (error: unknown) => void): Texture {
    const texture = new Texture();
    void this.readInto(texture, this.path + url).then(() => { onLoad?.(texture); }, (error) => {
      if (onError) onError(error);
    });
    return texture;
  }
  async loadAsync(url: string): Promise<Texture> {
    const texture = new Texture();
    await this.readInto(texture, this.path + url);
    return texture;
  }
  private async readInto(texture: Texture, url: string): Promise<void> {
    const bytes = await readAsset(url);
    if (!playerDecodeImage(texture.handle.id, bytes)) {
      texture.dispose();
      throw new Error("TN_NATIVE_IMAGE_DECODE " + url);
    }
  }
}
${audio ? `export class AudioLoader {
  load(_url: string, _onLoad?: (buffer: AudioBuffer) => void, _onProgress?: unknown, _onError?: (error: unknown) => void): void {}
  async loadAsync(url: string): Promise<AudioBuffer> {
    const bytes = await readAsset(url);
    return decodeAudio(bytes, url);
  }
}
` : ""}export class MeshLambertNodeMaterial extends MeshStandardNodeMaterial {}
`);
  if (midwayUserDataUsed()) writeFileSync(join(dest, "midway-user-data.ts"), MIDWAY_USER_DATA);
  const scriptw = parse(join(packages, "core/src/scriptw.ts"));
  const context = join(out,"context.ts");
  const sound = audio ? `
      private pendingAudio=0;
      private decoded=new Map<string,AudioBuffer>();
      async audio(path:string):Promise<AudioBuffer> {
        const prior=this.decoded.get(path);
        if(prior!==undefined) return prior;
        this.pendingAudio++;
        try {
          const clip=decodeAudio(await this.load(path),path);
          this.decoded.set(path,clip);
          return clip;
        } finally { this.pendingAudio--; }
      }
      async waitAudio():Promise<void>{
        while(this.pendingAudio) await new Promise<void>((resolve)=>{setTimeout(resolve,0);});
      }
  ` : "";
  const imports='import {decodeModel} from "./gen/bindings.js";\n'+
    (audio ? 'import {AudioBuffer,decodeAudio} from "player-audio";\n' : "");
  writeFileSync(context, imports + scriptw.text.replace("class Assets {", "export class Assets {\n"+sound+"async model<T>(path:string):Promise<T>{return decodeModel(await this.load(path),path) as T;}\n" + [...assets.builders.values()].join("\n")));
  const scene = scriptw.statements.find((s) => s.name?.text === "Scene");
  const loop = parse(lifecycle);
  // Reuse core's portable transform history. The linked player has no JS
  // engine-hook discovery or debug profiler.
  const interpolation = parse(join(packages, "core/src/interpolation.ts"));
  const members = interpolation.statements.find(s => s.name?.text === "PhysicsInterpolation").members;
  const method = name => members.find(m => m.name?.getText() === name);
  const tick = name => method(name).body.statements.at(-1).expression.arguments.at(-1).body.getText();
  const draw = method("render").body.statements.at(-1);
  const loopBody = block => block.statements[0].expression.arguments.at(-1).body.getText();
  writeFileSync(join(out, "interpolation.ts"), [
    'import {Object3D,Quaternion,Vector3} from "three";',
    interpolation.statements.find(s=>s.name?.text==="ITransformHistory").getText(),
    "export class PhysicsInterpolation {",
    "constructor(readonly enabled:boolean){}",
    "readonly #objects = new Map<Object3D,ITransformHistory>();",
    ...["track","reset","clear"].map(name=>method(name).getText()
      .replace(/^.*(?:#membership|#owner|first engine-backed object).*$/gm, "")),
    "beginTick()"+tick("beginTick"),"endTick()"+tick("endTick"),
    "render(alpha:number, draw:()=>number):number {",
    method("render").body.statements[0].getText(),
    "if (!this.enabled || alpha === 1) return draw();",
    "const histories = [...this.#objects.values()];",
    "try {", loopBody(draw.tryBlock), "return draw(); } finally {",
    loopBody(draw.finallyBlock).replace("recompose(history.object);","history.object.updateMatrix();"),
    "} } }",
  ].join("\n"));
  const stateTypeName = typeArgs[0];
  const stateImport = game.statements.flatMap((node) => {
    const items = node.importClause?.namedBindings?.elements;
    if (!items || !node.moduleSpecifier?.text.startsWith("./")) return [];
    return items.filter((item) => item.name.text === stateTypeName).map((item) => ({node, item}));
  })[0];
  let stateModule = stateImport?.node.moduleSpecifier.text;
  let state;
  let localState;
  if (stateModule) {
    const importedName = stateImport.item.propertyName?.text ?? stateImport.item.name.text;
    state = parse(join(dest, stateModule.replace(/\.js$/, ".ts"))).statements
      .find((s) => s.name?.text === importedName);
  } else {
    localState = game.statements.find((s) => s.name?.text === stateTypeName &&
      (ts.isTypeAliasDeclaration(s) || ts.isInterfaceDeclaration(s)));
    if (localState) {
      stateModule = "./state.js";
      state = localState;
      const members = ts.isTypeAliasDeclaration(localState) && ts.isTypeLiteralNode(localState.type)
        ? localState.type.members
        : ts.isInterfaceDeclaration(localState) ? localState.members : undefined;
      if (!members?.length) throw new Error("TN_PLAYER_CONFIG expected a State record");
      writeFileSync(join(dest, "state.ts"),
        `export type GameState = {\n${members.map((m) => m.getText()).join("\n")}\n};\n`);
    }
  }
  if (!stateModule?.startsWith("./")) throw new Error("TN_PLAYER_CONFIG expected a local State type");
  if (!state) throw new Error("TN_PLAYER_CONFIG expected a State record");
  const stateMembers = ts.isTypeAliasDeclaration(state) && ts.isTypeLiteralNode(state.type)
    ? state.type.members
    : ts.isInterfaceDeclaration(state) ? state.members : undefined;
  if (!stateMembers?.length) throw new Error("TN_PLAYER_CONFIG expected a State record");
  const keys = stateMembers.map((m) => {
    if (!ts.isPropertySignature(m) || !ts.isIdentifier(m.name))
      throw new Error("TN_PLAYER_STATE " + m.getText());
    return m.name.text;
  });
  const replay = parse(join(packages, "core/src/replay.ts"));
  const wire = parse(join(packages,"core/src/replay-protocol.ts"));
  const version = readFileSync(join(packages, "core/src/version.ts"),"utf8");
  const rapier = readFileSync(new URL("physics.c", import.meta.url),"utf8")
    .match(/strcmp\(tn_physics_version\(\), "([^"]+)"/u)?.[1];
  if (!rapier) throw new Error("TN_PLAYER_REPLAY missing native Rapier version");
  const camera = parse(join(packages,"core/src/game-validate.ts"));
  const configTypes = parse(join(packages,"core/src/game.ts"));
  // Preserve the shared pointer dispatcher's hover, press, tap, drag and bubbling.
  if (pointer) writeFileSync(join(out,"pointer.ts"),
    readFileSync(join(packages,"core/src/pointer-events.ts"),"utf8")
      .replace("type Intersection, ", "type Camera, Raycaster, ")
      .replace('"./input.js"', '"player-context"')
      .replace('import type { IRaycastOptions, ScenePicker } from "./picking.js";', `
interface Intersection {object:Object3D;distance:number;point:Vector3;face:{normal:Vector3}|null}
interface IRaycastOptions {screen:Vector2; targets:Object3D[]}
`)
      .replace('Pick<ScenePicker, "raycastAll"> | IPointerEvents3DPicker', 'NativePicker')
      .replaceAll('this.#pointers.keys().next().value', '[...this.#pointers.keys()][0]') + `
export class NativePicker {
  private ray = new Raycaster();
  private ndc = new Vector2();
  private pointers = new Map<number, IPointerState>();
  constructor(readonly camera:Camera, readonly size:{width:number;height:number;aspect:number}) {}
  raycastAll(options:IRaycastOptions):Intersection[] {
    this.camera.updateWorldMatrix(true,false);
    this.ndc.set(2*options.screen.x/this.size.width-1,1-2*options.screen.y/this.size.height);
    this.ray.setFromCamera(this.ndc,this.camera);
    for(const target of options.targets) target.updateWorldMatrix(true,true);
    return this.ray.intersectObjects(options.targets,true).filter(hit=>!hit.object.__autoBatchMerged);
  }
  dispatch(events:PointerEvents3D, buttons:number, position:Vector2, edges:PointerEdges) {
    this.pointers.set(1,{id:1,buttons,position});
    events.tick(this.pointers,this,undefined,edges);
  }
}
`);
  const core = join(out, "kit-runtime.ts");
  writeFileSync(
    core,
    [
      'import {flushAnimationTicks,prepareAnimation} from "./pose.js";',
      ...parse(join(packages, "playtest/src/three/scene-observation.ts")).statements
        .filter(s=>["SCENE_WALK_OBJECT_CAP","SCENE_LIGHT_CAP"].includes(s.declarationList?.declarations[0].name.text))
        .map(s=>s.getText()),
      parse(join(packages, "core/src/playtest.ts")).statements.find((s) =>
        s.declarationList?.declarations[0].name.text === "PLAYTEST_RUNNER_EXPECTED_GLOBAL").getText(),
      version,
      pointer?'import {NativePicker, PointerEvents3D} from "./pointer.js";':"",
      ...configTypes.statements.filter(s=>["IPerspectiveCameraConfig","IOrthogonalCameraConfig","CameraConfig"].includes(s.name?.text)).map(s=>s.getText()),
      ...camera.statements.filter(s=>["positiveCameraValue","validateCameraConfig","createCamera"].includes(s.name?.text)).map(s=>s.getText()),
      audio?'export {AudioBus} from "player-audio"; import {playerAudioClose,playerAudioPaused,updateAudio} from "player-audio";':"",
      `const PLAYER_RAPIER = ${JSON.stringify(rapier)};`,
      ...wire.statements.filter(s=>["IReplayRecording","IReplayRecordingSample","ReplayPointer"].includes(s.name?.text)).map(s=>s.getText()),
      ...replay.statements.filter(s=>["Pointer","sameKeys","samePointer","IReplayOptions"].includes(s.name?.text)).map(s=>s.getText()),
      readFileSync(new URL("kit-runtime.ts", import.meta.url), "utf8")
      .replace("readonly viewport = playerViewport(this);", pointer?`$&
        readonly pointer = new PointerEvents3D();
        readonly picker:NativePicker;`:"$&")
      .replace("this.viewport.resize();",pointer?"$& this.picker = new NativePicker(this.camera,this.viewport.size);":"$&")
      .replace("this.ctx?.renderCallbacks.clear();",pointer?"this.ctx?.pointer.clear(); $&":"$&")
      .replace("this.paused = true;", audio?"this.paused = true; playerAudioPaused(true);":"this.paused = true;")
      .replace("this.paused = false;", audio?"this.paused = false; playerAudioPaused(false);":"this.paused = false;")
      .replace("./kit/src/state.js", "./kit/src/" + stateModule.slice(2))
      .replace("IPhysicsContext | undefined", physics ? "IPhysicsContext" : "undefined")
      .replace("ctx.physics?.completedSteps", physics ? "ctx.physics.completedSteps" : "undefined")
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
        .filter((s) => ["enterScene", "runGame", "playerBeginFrame", "playerPresent", "playerLaunchOption", "playerDriverLine", "playerReplayPointer", "launchText", "launchTicks", "launchWait", "playerClock"].includes(s.name?.text))
        .map((s) => s.getText()
          .replace("const ctx = createContext(game, phase);", "$& game.checkpointEvents = checkpoints.length > 0;")
          // V8 runs the frozen settle synchronously, before readback promises can land.
          .replace("if (settle === 0) ctx.beginDraw();", "setReadbackSettling(settle > 0); $& ctx.renderer.drawClock(clock ? 0 : ctx.time);")
          .replace("checkpoint++;", "captureScene(ctx,active.name,frame,frame > warmup ? game.probe : undefined); checkpoint++;")
          .replace("else active.update(ctx, dt);", "$& flushAnimationTicks();")
          .replace("ctx.tick();",pointer?"$& ctx.picker.dispatch(ctx.pointer,ctx.input.raw.pointer.buttons,ctx.input.raw.pointer.position,ctx.input.raw.pointerEdges);":"$&")
          .replace("if (!game.paused) {", "if (!game.paused) { game.config.recorder?.beforeUpdate(ctx); ctx.interpolation.beginTick();")
          .replace("tslRelease();", 'tslRelease(); const recording=game.config.recorder?.recording; if(recording!==undefined) console.log("TN_REPLAY "+JSON.stringify(recording));')
          // Startup audio callbacks must run before a short headless loop can tear the scene down.
          // Every enter path: a held redirect enters through its own line before the plain one.
          .replaceAll("active.frame = active.enter(ctx);", audio?"active.frame = active.enter(ctx); await ctx.assets.waitAudio();":"active.frame = active.enter(ctx);")
          .replaceAll("active.frame = active.enter(ctx);", "$& if(!ctx.next) ctx.settleBatches(game.config.autoBatch);")
          .replaceAll("active.exit(ctx);","ctx.autoBatch?.reset(); active.exit(ctx);")
          .replaceAll("ctx.scene.__tnUpdateMatrixWorld(false, true);","ctx.autoBatch?.update(ticks); $&")
          .replaceAll("ctx.scene.__tnUpdateMatrixWorld(false, true);", audio?"$& updateAudio();":"$&")
          .replace("game.physics?.dispose();", audio?"game.physics?.dispose(); playerAudioClose();":"game.physics?.dispose();")
          .replace("tslUpdateReferences(ctx.camera, ctx.scene, frame + waited);","tslUpdateReferences(ctx.camera,ctx.scene,frame+waited,ctx.renderer.quadRenderer);")
          .replace("phase.run(dt);", "phase.run(dt); ctx.interpolation.endTick();")
          // Headless frames land on the solved tick, with no fractional remainder.
          .replace("let pixels = render(ctx.scene, ctx.camera);",
          "let pixels = ctx.interpolation.render(ctx.alpha, () => ctx.renderer.draw(ctx.scene, ctx.camera, render));")),
    ].join("\n"),
  );
  stageControls(out,packages,core,context,timers);
  if(hooks.length) {
    const observations=parse(join(packages,"core/src/game-startup.ts")).statements.find(s=>s.name?.text==="createRuntimeObservations");
    const definitions=`
interface IGameObservationContribution{capabilities:readonly string[];sample:()=>Record<string,unknown>}
interface IGameRuntimeObservations{
 contribute(contribution:IGameObservationContribution):()=>void;
 contributions():readonly IGameObservationContribution[];
}
export interface IGamePluginRuntime{observations:IGameRuntimeObservations;}
interface IGamePluginHooks{
 setup?:(ctx:ICtx,runtime:IGamePluginRuntime)=>(()=>void)|undefined;
 beforeUpdate?:(ctx:ICtx,dt:number)=>void;
 update?:(ctx:ICtx,dt:number)=>void;
 sceneExit?:(ctx:ICtx)=>void;
 dispose?:(ctx:ICtx)=>void;
}
${observations.getText()}
`;
    writeFileSync(core,definitions+readFileSync(core,"utf8")
      .replace("interface IConfig {","interface IConfig { hooks:IGamePluginHooks[];")
      .replace("ctx.goto(game.start);",`const pluginRuntime={observations:createRuntimeObservations()};
 const cleanup:(()=>void)[]=[];
 for(const plugin of game.config.hooks){
    const disposer=plugin.setup?.(ctx,pluginRuntime);
    if(disposer)cleanup.push(disposer);
 }
  ctx.goto(game.start);`)
      .replace("game.config.recorder?.beforeUpdate(ctx);","game.config.recorder?.beforeUpdate(ctx);for(const hook of game.config.hooks)hook.beforeUpdate?.(ctx,dt);")
      .replace("game.physics?.update(dt);","game.physics?.update(dt);for(const hook of game.config.hooks)hook.update?.(ctx,dt);")
      .replaceAll("active.exit(ctx);","active.exit(ctx);for(const hook of game.config.hooks)hook.sceneExit?.(ctx);")
      .replace("game.physics?.dispose();","for(const hook of game.config.hooks)hook.dispose?.(ctx);for(const done of cleanup.reverse())done();game.physics?.dispose();"));
  }
  return { game: join(dest, basename(entry)), core, context, storage, spells, fields, audio };
}

// Scriptw requires concrete class layouts, callable record fields and static patch keys.
function lowerSnow(file, code) {
  if (file.fileName.endsWith("/render/weather.ts") && code.includes("interface ISnowWeather"))
    return code.replace(/export type ParticleSystem = Sprite & \{[\s\S]*?\n\};/,'export type ParticleSystem = import("@threenative/core").GPUParticles3D;')
      .replace(/readonly (wind|storm): number;(?=[\s\S]*?\n {2}update\()/g,"$1(): number;")
      .replace(/get (wind|storm)\(\)/g,"$1()");
  if (file.fileName.endsWith("/scenes/Snow.ts")) {
    const record=(source,keys)=>"{"+keys.split("").map(key=>key+":ballObject."+source+"."+key).join(",")+"}";
    return code.replace(/weather\.(wind|storm)\b/g,"weather.$1()")
      .replace("position: ballObject.position,", "position:"+record("position","xyz")+",")
      .replace("rotation: ballObject.quaternion,", "rotation:"+record("quaternion","xyzw")+",");
  }
  const patch = "game.state.set({ [key as string]: value } as Partial<GameState>);";
  if (code.includes(patch) && code.includes('COMMANDS.has(intent as Command)')) {
    const keys = code.match(/const SETTINGS = new Set<keyof GameState>\((\[[^\]]+\])\)/)?.[1];
    if (keys) return code.replace(patch,"{"+Array.from(keys.matchAll(/"(\w+)"/g),([,k])=>
      `if(key==="${k}"&&typeof value==="${k==="compaction"?"boolean":"number"}")game.state.set({${k}:value});`).join("\n")+"}");
  }
  return code;
}
