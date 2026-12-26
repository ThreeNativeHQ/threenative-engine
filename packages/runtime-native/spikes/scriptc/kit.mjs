import {stageControls} from "./starter.mjs";
import {stagePost} from "./post.mjs";
// Specialize the typed scene hierarchy before LLVM lowering. Scriptw 0.5.1
// cannot extend generic classes or vary the return type of an override.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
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

function bindsWindowName(binding) {
  if (!binding) return false;
  if (ts.isIdentifier(binding)) return binding.text === "window";
  if (ts.isObjectBindingPattern(binding) || ts.isArrayBindingPattern(binding)) {
    return binding.elements.some((el) => ts.isBindingElement(el) && bindsWindowName(el.name));
  }
  return false;
}

function collectsHoistedVarWindow(node) {
  if (ts.isVariableStatement(node) && !(node.declarationList.flags & ts.NodeFlags.BlockScoped)) {
    if (node.declarationList.declarations.some((decl) => bindsWindowName(decl.name))) return true;
  }
  if (
    ts.isFunctionLike(node) ||
    ts.isClassDeclaration(node) ||
    ts.isClassExpression(node) ||
    ts.isClassStaticBlockDeclaration(node)
  ) {
    return false;
  }
  return ts.forEachChild(node, collectsHoistedVarWindow) ?? false;
}

function blockBindsWindow(statements) {
  for (const stmt of statements) {
    if (ts.isVariableStatement(stmt) && stmt.declarationList.flags & ts.NodeFlags.BlockScoped) {
      if (stmt.declarationList.declarations.some((decl) => bindsWindowName(decl.name))) return true;
    } else if (
      (ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isEnumDeclaration(stmt)) &&
      stmt.name?.text === "window"
    ) {
      return true;
    } else if (ts.isImportDeclaration(stmt) && stmt.importClause) {
      if (stmt.importClause.name?.text === "window") return true;
      const nb = stmt.importClause.namedBindings;
      if (nb && ts.isNamespaceImport(nb) && nb.name.text === "window") return true;
      if (nb && ts.isNamedImports(nb) && nb.elements.some((el) => el.name.text === "window")) return true;
    }
  }
  return false;
}

function rewriteWindowGlobals(filePath, code) {
  if (!/\bwindow\b/.test(code)) return code;
  const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true);
  const edits = [];
  function visit(node, shadowed) {
    if (
      ts.isTypeNode(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isTypeParameterDeclaration(node)
    ) {
      return;
    }
    if (node === sf) {
      const topShadow =
        shadowed ||
        blockBindsWindow(sf.statements) ||
        sf.statements.some((stmt) => collectsHoistedVarWindow(stmt));
      ts.forEachChild(node, (child) => visit(child, topShadow));
      return;
    }
    if (ts.isBlock(node) || ts.isModuleBlock(node) || ts.isCaseBlock(node)) {
      const stmts = node.statements ?? node.clauses?.flatMap((c) => c.statements) ?? [];
      const blockShadow = shadowed || blockBindsWindow(stmts);
      ts.forEachChild(node, (child) => visit(child, blockShadow));
      return;
    }
    if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) {
      let loopShadow = shadowed;
      if (
        node.initializer &&
        ts.isVariableDeclarationList(node.initializer) &&
        node.initializer.flags & ts.NodeFlags.BlockScoped
      ) {
        if (node.initializer.declarations.some((d) => bindsWindowName(d.name))) loopShadow = true;
      }
      ts.forEachChild(node, (child) => visit(child, loopShadow));
      return;
    }
    if (ts.isCatchClause(node)) {
      const catchShadow = shadowed || bindsWindowName(node.variableDeclaration?.name);
      ts.forEachChild(node, (child) => visit(child, catchShadow));
      return;
    }
    if (ts.isFunctionLike(node)) {
      const fnNameShadow =
        (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) && node.name?.text === "window";
      const paramShadow = node.parameters.some((p) => bindsWindowName(p.name));
      const varShadow = node.body
        ? ts.isBlock(node.body)
          ? node.body.statements.some((s) => collectsHoistedVarWindow(s))
          : collectsHoistedVarWindow(node.body)
        : false;
      const fnShadow = shadowed || fnNameShadow || paramShadow || varShadow;
      ts.forEachChild(node, (child) => visit(child, fnShadow));
      return;
    }
    if ((ts.isClassDeclaration(node) || ts.isClassExpression(node)) && node.name?.text === "window") {
      ts.forEachChild(node, (child) => visit(child, true));
      return;
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      !node.questionDotToken &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "window" &&
      node.name.text === "matchMedia" &&
      ts.isCallExpression(node.parent) &&
      node.parent.expression === node
    ) {
      if (!shadowed) edits.push([node.getStart(sf), node.end, "matchMedia"]);
      return;
    }
    if (ts.isIdentifier(node) && node.text === "window") {
      if (shadowed) return;
      const p = node.parent;
      if (ts.isPropertyAccessExpression(p) && p.name === node) return;
      if (ts.isQualifiedName(p)) return;
      if (ts.isPropertySignature(p) || ts.isMethodSignature(p)) return;
      if (
        (ts.isPropertyDeclaration(p) ||
          ts.isMethodDeclaration(p) ||
          ts.isGetAccessorDeclaration(p) ||
          ts.isSetAccessorDeclaration(p) ||
          ts.isEnumMember(p)) &&
        p.name === node
      ) {
        return;
      }
      if (ts.isPropertyAssignment(p) && p.name === node) return;
      if (ts.isBindingElement(p) && (p.name === node || p.propertyName === node)) return;
      if (ts.isVariableDeclaration(p) && p.name === node) return;
      if (ts.isParameter(p) && p.name === node) return;
      if (
        (ts.isFunctionDeclaration(p) ||
          ts.isFunctionExpression(p) ||
          ts.isClassDeclaration(p) ||
          ts.isClassExpression(p) ||
          ts.isInterfaceDeclaration(p) ||
          ts.isTypeAliasDeclaration(p) ||
          ts.isEnumDeclaration(p) ||
          ts.isModuleDeclaration(p) ||
          ts.isTypeParameterDeclaration(p)) &&
        p.name === node
      ) {
        return;
      }
      if (
        ts.isImportClause(p) ||
        ts.isNamespaceImport(p) ||
        ts.isImportSpecifier(p) ||
        ts.isExportSpecifier(p) ||
        ts.isImportEqualsDeclaration(p)
      ) {
        return;
      }
      if (
        (ts.isLabeledStatement(p) || ts.isBreakStatement(p) || ts.isContinueStatement(p)) &&
        p.label === node
      ) {
        return;
      }
      if (ts.isShorthandPropertyAssignment(p) && p.name === node) {
        edits.push([node.getStart(sf), node.end, "window: globalThis"]);
        return;
      }
      edits.push([node.getStart(sf), node.end, "globalThis"]);
      return;
    }
    ts.forEachChild(node, (child) => visit(child, shadowed));
  }
  visit(sf, false);
  return edits.length ? edit(code, edits) : code;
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
// Type-only `Node` maps to `TslNodeOf`; value `Node` maps to the non-generic `TslNode` base class so
// subclasses (e.g. `GpuSkyNode extends Node`) keep shared prototype methods like `dispose()` when replaced elsewhere.
function stageNodeTypes(file, edits) {
  const pushSafe = (start, end, replacement) => {
    if (!edits.some(([s, e]) => s < end && start < e)) edits.push([start, end, replacement]);
  };
  const valueNodeNames = new Set();
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== "three/webgpu") continue;
    const clause = statement.importClause;
    if (!clause?.namedBindings || !ts.isNamedImports(clause.namedBindings)) continue;
    const typeOnlyClause = Boolean(clause.isTypeOnly);
    for (const element of clause.namedBindings.elements) {
      const isTypeOnly = typeOnlyClause || Boolean(element.isTypeOnly);
      const importedName = element.propertyName?.text ?? element.name.text;
      if (importedName !== "Node") continue;
      if (isTypeOnly) {
        if (element.propertyName) pushSafe(element.propertyName.getStart(file), element.propertyName.end, "TslNodeOf");
        else pushSafe(element.name.getStart(file), element.name.end, "TslNodeOf as Node");
      } else {
        if (element.propertyName) pushSafe(element.propertyName.getStart(file), element.propertyName.end, "TslNode");
        else pushSafe(element.name.getStart(file), element.name.end, "TslNode as Node");
        valueNodeNames.add(element.name.text);
      }
    }
  }
  if (valueNodeNames.size === 0) return;
  const stripTypeArgs = (node) => {
    if (
      ts.isExpressionWithTypeArguments(node) &&
      ts.isIdentifier(node.expression) &&
      valueNodeNames.has(node.expression.text) &&
      node.typeArguments?.length
    ) {
      pushSafe(node.getStart(file), node.end, node.expression.text);
    } else if (
      ts.isTypeReferenceNode(node) &&
      ts.isIdentifier(node.typeName) &&
      valueNodeNames.has(node.typeName.text) &&
      node.typeArguments?.length
    ) {
      pushSafe(node.getStart(file), node.end, node.typeName.text);
    }
    ts.forEachChild(node, stripTypeArgs);
  };
  stripTypeArgs(file);
}
function stageScene(file, assets, extra = []) {
  const edits = [...extra];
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
  stageNodeTypes(file, edits);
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
    if (base?.expression.getText() !== "Scene") continue;
    if (base.typeArguments) edits.push([base.expression.end, base.end, ""]);
    // The lifecycle awaits every load. Give synchronous scene overrides the
    // promise signature of the native base without delaying their body.
    const load = node.members.find((m) => ts.isMethodDeclaration(m) && m.name.getText() === "load");
    if (load?.body && load.type?.kind === ts.SyntaxKind.VoidKeyword) {
      edits.push([load.name.getStart(), load.name.getStart(), "async "], [load.type.getStart(), load.type.end, "Promise<void>"]);
    }
    const enter = node.members.find((m) => m.name?.text === "enter");
    if (enter?.body) {
      if (file.text.includes("new Sentry(")) stageTarget(enter,edits);
      if (enter.type && (enter.type.kind === ts.SyntaxKind.VoidKeyword || enter.type.kind === ts.SyntaxKind.UndefinedKeyword)) {
        edits.push([
          enter.type.getStart(),
          enter.type.end,
          'import("@threenative/core").SceneFrame | undefined',
        ]);
        if (enter.type.kind === ts.SyntaxKind.VoidKeyword) edits.push([enter.body.end - 1, enter.body.end - 1, "\nreturn undefined;\n"]);
      } else if (
        enter.type &&
        ts.isTypeReferenceNode(enter.type) &&
        enter.type.typeName.getText() === "SceneFrame"
      ) {
        edits.push([enter.type.end, enter.type.end, " | undefined"]);
      } else if (!enter.type) {
        const hasReturn = (n) => {
          if (ts.isReturnStatement(n)) return true;
          if (ts.isFunctionLike(n) && n !== enter) return false;
          return ts.forEachChild(n, hasReturn) ?? false;
        };
        if (!hasReturn(enter.body)) edits.push([enter.body.end - 1, enter.body.end - 1, "\nreturn undefined;\n"]);
      }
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
  let vfx=false;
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
    code=code.replace(/\bimport\.meta\.env\.DEV\b/g, "(false as boolean)")
      .replace(/\bimport\.meta\.env\.[A-Za-z_$][\w$]*/g, "false")
      .replace(/\bimport\.meta\.env\b/g, "({})");
    // Scriptw passes object records to native calls poorly. Geometry attribute maps are
    // copied by the engine instead of rebuilding a JS map.
    code=code.replace(/([A-Za-z_$][\w$]*)\.attributes\s*=\s*\{\s*\.\.\.([A-Za-z_$][\w$.]*)\.attributes\s*\}/g,
      "$1.copyAttributesFrom($2)");
    // Destructuring Math loses its lowered-call shape; keep each helper a direct Math call.
    const mathArity = { atan2: 2, pow: 2, min: 2, max: 2, hypot: 2, random: 0,
      sin: 1, cos: 1, tan: 1, asin: 1, acos: 1, atan: 1, sqrt: 1, cbrt: 1,
      abs: 1, floor: 1, ceil: 1, round: 1, trunc: 1, sign: 1, exp: 1, log: 1 };
    code = code.replace(/\b(const|let|var)\s*\{([^{}]*)\}\s*=\s*Math\s*;?/g, (whole, keyword, names) => {
      const parts = [];
      for (const raw of names.split(",")) {
        const item = raw.trim();
        if (!item) continue;
        const [local, alias] = item.split(":").map((s) => s.trim());
        const name = alias || local;
        if (!/^[A-Za-z_$][\w$]*$/.test(local) || !/^[A-Za-z_$][\w$]*$/.test(name)) return whole;
        const argc = mathArity[name];
        if (argc === undefined) return whole;
        const names = Array.from({ length: argc }, (_, i) => (argc === 1 ? "x" : String.fromCharCode(97 + i)));
        const params = names.map((n) => n + ": number").join(", ");
        const call = names.join(", ");
        parts.push(`${keyword} ${local} = (${params}): number => Math.${name}(${call});`);
      }
      return parts.join(" ");
    });
    // A bare window reference is outside the module's declared globals on the native shell.
    code = rewriteWindowGlobals(target, code);
    // Geometry.index is nullable in the generated three surface; game code that already knows
    // the mesh is indexed can index it directly.
    code = code.replace(/\.geometry\.index\??\./g, ".geometry.index!.");
    // Mesh.material narrows to MeshStandardMaterial; compare two materials by identity.
    code = code.replace(/(\b[A-Za-z_$][\w$]*)\s*!==\s*shadowMat\b/g, "$1.uuid !== shadowMat.uuid");
    // Generated node-material wrappers extend Material, not MeshStandardMaterial.
    code = code.replace(/\bconst source=mesh\.material;/g, "const source: Material = mesh.material;");
    // Static Mesh has one concrete, non-generic representation (catalog.mjs stageMesh): explicit
    // generic spellings do not compile. The loading screen's Mesh<PlaneGeometry, MeshBasicMaterial>
    // keeps its material type as a cast where it writes basic-material fields.
    if (file.fileName.endsWith("/render/loading.ts"))
      code = code.replace(/\b([A-Za-z_$][\w$]*)\.material\.(map|color|needsUpdate)\b/g, "($1.material as MeshBasicMaterial).$2")
        .replaceAll("geometry: PlaneGeometry", 'geometry: import("three").BufferGeometry');
    code = code.replace(/\bMesh\s*<[^<>]*>/g, "Mesh");
    // The JS route table is untyped; state the record fields the campaign map reads.
    code = code.replace("title:route[start][2],coord:route[start].slice(0,2)",
      "title:(route[start][2] as string),coord:(route[start].slice(0,2) as number[])");
    // A promise catch binding only supports String()/Error fields; match the launch code text.
    code = code.replace(/error\?\.code\s*===\s*'TN_NO_RENDERER'/g, "String(error).includes('TN_NO_RENDERER')");
    code = code.replace(/console\.debug\('Renderer fallback failed',\s*error\.cause\)/g, "console.debug(String(error))");
    code = code.replace(/\b([A-Za-z_$][\w$]*)\?\.exit\(\)/g, "if ($1 !== undefined) $1.exit()");
    // Optional tuple elements have no static representation.
    code = code.replace("type RoadChip = [x: number, z: number, angle?: number]",
      "type RoadChip = [number, number, number | undefined]");
    // An Object.assign result is an intersection type, which the static surface cannot hold.
    code = code.replace(/Object\.assign\(new T\.Mesh\(geo, water\), \{ surfWindow: surfWindow\(geo\) \}\)/,
      "new T.Mesh(geo, water)");
    if (file.fileName.endsWith('/cast.ts')) {
      if (code.includes("const feet = boots.map(() => Object.assign(new T.Vector3(), { knee: new T.Vector3(), hip: new T.Vector3() }))")) {
        code = code.replace("export function createCast(", `export class Foot extends T.Vector3 {
  knee = new T.Vector3();
  hip = new T.Vector3();
}
export function createCast(`)
          .replace("const feet = boots.map(() => Object.assign(new T.Vector3(), { knee: new T.Vector3(), hip: new T.Vector3() }))",
            "const feet = boots.map(() => new Foot())");
      }
      code = code.replace("soldier: Battle['troops'][number]",
        "soldier: { readonly rushing: boolean; readonly action: string; readonly elapsed: number; readonly phase: number; readonly prone: number }");
    }
    if (file.fileName.endsWith('/coast.ts')) {
      code = code.replace("import { createCast } from './cast.js'", "import { createCast, type Foot } from './cast.js'")
        .replace("foot: T.Vector3 & { knee: T.Vector3; hip: T.Vector3 }", "foot: Foot")
        .replace("export function hullMaterial(paint: T.MeshStandardMaterial, rust: T.Texture)", "export function hullMaterial(paint: T.Material, rust: T.Texture)")
        .replace("const enemyFabric = new Map<T.Material, T.MeshStandardMaterial>()", "const enemyFabric = new Map<T.Material, T.Material>()")
        .replace("T.MeshStandardMaterial.prototype.copy.call(wet, o.material)", "wet.copy(o.material)")
        .replace("for (const bank of gravelBanks(parcels))", "const banks = gravelBanks(parcels)\n  for (const bank of banks)")
        .replace("incoming: (event: Battle['fresh'][number]) => void",
          "incoming: (event: { readonly incoming?: boolean; readonly actor?: number }) => void");
    }
    if (file.fileName.endsWith('/main.ts')) {
      // The native page shell has no markup, so #atlas has no map pins: an absent pin is the
      // atlas itself, a no-op element, where the web reads the pin index.html authored (a large outdoor game).
      code = code.replace(/(get\('#atlas'\)|\batlas)\.children\[([^\]]+)\]/g, "($1.children[$2] ?? $1)")
        .replace("\n      (get('#atlas').children", "\n      ;(get('#atlas').children");
      code = code.replace("type ICtx } from '@threenative/core'", "type ICtx, type SceneFrame } from '@threenative/core'")
        .replace("  override enter() {", "  override enter(_ctx: ICtx): SceneFrame | undefined {")
        .replace("  exit() {", "  exit(_ctx: ICtx): void {")
        .replace("if (pending !== undefined) pending.exit()",
          "if (pending !== undefined) pending.exit(undefined as unknown as ICtx)")
        .replace("r.battle.events.push({kind:'rifle',x:r.x+offset,z:-80,time:r.battle.time,\n            ...{tracer:true,incoming:true,tx:r.x+offset*.4,tz:18,yaw:0}})", "r.battle.events.push({kind:'rifle',x:r.x+offset,z:-80,time:r.battle.time,\n            tracer:true,incoming:true,tx:r.x+offset*.4,tz:18,yaw:0})");
    }
    // Vite resolves source-relative asset URLs; native staging uses the asset-root path.
    code = code.replace(/new URL\(\s*(['"])(?:\.\.\/)+assets\/([^'"]+)\1\s*,\s*import\.meta\.url\s*\)\.href/g, '"/assets/$2"');
    // `Pick<ICtx, ...>` is a record to scriptw; games pass the KitContext instance.
    code = code.replace(/Pick<ICtx,\s*[^>]*>/g, "ICtx");
    if (file.fileName.endsWith('/battle.js')) {
      code = code.replace("  const village = i === reserve ? villages[1] : villages[Math.floor((i - beachCount) / villagePatrols.length)]\n  const patrol = i === reserve ? [3, -2.6] : villagePatrols[(i - beachCount) % villagePatrols.length]",
          "  const village = i < beachCount || i > reserve ? undefined : i === reserve ? villages[1] : villages[Math.floor((i - beachCount) / villagePatrols.length)]\n  const patrol = village ? (i === reserve ? [3, -2.6] : villagePatrols[(i - beachCount) % villagePatrols.length]) : [0, 0]");
      code = code.replace("/** @type {{kind:string,x:number,y?:number,z:number,time:number}[]} */",
        "/** @type {{kind:string,x:number,y?:number,z:number,time:number,surface?:string,yaw?:number,tracer?:boolean,tx?:number,ty?:number,tz?:number,incoming?:boolean,actor?:number,post?:number,index?:number,miss?:object}[]} */");
      // A bare `undefined` field types as undefined in Scriptw (any in tsc): state the records.
      code = code.replace("    memory: undefined, cover: undefined,",
        "    /** @type {{x:number,z:number,until:number}|undefined} */\n    memory: undefined,\n    /** @type {{x:number,z:number,prone?:boolean,settled?:boolean}|undefined} */\n    cover: undefined,");
    }
    // Promise catch bindings only support String(); keep console output portable.
    code = code.replace(/\.catch\(console\.error\)/g, ".catch(error => console.error(String(error)))");
    code = code.replace(/console\.(warn|error|log|debug)\(([^()\n]*?),\s*error\)/g, "console.$1($2, String(error))");
    code = code.replace(/\bthrow Error\(/g, "throw new Error(");
    if (file.fileName.endsWith('/ragdoll.ts')) {
      code = code.replace("const links: [Vector3, Vector3, number, boolean, Vector3?][] = []",
          "const links: [Vector3, Vector3, number, boolean, Vector3 | undefined][] = []")
        .replace("const elbows = []", "const elbows: { p: Vector3; last: Vector3; radius: number }[] = []")
        .replace("links.push([pelvis.p, elbow.p, 0.36, true])", "links.push([pelvis.p, elbow.p, 0.36, true, undefined])")
        .replace("links.push([head.p, knee.p, 0.89, true])", "links.push([head.p, knee.p, 0.89, true, undefined])")
        .replace("links.push([pelvis.p, hand.p, 0.29, true])", "links.push([pelvis.p, hand.p, 0.29, true, undefined])")
        .replace("links.push([points[2].p, points[5].p, 0.23, true], [points[4].p, points[7].p, 0.16, true])",
          "links.push([points[2].p, points[5].p, 0.23, true, undefined], [points[4].p, points[7].p, 0.16, true, undefined])")
        .replace("  function fall(dt: number) {",
          "  const fall = {\n    center: pelvis.p,\n    step: (dt: number): boolean => {")
        .replace("    return settled\n  }\n  /** The pelvis in world space, for culling and the contact shadow. */\n  fall.center = pelvis.p\n  fall.reset = () => {",
          "    return settled\n    },\n    reset: () => {")
        .replace("    rifle?.lay.removeFromParent()\n  }\n  return fall",
          "    if (rifle) rifle.lay.removeFromParent()\n    }\n  };\n  return fall");
    }
    if (file.fileName.endsWith('/coast.ts')) {
      code = code.replace("for (const site of obstacleSites)",
          "for (const site of obstacleSites as ([number, number] | null)[])")
        .replace("const sites = debrisSites(ground)",
          "const sites = debrisSites(ground) as { name: string; x: number; y: number; z: number; dx: number; dz: number; yaw: number; r: number }[]")
        .replace("const [rocks, kit, barrier] = await Promise.all([scans, props, works, houses])",
          "const rocks = await scans\n  const kit = await props\n  const barrier = await works\n  await houses")
        .replace("actor.settled = actor.fall(dt)", "actor.settled = actor.fall.step(dt)")
        .replace("const center = actor.fall?.center", "const center = actor.fall ? actor.fall.center : undefined");
    }
    if (file.fileName.endsWith('/terrain.ts')) {
      const oldTerrain = `  const [beachN, grassN, rockN, shingleN, beach, tracks, road, roadN] = await Promise.all([
    ...['coast_sand_01', 'aerial_grass_rock', 'coast_sand_rocks_02', 'dry_river_pebbles'].map((id) =>
      loader.loadAsync('/' + id + '_nor_gl_1k.jpg'),
    ),
    false ? loader.loadAsync('/coast_sand_01.jpg') : sand,
    loader.loadAsync('/tide-tracks.png'),
    loader.loadAsync('/village/gravel_road.jpg'),
    loader.loadAsync('/village/gravel_road_nor_gl.jpg'),
  ])`;
      const newTerrain = `  const beachN = await loader.loadAsync('/coast_sand_01_nor_gl_1k.jpg')
  const grassN = await loader.loadAsync('/aerial_grass_rock_nor_gl_1k.jpg')
  const rockN = await loader.loadAsync('/coast_sand_rocks_02_nor_gl_1k.jpg')
  const shingleN = await loader.loadAsync('/dry_river_pebbles_nor_gl_1k.jpg')
  const beach = sand
  const tracks = await loader.loadAsync('/tide-tracks.png')
  const road = await loader.loadAsync('/village/gravel_road.jpg')
  const roadN = await loader.loadAsync('/village/gravel_road_nor_gl.jpg')`;
      if (code.includes(oldTerrain)) code = code.replace(oldTerrain, newTerrain);
    }
    if (file.fileName.endsWith('/stream.ts')) {
      const oldAssets = `export function loadInlandAssets(assets: Assets) {
  const tile = (path: string) => assets.texture(path, {
    wrap: RepeatWrapping, anisotropy: 4, data: path.endsWith('_nor_gl.jpg'),
  })
  return Promise.all([
    tile(surfaces[0]), tile(surfaces[1]), tile(surfaces[2]), tile(surfaces[3]),
    tile(surfaces[4]), tile(concrete),
    assets.model<GLTF>(bush, { priority: 'soon' }),
    assets.model<GLTF>(oak, { priority: 'soon' }),
    // A later LOD swap would miss the geometry copied from the props.
    assets.model<GLTF>(props, { priority: 'soon', whole: true }),
    assets.model<GLTF>(fern, { priority: 'soon' }),
    assets.model<GLTF>(gorse, { priority: 'soon' }),
    loadHouses(assets),
    assets.model<GLTF>(yard, { priority: 'soon', whole: true }),
  ])
}`;
      const newAssets = `export async function loadInlandAssets(assets: Assets) {
  const tile = (path: string) => assets.texture(path, {
    wrap: RepeatWrapping, anisotropy: 4, data: path.endsWith('_nor_gl.jpg'),
  })
  const housesPromise = loadHouses(assets)
  const textures = await Promise.all([
    tile(surfaces[0]), tile(surfaces[1]), tile(surfaces[2]), tile(surfaces[3]),
    tile(surfaces[4]), tile(concrete),
  ])
  const models = await Promise.all([
    assets.model<GLTF>(bush, { priority: 'soon' }),
    assets.model<GLTF>(oak, { priority: 'soon' }),
    // A later LOD swap would miss the geometry copied from the props.
    assets.model<GLTF>(props, { priority: 'soon', whole: true }),
    assets.model<GLTF>(fern, { priority: 'soon' }),
    assets.model<GLTF>(gorse, { priority: 'soon' }),
    assets.model<GLTF>(yard, { priority: 'soon', whole: true }),
  ])
  const residences = await housesPromise
  return {
    render: textures[0], stone: textures[1], stoneN: textures[2], wood: textures[3],
    woodN: textures[4], concrete: textures[5],
    bush: models[0], oak: models[1], props: models[2], fern: models[3], gorse: models[4], yard: models[5],
    residences,
  }
}`;
      if (code.includes(oldAssets)) code = code.replace(oldAssets, newAssets);
      code = code.replace("update({ y, z }: Pick<Vector3, 'y' | 'z'>) {",
        "update(point: Vector3) {\n      const y = point.y, z = point.z");
    }
    if (file.fileName.endsWith('/inland.ts')) {
      code = code.replace("T.MeshStandardMaterial.prototype.copy.call(finish, source)", "finish.copy(source)")
        .replace("export function oakLeaves(source: T.MeshStandardMaterial) {", "export function oakLeaves(source: T.Material) {")
        .replace("  { camera, assets }: ICtx,", "  ctx: ICtx,")
        .replace("  pace: () => Promise<void>,\n) {", "  pace: () => Promise<void>,\n) {\n  const camera = ctx.camera, assets = ctx.assets")
        .replace("const [render, stone, stoneN, wood, woodN, concrete, bush, oak, props, fern, gorse, residences, yard] =\n    await loadInlandAssets(ctx.assets)",
          "const { render, stone, stoneN, wood, woodN, concrete, bush, oak, props, fern, gorse, residences, yard } =\n    await loadInlandAssets(ctx.assets)")
        .replace("  const runs = []", "  const runs: { asset: string; count: number; offset: number }[] = []")
        .replace("    follow: { get position() { return camera.position.y > 100 ? center : camera.position } },\n", "")
        .replace("group.add(ctx.add(await hedgeCells(ctx, bush.scene, oak.scene, ground, masonry, pace)))",
          "group.add(await hedgeCells(ctx, bush.scene, oak.scene, ground, masonry, pace))");
    }
    if (file.fileName.endsWith('/sea.ts')) {
      code = code.replace("export function transportBounds(bounds: T.Vector4, { x, z }: { x: number; z: number }) {",
        "export function transportBounds(bounds: T.Vector4, at: T.Vector3) {\n  const x = at.x, z = at.z")
        .replace("texture(sky, equirectUV(direction).add(vec2(0.138, 0)), float(mip)).rgb",
          "texture(sky, equirectUV(direction).add(vec2(0.138, 0))).level(float(mip)).rgb");
    }
    if (file.fileName.endsWith('/effects.ts')) {
      code = code.replace("    const paint: T.MeshStandardMaterial[] = []", "    const paint: T.Material[] = []")
        .replace("      const { x, z } = battle.tanks[i]\n      return (x - camera.position.x) ** 2 + (z - camera.position.z) ** 2",
          "      const info = battle.tanks[i]\n      const x = info.x as number, z = info.z as number\n      return (x - camera.position.x) ** 2 + (z - camera.position.z) ** 2")
        .replace("      const { x, z, yaw, hp, destroyedAt } = battle.tanks[i],\n        y = ground(x, z),\n        { body, paint } = models[i]",
          "      const info = battle.tanks[i]\n      const x = info.x as number, z = info.z as number, yaw = info.yaw as number,\n        hp = info.hp as number, destroyedAt = info.destroyedAt as number\n      const y = ground(x, z)\n      const { body, paint } = models[i]")
        .replace("    for (const e of battle.fresh.splice(0)) if (!e.incoming) impact(e.x, e.z, e.kind)",
          "    const fresh = (battle.fresh as { incoming?: boolean; x: number; z: number; kind: string }[]).splice(0)\n    for (const e of fresh) if (!e.incoming) impact(e.x, e.z, e.kind)")
        .replace("        const r = e as typeof e & { yaw: number, tracer: boolean, tx: number, ty?: number, tz: number }",
          "        const r = e as unknown as { yaw: number; tracer: boolean; tx: number; ty?: number; tz: number }");
    }
    if (file.fileName.endsWith('/cast.ts')) {
      code = code.replace("const sole = []", "const sole: T.Vector3[] = []")
        .replace("const indices = []", "const indices: number[] = []");
    }
    if (file.fileName.endsWith('/fallen.ts')) {
      code = code.replace("const stains = []", "const stains: T.BufferGeometry[] = []");
    }
    if (file.fileName.endsWith('/trauma.ts')) {
      code = code.replace("T.MeshStandardMaterial.prototype.copy.call(finish, source)", "finish.copy(source)");
      code = code.replace("stain?.removeFromParent()", "if (stain) stain.removeFromParent()")
        .replace("stain?.geometry.dispose()", "if (stain) stain.geometry.dispose()");
    }
    if (file.fileName.endsWith('/viewmodel.ts')) {
      code = code.replace("    for (const k in part.material) (lit as any)[k] = (part.material as any)[k] // same copy three's renderer uses",
        "    const source = part.material\n    lit.name = source.name\n    lit.color.copy(source.color)\n    lit.map = source.map\n    lit.normalMap = source.normalMap\n    lit.normalScale.copy(source.normalScale)\n    lit.roughness = source.roughness\n    lit.metalness = source.metalness\n    lit.envMap = source.envMap\n    lit.envMapIntensity = source.envMapIntensity\n    lit.emissive.copy(source.emissive)\n    lit.emissiveIntensity = source.emissiveIntensity\n    lit.transparent = source.transparent\n    lit.opacity = source.opacity\n    lit.alphaTest = source.alphaTest\n    lit.side = source.side\n    lit.vertexColors = source.vertexColors\n    lit.depthWrite = source.depthWrite\n    lit.depthTest = source.depthTest\n    lit.aoMap = source.aoMap\n    lit.aoMapIntensity = source.aoMapIntensity");
    }
    if (file.fileName.endsWith('/foliage.ts')) {
      code = code.replace("    const rock = source.children[0] as T.Mesh",
        "    const firstChild = source.children[0]\n    const rock = firstChild instanceof T.Mesh ? firstChild : new T.Mesh(new T.BufferGeometry(), new T.MeshBasicMaterial())");
      code = code.replace("        point.toArray(points, i * 3)",
        "        points[i * 3] = point.x\n        points[i * 3 + 1] = point.y\n        points[i * 3 + 2] = point.z");
    }
    if (file.fileName.endsWith('/trauma.ts')) {
      code = code.replace("  for (let i = 0; i < unique.length; i++)\n    mesh.getVertexPosition(unique[i], point).applyMatrix4(mesh.matrixWorld).toArray(positions, 3 * i)",
        "  for (let i = 0; i < unique.length; i++) {\n    const vertex = mesh.getVertexPosition(unique[i], point).applyMatrix4(mesh.matrixWorld)\n    positions[3 * i] = vertex.x\n    positions[3 * i + 1] = vertex.y\n    positions[3 * i + 2] = vertex.z\n  }");
    }
    if (file.fileName.endsWith('/village-props.ts')) {
      code = code.replace("if (Array.isArray(mesh.material) || !mesh.material.transparent) return false",
        "const material = mesh.material\n        if (Array.isArray(material) || !material.transparent) return false");
    }
    if (file.fileName.endsWith('/hud-mission.ts')) {
      code = code.replace("bindPanel(panel,globalThis,", "bindPanel(panel,panel,");
    }
    if (file.fileName.endsWith('/sound.ts')) {
      const oldSoundLoads = `  const [waves,impact,wind,fire,paper,gravel,wood,grass,sand,water,campaign,fx,local,mp40] = await Promise.all([
    load('surf'),load('boom'),load('audio/wind'),load('audio/fire'),load('audio/paper'),
    steps('gravel'),steps('wood'),steps('grass'),steps('sand','abcd'),steps('water','abcd'),
    Promise.all(clips.map(id=>load(false ? 'local/campaign/'+id : 'audio/campaign/'+id))),
    Promise.all(combat.map(id=>load('audio/campaign/'+id))),
    false ? Promise.all(['distant','wireless'].map(name=>load('local/'+name))) : [],
    load('audio/mp40'),
  ])
  const [distant,radio] = local`;
      const newSoundLoads = `  const basicPromise = Promise.all([
    load('surf'),load('boom'),load('audio/wind'),load('audio/fire'),load('audio/paper'),load('audio/mp40'),
  ])
  const stepsPromise = Promise.all([
    steps('gravel'),steps('wood'),steps('grass'),steps('sand','abcd'),steps('water','abcd'),
  ])
  const campaignPromise = Promise.all(clips.map(id=>load(false ? 'local/campaign/'+id : 'audio/campaign/'+id)))
  const fxPromise = Promise.all(combat.map(id=>load('audio/campaign/'+id)))
  const [waves,impact,wind,fire,paper,mp40] = await basicPromise
  const [gravel,wood,grass,sand,water] = await stepsPromise
  const campaign = await campaignPromise
  const fx = await fxPromise
  const local: (AudioBuffer | undefined)[] = []
  const [distant,radio] = local`;
      if (code.includes(oldSoundLoads)) code = code.replace(oldSoundLoads, newSoundLoads);
      code = code.replace("import { MathUtils, type PositionalAudio, Vector3 } from \"three\";",
          "import { MathUtils, Vector3 } from \"three\";")
        .replace("beds:{voice:PositionalAudio,volume:number}[]", "beds:{voice:Audio,volume:number}[]");
    }
    // Eager Vite asset globs are a build-time directory listing. Expand them here so
    // the native player receives the same URL table the web build embeds.
    if (code.includes("import.meta.glob")) {
      const projectRoot = dirname(source);
      const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const globRe = (pattern) => new RegExp("^" + escapeRe(pattern).replaceAll("\\*\\*", ".*").replaceAll("\\*", "[^/]*") + "$");
      code = code.replace(/import\.meta\.glob(?:<[^>]*>)?\(([\s\S]*?)\)/g, (_call, args) => {
        const array = args.match(/^\s*\[([\s\S]*?)\]/);
        if (!array) return "({})";
        const patterns = [];
        for (const match of array[1].matchAll(/(['"])(.*?)\1/g)) patterns.push(match[2]);
        const files = new Set();
        const base = dirname(file.fileName);
        for (const raw of patterns) {
          if (raw.startsWith("!")) continue;
          const absolute = resolve(base, raw);
          if (raw.includes("*")) {
            const directory = dirname(absolute);
            if (!existsSync(directory)) continue;
            const matcher = globRe(raw.replace(/^.*\//, ""));
            const walk = (dir) => {
              for (const entry of readdirSync(dir, { withFileTypes: true })) {
                const child = join(dir, entry.name);
                if (entry.isDirectory()) walk(child);
                else if (matcher.test(relative(directory, child).replaceAll("\\", "/"))) files.add(child);
              }
            };
            walk(directory);
          } else if (existsSync(absolute) && statSync(absolute).isFile()) files.add(absolute);
        }
        for (const raw of patterns) {
          if (!raw.startsWith("!")) continue;
          const absolute = resolve(base, raw.slice(1));
          const matcher = globRe(relative(projectRoot, absolute).replaceAll("\\", "/"));
          for (const file of [...files]) {
            const rel = relative(projectRoot, file).replaceAll("\\", "/");
            if (matcher.test(rel)) files.delete(file);
          }
        }
        const entries = [...files].sort().map((path) => {
          const url = "/" + relative(projectRoot, path).replaceAll("\\", "/");
          return JSON.stringify(url) + ": " + JSON.stringify(url);
        });
        return "({" + entries.join(", ") + "})";
      });
    }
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
    if (code.includes("performance.timeOrigin")) {
      const originAccess = [];
      function visitOrigin(n) {
        if (
          ts.isPropertyAccessExpression(n) &&
          ts.isIdentifier(n.expression) &&
          n.expression.text === "performance" &&
          n.name.text === "timeOrigin"
        ) {
          originAccess.push([n.getStart(), n.end, "__tnTimeOrigin"]);
        }
        ts.forEachChild(n, visitOrigin);
      }
      visitOrigin(ts.createSourceFile(target, code, ts.ScriptTarget.Latest, true));
      if (originAccess.length) {
        code = edit(code, originAccess);
      }
    }
    if (
      file.statements.some(
        (item) =>
          (item.moduleSpecifier?.text === "@threenative/core" &&
            item.importClause?.namedBindings?.elements?.some(
              (i) => (i.propertyName ?? i.name).text === "AudioBus",
            )) ||
          (target.endsWith("/scenes/Stress.ts") &&
            item.moduleSpecifier?.text === "three" &&
            item.importClause?.namedBindings?.elements?.some(
              (i) => (i.propertyName ?? i.name).text === "PositionalAudio",
            )),
      )
    ) {
      audio = true;
      const imports = [];
      for (const item of ts.createSourceFile(target, code, ts.ScriptTarget.Latest, true).statements) {
        if (item.moduleSpecifier?.text !== "three" || !item.importClause?.isTypeOnly) continue;
        const names = item.importClause.namedBindings?.elements;
        if (!names?.some((i) => i.name.text === "Audio")) continue;
        const rest = names.filter((i) => i.name.text !== "Audio").map((i) => i.getText());
        imports.push([item.getStart(), item.end, rest.length ? 'import type {' + rest.join(",") + '} from "three";' : ""]);
      }
      if (!target.endsWith("/scenes/Stress.ts")) {
        code = 'import { AudioBuffer } from "player-audio";\nimport type { Audio } from "player-audio";\n' + edit(code, imports);
      }
    }
    // Web Audio's ambient AudioBuffer and AudioParam types name the player's audio classes.
    const ambient=["AudioBuffer","AudioParam"].filter(name=>new RegExp(`\\b${name}\\b`).test(code) &&
      !new RegExp(`(?:import[^;]*[{,\\s]${name}\\b[^;]*from|(?:class|interface|type)\\s+${name}\\b)`).test(code));
    if(ambient.length){
      audio=true;
      const values=ambient.filter(name=>name==="AudioBuffer" && /\bnew\s+AudioBuffer\b/.test(code));
      const types=ambient.filter(name=>!values.includes(name));
      code=(values.length?`import { ${values.join(", ")} } from "player-audio";\n`:"")+
        (types.length?`import type { ${types.join(", ")} } from "player-audio";\n`:"")+code;
    }
    if(/\.(?:after|tween)\s*\(/u.test(code))timers=true;
    if (file === game && !/\bexport\s+default\b/.test(code) &&
        /(?:const|let)\s+game\s*=\s*defineGame\b/.test(code))
      code += "\nexport default game;\n";
    writeFileSync(target,lowerSnow(file,stagePost(file,code,adaptiveTier)));
    for (const item of file.statements) {
      const path = item.moduleSpecifier?.text;
      if(path==="@threenative/core/spells") spells=true;
      if(path==="@threenative/core/vfx") vfx=true;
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
  let asset = playerLoad(new TextEncoder().encode(assetPath));
  if (asset === 0n) asset = playerLoad(new TextEncoder().encode("public/" + assetPath));
  if (asset === 0n) throw new Error("TN_PLAYER_LOAD " + path);
  for (;;) {
    const size = playerPoll(asset);
    if (size < 0) throw new Error("TN_PLAYER_ASSET " + path);
    if (size > 0) {
      const out = new Uint8Array(size);
      if (!playerCopy(asset, out)) throw new Error("TN_PLAYER_COPY " + path);
      return out;
    }
    await hostTurnYield();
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
  load(url: string, onLoad?: (buffer: AudioBuffer) => void, _onProgress?: unknown, onError?: (error: unknown) => void): void {
    void this.loadAsync(url).then((buffer) => { if (onLoad) onLoad(buffer); }, (error) => { if (onError) onError(error); });
  }
  async loadAsync(url: string): Promise<AudioBuffer> {
    const bytes = await readAsset(url);
    return decodeAudio(bytes, url);
  }
}
` : ""}export { MeshStandardNodeMaterial as MeshLambertNodeMaterial };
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
        while(this.pendingAudio) await hostTurnYield();
      }
  ` : "";
  const imports='import {decodeModel} from "./gen/bindings.js";\n'+
    (audio ? 'import {AudioBuffer,decodeAudio} from "player-audio";\n' : "");
  writeFileSync(context, imports + scriptw.text.replace(/(?:export\s+)?class Assets \{/, "export class Assets {\n"+sound+"async model<T>(path:string,_options?:{ readonly priority?: string; readonly whole?: boolean }):Promise<T>{return decodeModel(await this.load(path),path) as T;}\n" + [...assets.builders.values()].join("\n") +
    // PRD-1003: a memo passed as a value (\`prepareSky(ctx.assets.memo)\`) has no native store: the
    // game's own \`memo === undefined\` branch rebuilds locally, as web does on a store miss.
    (assets.builders.has("memo") ? "" : "\nreadonly memo: undefined = undefined;\n")));
  const scene = scriptw.statements.find((s) => s.name?.text === "Scene");
  const loop = parse(lifecycle);
  // Native C++ pose history (bindings_scene.cpp:891-920): keeps previous/current/saved poses and
  // transform dirtiness in C++ without JS per-body math clones or per-frame loops.
  writeFileSync(join(out, "interpolation.ts"), [
    'import {Object3D} from "three";',
    "export class PhysicsInterpolation {",
    "constructor(readonly enabled:boolean){}",
    "readonly #objects = new Map<Object3D, { refs: number }>();",
    "#poseOwner: Object3D | null = null;",
    "#membership = 0;",
    "#watchedMembership = -1;",
    "#watchIfDirty(): Object3D {",
    "  const owner = (this.#poseOwner ??= new Object3D());",
    "  if (this.#watchedMembership !== this.#membership) {",
    "    owner.__tnPoseWatch([...this.#objects.keys()]);",
    "    this.#watchedMembership = this.#membership;",
    "  }",
    "  return owner;",
    "}",
    "track(object: Object3D): () => void {",
    '  if (object?.isObject3D !== true) throw new Error("interpolate requires a THREE.Object3D.");',
    "  let entry = this.#objects.get(object);",
    "  if (entry === undefined) {",
    "    entry = { refs: 0 };",
    "    this.#objects.set(object, entry);",
    "    this.#membership += 1;",
    "  }",
    "  entry.refs += 1;",
    "  let active = true;",
    "  return () => {",
    "    if (!active) return;",
    "    active = false;",
    "    entry.refs -= 1;",
    "    if (entry.refs === 0 && this.#objects.get(object) === entry) {",
    "      this.#objects.delete(object);",
    "      this.#membership += 1;",
    "    }",
    "  };",
    "}",
    "reset(object: Object3D): void {",
    "  if (!this.#objects.has(object)) return;",
    "  this.#watchIfDirty().__tnPoseReset([object]);",
    "}",
    "clear(): void {",
    "  if (this.#objects.size === 0) return;",
    "  this.#objects.clear();",
    "  this.#membership += 1;",
    "  if (this.#poseOwner !== null && this.#watchedMembership !== this.#membership) {",
    "    this.#poseOwner.__tnPoseWatch([]);",
    "    this.#watchedMembership = this.#membership;",
    "  }",
    "}",
    "beginTick(): void {",
    "  if (this.#objects.size === 0) return;",
    "  this.#watchIfDirty().__tnPoseTick(0);",
    "}",
    "endTick(): void {",
    "  if (this.#objects.size === 0) return;",
    "  this.#watchIfDirty().__tnPoseTick(1);",
    "}",
    "render<T>(alpha: number, draw: () => T): T {",
    '  if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) throw new Error("Interpolation alpha must be in [0, 1].");',
    "  if (!this.enabled || alpha === 1 || this.#objects.size === 0) return draw();",
    "  const owner = this.#watchIfDirty();",
    "  owner.__tnPoseBlend(alpha);",
    "  try {",
    "    return draw();",
    "  } finally {",
    "    owner.__tnPoseRestore();",
    "  }",
    "}",
    "}",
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
      .replace(
        'import type { GameState } from "./kit/src/state.js";',
        `import type { ${localState ? "GameState" : `${stateImport.item.propertyName?.text ?? stateImport.item.name.text} as GameState`} } from "./kit/src/${stateModule.slice(2)}";`,
      )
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
        .filter((s) => ["enterScene", "runGame", "playerBeginFrame", "playerPresent", "playerDrain", "playerRenderOverlay", "playerLaunchOption", "playerDriverLine", "playerReplayPointer", "launchText", "launchTicks", "launchWait", "playerClock"].includes(s.name?.text))
        .map((s) => s.getText()
          .replace("const ctx = createContext(game, phase);", "$& game.checkpointEvents = checkpoints.length > 0;")
          // V8 runs the frozen settle synchronously, before readback promises can land.
          .replace("if (settle === 0) ctx.beginDraw();", "setReadbackSettling(settle > 0); $& ctx.renderer.drawClock(clock ? 0 : ctx.time);")
          .replace("checkpoint++;", "captureScene(ctx,active.name,frame,frame > warmup ? game.probe : undefined); checkpoint++;")
          .replace('console.log("TN_PLAYER_SCENE_STATE");', "ctx.scene.__tnUpdateMatrixWorld(false, true); captureScene(ctx,active.name,frame,frame > warmup ? game.probe : undefined);")
          .replace("else active.update(ctx, dt);", "$& flushAnimationTicks();")
          .replace("ctx.tick();",pointer?"$& ctx.picker.dispatch(ctx.pointer,ctx.input.raw.pointer.buttons,ctx.input.raw.pointer.position,ctx.input.raw.pointerEdges);":"$&")
          .replace("if (!game.paused) {", "if (!game.paused) { game.config.recorder?.beforeUpdate(ctx); ctx.interpolation.beginTick();")
          .replace("tslRelease();", 'tslRelease(); const recording=game.config.recorder?.recording; if(recording!==undefined) console.log("TN_REPLAY "+JSON.stringify(recording));')
          // Startup audio callbacks must run before a short headless loop can tear the scene down. Wait
          // at teardown, not after enter: frames keep ticking while audio decodes, as on the web, so a
          // loading screen stays up for the frames it covers (Midway loading-frames).
          .replace("  if (active !== null) {\n    active.frame = undefined;\n    phase.clear();\n    active.exit(ctx);\n    game.clearEntities?.();\n    game.physics?.exit();\n  }\n  game.physics?.dispose();", audio?"  await ctx.assets.waitAudio();\n$&":"$&")
          .replaceAll("active.frame = active.enter(ctx);", "$& if(!ctx.next) ctx.settleBatches(game.config.autoBatch);")
          .replaceAll("active.exit(ctx);","ctx.autoBatch?.reset(); active.exit(ctx);")
          .replace("game.physics?.dispose();", audio?"game.physics?.dispose(); playerAudioClose();":"game.physics?.dispose();")
          .replace("phase.run(dt);", "phase.run(dt); ctx.interpolation.endTick();")
          // Match core's frame-loop order: AutoBatch and audio evaluate on the solved tick pose,
          // while __tnUpdateMatrixWorld and tslUpdateReferences run inside interpolation.render() so
          // C++ blended poses recompose matrixWorld cleanly before the world draw.
          .replace(
            "    ctx.scene.__tnUpdateMatrixWorld(false, true);\n    tslUpdateReferences(ctx.camera, ctx.scene, frame + waited);\n    let pixels = render(ctx.scene, ctx.camera);",
            `    ctx.autoBatch?.update(ticks);${audio ? " updateAudio();" : ""}
    let pixels = ctx.interpolation.render(ctx.alpha, () => {
      ctx.scene.__tnUpdateMatrixWorld(false, true);
      tslUpdateReferences(ctx.camera, ctx.scene, frame + waited, ctx.renderer.quadRenderer);
      return ctx.renderer.draw(ctx.scene, ctx.camera, render, true);
    });`,
          )
          // Uncovered startup warmup draws also go through the renderer so post-processing and sky clouds match frame 1+.
          .replace("render(ctx.scene, ctx.camera);",
          "if (cover.opaque) render(ctx.scene, ctx.camera); else { tslUpdateReferences(ctx.camera, ctx.scene, 0, ctx.renderer.quadRenderer); ctx.renderer.draw(ctx.scene, ctx.camera, render); }")),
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
      .replace("ctx.goto(game.startScene);",`const pluginRuntime={observations:createRuntimeObservations()};
 const cleanup:(()=>void)[]=[];
 for(const plugin of game.config.hooks){
    const disposer=plugin.setup?.(ctx,pluginRuntime);
    if(disposer)cleanup.push(disposer);
 }
  ctx.goto(game.startScene);`)
      .replace("game.config.recorder?.beforeUpdate(ctx);","game.config.recorder?.beforeUpdate(ctx);for(const hook of game.config.hooks)hook.beforeUpdate?.(ctx,dt);")
      .replace("game.physics?.update(dt);","game.physics?.update(dt);for(const hook of game.config.hooks)hook.update?.(ctx,dt);")
      .replaceAll("active.exit(ctx);","active.exit(ctx);for(const hook of game.config.hooks)hook.sceneExit?.(ctx);")
      .replace("game.physics?.dispose();","for(const hook of game.config.hooks)hook.dispose?.(ctx);for(const done of cleanup.reverse())done();game.physics?.dispose();"));
  }
  return { game: join(dest, basename(entry)), core, context, storage, spells, vfx, fields, audio };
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
