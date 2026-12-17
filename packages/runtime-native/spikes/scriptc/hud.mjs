import {weatherHud,weatherRuntime} from "./weather-hud.mjs";
import {canvasEffect,canvasElement} from "./hud-canvas.mjs";
import { copyFileSync,mkdirSync,existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import ts from "typescript";
import { census, censusMode } from "./census.mjs";
import { CSS_UI_MESSAGE, CSS_UI_SVG_ATTRIBUTES, CSS_UI_TAGS } from "../../../core/dist/react-css.js";

// TypeScript owns JSX whitespace, entities and fragments. Lower only the
// read-only host tree, leaving expressions in the game for Scriptw to compile.
export function stageHud(out, sourceGame, requestedWholeUi=false) {
  // A game whose web-view UI is not the lowerable JSX (Midway's DOM shell) ships it beside as src/ui-css.
  const uiName=existsSync(join(dirname(sourceGame),"ui-css","GameUi.tsx"))?"ui-css":"ui";
  const ui=join(dirname(sourceGame),uiName);const file=join(ui,existsSync(join(ui,"Hud.tsx"))?"Hud.tsx":"GameUi.tsx");
  const weather=weatherHud(ui,readFileSync(file,"utf8"));
  const wholeUi=requestedWholeUi&&!weather&&file!==join(ui,"GameUi.tsx");
  function parse(path) {
  const file=path;
  const result=ts.transpileModule((weather&&path===join(ui,"Hud.tsx")?weather.source:readFileSync(file,"utf8")),{
    fileName:file,reportDiagnostics:true,
    compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ESNext,
      jsx:ts.JsxEmit.React,jsxFactory:"__element",jsxFragmentFactory:"__fragment"}
  });
  if(result.diagnostics?.length) throw new Error("TN_HUD_SYNTAX "+file+": "+ts.flattenDiagnosticMessageText(result.diagnostics[0].messageText," "));
  return ts.createSourceFile(file+".js",result.outputText,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  }
  const source=parse(file);
  const fail=node=>{
    const detail=node?.getText().slice(0,100).replace(/\s+/gu," ")??"missing Hud";
    // PRD-1003: record and keep lowering, so one census run lists every construct.
    if(censusMode()){
      const tsx=node?.getSourceFile().fileName.replace(/\.js$/u,"")??file;
      // The node comes from the transpiled module: find its first line in the authored file.
      const authored=existsSync(tsx)?readFileSync(tsx,"utf8"):"";
      const at=authored.indexOf(detail.split(" ").slice(0,4).join(" "));
      census.hole("hud","TN_HUD_UNSUPPORTED",relative(dirname(sourceGame),tsx)+(at<0?"":":"+authored.slice(0,at).split("\n").length),detail);
      return;
    }
    throw new Error("TN_HUD_UNSUPPORTED "+file+" "+detail);
  };
  const entry=wholeUi?parse(join(dirname(file),"GameUi.tsx")):source;
  if(wholeUi){
    const main=parse(join(dirname(file),"main.tsx"));
    const root=main.statements.find(s=>ts.isExpressionStatement(s)&&ts.isCallExpression(s.expression)&&s.expression.expression.name?.text==="render");
    const child=root?.expression.arguments[0];
    if(!child||!ts.isCallExpression(child)||child.expression.getText()!=="__element"||
       child.arguments.length!==2||child.arguments[0].getText()!=="GameUi"||child.arguments[1].kind!==ts.SyntaxKind.NullKeyword)fail(root);
  }
  const component=entry.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text===(wholeUi?"GameUi":"Hud"));
  if(!component?.body||component.parameters.length){fail(component);if(!component?.body)return {interactive:false,range:false,weather:false};}
  const fields=new Set();
  const helpers=new Map();
  const constants=new Map();
  // Load named relative imports as syntax, without executing the game at build time.
  const imports=new Map();
  const importedModules=new Map();
  const runtimeImports=new Map();
  // A pure module shared only by panels is absent from the scene graph.
  // Preserve the staged scene's existing modules and their native rewrites.
  function stagePanelImport(src){
    if(!wholeUi||!src.startsWith(uiName+"/")||!src.endsWith(".js"))return;
    const local=src.slice(0,-3)+".ts";
    const target=join(out,"kit/src",local);
    if(!existsSync(target)){
      mkdirSync(dirname(target),{recursive:true});
      copyFileSync(join(dirname(sourceGame),local),target);
    }
  }
  const tables=new Map();
  function runtimeName(node){
    const name=node.getText();
    const src=importedModules.get(name);
    if(!src||src.startsWith("..")||!src.endsWith(".js")){fail(node);return name;}
    stagePanelImport(src);
    runtimeImports.set(name,'import {'+name+'} from '+quote("./kit/src/"+src)+';');
    return name;
  }
  // Keep original typed declarations for data and calculations shared by
  // components. Resolve their relative imports into the staged game, where
  // the scene already owns the same modules. No JSX or host hooks cross.
  const originals=new Map();
  function original(node){
    const path=node.getSourceFile().fileName.replace(/\.js$/u,"");
    if(!originals.has(path))originals.set(path,ts.createSourceFile(path,readFileSync(path,"utf8"),ts.ScriptTarget.Latest,true));
    return originals.get(path);
  }
  function include(node,name){
    const module=original(node);
    if(runtimeImports.has(name))return true;
    for(const s of module.statements){
      if(ts.isImportDeclaration(s)){
        const item=s.importClause?.namedBindings?.elements?.find(i=>i.name.text===name);
        if(!item||!s.moduleSpecifier.text.startsWith("."))continue;
        const src=relative(dirname(sourceGame),join(dirname(module.fileName),s.moduleSpecifier.text));
        if(src.startsWith("..")||!src.endsWith(".js")){fail(item);continue;}
        stagePanelImport(src);
        runtimeImports.set(name,"import "+(s.importClause.isTypeOnly?"type ":"")+"{"+item.getText()+"} from "+quote("./kit/src/"+src)+";");
        return true;
      }
      if(!(ts.isVariableStatement(s)&&s.declarationList.declarations.some(d=>d.name.getText()===name))&&!((ts.isFunctionDeclaration(s)||ts.isTypeAliasDeclaration(s))&&s.name?.text===name))continue;
      const refs=new Set();
      function visit(n){
        if(ts.isJsxElement(n)||ts.isJsxFragment(n)||ts.isJsxSelfClosingElement(n))fail(n);
        if(ts.isIdentifier(n)&&n.text!==name&&n.text!=="GameState"&&!(ts.isPropertyAccessExpression(n.parent)&&n.parent.name===n))refs.add(n.text);
        ts.forEachChild(n,visit);
      }
      visit(s);
      if(active.has(s)){fail(s);return true;}
      active.add(s);
      for(const ref of refs)include(node,ref);
      active.delete(s);
      runtimeImports.set(name,s.getText());
      return true;
    }
    return false;
  }
  let downTarget;
  let ranges=!!weather;
  let viewport=false;
  const moduleConstants=new Map();
  const constant=(node,name)=>moduleConstants.get(node.getSourceFile())?.get(name)??constants.get(name);
  for(const s of new Set([...source.statements,...entry.statements])){
    if(!ts.isImportDeclaration(s)||!s.moduleSpecifier.text.startsWith("."))continue;
    const stem=join(dirname(file),s.moduleSpecifier.text.replace(/\.js$/u,""));
    const module=parse(stem+(existsSync(stem+".ts")?".ts":".tsx"));
    const local=new Map();
    for(const statement of module.statements){
      if(ts.isVariableStatement(statement)&&statement.declarationList.flags&ts.NodeFlags.Const)
        for(const d of statement.declarationList.declarations)if(ts.isIdentifier(d.name))local.set(d.name.text,d.initializer);
    }
    moduleConstants.set(module,local);
    if(existsSync(stem+".tsx"))for(const statement of module.statements)if(ts.isFunctionDeclaration(statement)&&statement.name) helpers.set(statement.name.text,statement);
    const names=s.importClause?.namedBindings;
    if(!names||!ts.isNamedImports(names)||s.importClause.name){fail(s);continue;}
    for(const item of names.elements){
      if(item.propertyName){fail(item);continue;}
      const name=item.name.text;
      const declaration=module.statements.find(d=>d.name?.text===name||d.declarationList?.declarations.some(c=>c.name.getText()===name));
      if(!declaration||!declaration.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword)){fail(item);continue;}
      imports.set(name,declaration);
      if(existsSync(stem+".ts"))importedModules.set(name,relative(dirname(sourceGame),stem+".js"));
    }
  }
  for(const s of [...source.statements,...imports.values()]){
    if(ts.isImportDeclaration(s)&&s.moduleSpecifier.text.startsWith("."))continue;
    if(s===component)continue;
    if(ts.isImportDeclaration(s)&&s.moduleSpecifier.text==="react"&&s.importClause?.namedBindings?.elements?.every(n=>["useState","useEffect"].includes(n.name.text)))continue;
    if(ts.isImportDeclaration(s)&&s.moduleSpecifier.text==="@threenative/ui")continue;
    if(ts.isImportDeclaration(s)&&s.moduleSpecifier.text==="react"&&s.importClause?.namedBindings?.elements?.every(i=>["useRef","useState"].includes(i.name.text)))continue;
    if(ts.isFunctionDeclaration(s)&&s.parameters.length===1&&
      s.body?.statements.length===1&&ts.isReturnStatement(s.body.statements[0])){
      const call=s.body.statements[0].expression;
      if(call&&ts.isCallExpression(call)&&call.expression.getText()==="useUiState"&&call.arguments.length===1){
        const selector=call.arguments[0];
        if(ts.isArrowFunction(selector)&&ts.isElementAccessExpression(selector.body)&&
          selector.body.expression.getText()===selector.parameters[0]?.name.getText()&&
          selector.body.argumentExpression.getText()===s.parameters[0].name.getText()){
          fields.add(s.name.text);
          helpers.delete(s.name.text);
          continue;
        }
      }
    }
    if(ts.isFunctionDeclaration(s)&&s.name&&s.body){helpers.set(s.name.text,s);continue;}
    if(ts.isVariableStatement(s)&&s.declarationList.flags&ts.NodeFlags.Const){
      for(const d of s.declarationList.declarations){
        if(!ts.isIdentifier(d.name)||!d.initializer){fail(d);continue;}
        constants.set(d.name.text,d.initializer);
      }
      continue;
    }
    fail(s);
  }
  const quote=JSON.stringify;
  const declarations=[];
  const locals=[];
  const lines=[];
  const names=new Set();
  if(weather)for(const name of ["weatherCustom","weatherLoading","toast","toastVisible"]) names.add(name);
  const lookups=new Set();
  const stateNames=new Set();
  let slots=new Map();
  const siblings=new Map();
  const mounts=new Map();
  function mountChild(parent,id,mount,show){
    if(!siblings.has(parent))siblings.set(parent,[]);
    siblings.get(parent).push({id,mount,show,line:lines.length,row});
  }
  const unwrap=n=>ts.isParenthesizedExpression(n)?unwrap(n.expression):n;
  // Inline a pure helper with a fresh lexical scope per call. No runtime JSX or eval.
  const active=new Set();
  let interactive=false;
  // An object payload (Midway's { kind: ... } intents) widens the action payload from a string.
  let objectPayload=false;
  const changes=[];
  const setters=new Map();
  let modifiers=false;
  let fullscreen=false;
  let canvas=false;
  // This hook memoizes a whole state snapshot by a derived key. The native
  // HUD already diffs each rendered field against its last published value.
  function memoizedSnapshot(fn){
    const body=fn?.body?.statements;
    if(body?.length!==2||!ts.isReturnStatement(body[1]))return false;
    const ref=body[0].declarationList?.declarations[0];
    const read=body[1].expression;
    const result=read?.arguments?.[0]?.body?.statements?.at(-1);
    return ref?.initializer?.expression?.getText()==="useRef"&&read?.expression?.getText()==="useUiState"&&result?.expression?.getText()===ref.name.text+".current.state";
  }
  const intent=Symbol("useUiIntent");
  function isIntent(n){return ts.isCallExpression(n)&&n.expression.getText()==="useUiIntent"&&!n.arguments.length;}
  // A chain assigning one optional JSX child. Preserve first-match order.
  function assignBranches(statement){
    let arm=statement;
    let prior="";
    while(arm){
      const test=ts.isIfStatement(arm)?expression(arm.expression):"true";
      let body=ts.isIfStatement(arm)?arm.thenStatement:arm;
      arm=ts.isIfStatement(arm)?arm.elseStatement:undefined;
      if(ts.isBlock(body)&&body.statements.length===1)body=body.statements[0];
      if(!ts.isExpressionStatement(body)||!ts.isBinaryExpression(body.expression)||body.expression.operatorToken.kind!==ts.SyntaxKind.EqualsToken){fail(body);continue;}
      const list=slots.get(body.expression.left.getText());
      if(!Array.isArray(list)){fail(body);continue;}
      list.push({test:"("+prior+test+")",node:body.expression.right});
      prior+="!("+test+")&&";
    }
  }
  const counters=new Set();
  let local=0;
  let row=0;
  // In a subscribed panel keep the original typed calculations together:
  // e.g. filtered queues and lists assembled in successive branches.
  const reset=[];
  const paddedLists=new Set();
  const panelRanges=[];
  function panel(fn,emit){
    const body=fn.body.statements;
    if(wholeUi&&fn.name?.text==="StressPanel"){
      // Native stressReport publishes the same snapshot to TN_STRESS_REPORT.
      // The browser effect just mirrors that snapshot to DevTools.
      const typed=original(fn).statements.find(d=>ts.isFunctionDeclaration(d)&&d.name?.text==="StressPanel");
      if(!typed?.body||!ts.isBlock(typed.body)){fail(fn);return false;}
      const calc=typed.body.statements.slice(6,-1);
      if(body.length!==10||body[3].getText().replace(/\s/g,"")!=="useEffect(()=>{globalThis.__TN_STRESS__=report;},[report]);"||
        !calc.every(ts.isVariableStatement)||calc.map(s=>s.declarationList.declarations[0].name.getText()).join()!=="m,ms,rows"){fail(fn);return false;}
      for(const s of body.slice(0,3)){
        const d=s.declarationList.declarations[0];
        slots.set(d.name.text,d.name.text);
        lines.push("const "+d.name.text+"="+expression(d.initializer)+";");
      }
      lines.push("function metrics(report:GameState['stress']):[string,string][]{if(report===null)return [];",
        ...calc.map(s=>s.getText()),"return rows;}","const rows=metrics(report);");
      slots.set("rows","rows");
      const active="!("+expression(body[4].expression)+")";
      const warm=expression(body[5].expression);
      emit(body[5].thenStatement.expression,active+"&&"+warm);
      emit(body.at(-1).expression,active+"&&!"+warm);
      return true;
    }
    if(!wholeUi||fn.parameters.length)return false;
    const read=body[0].declarationList?.declarations[0]?.initializer?.expression?.getText();
    // A panel with several field selectors can also close over them in a
    // local projection. Keep the typed function and its captured locals.
    const projected=read==="useUiState"&&body.some(s=>s.declarationList?.declarations.some(d=>d.initializer&&ts.isArrowFunction(d.initializer)&&ts.isBlock(d.initializer.body)));
    const grouped=read==="useUiState"&&body.some(s=>ts.isForOfStatement(s)&&s.statement.expression?.expression?.name?.text==="set");
    if(!projected&&!grouped&&(!body.some(s=>s.getText().includes(".map(")&&!ts.isReturnStatement(s))||!memoizedSnapshot(helpers.get(read))))return false;
    const source=original(fn).statements.find(d=>ts.isFunctionDeclaration(d)&&d.name?.text===fn.name.text);
    const panel=source.body.statements;
    const live=panel[0].declarationList.declarations[0].name.getText();
    const seen=new Set();
    const collect=n=>{
      if(ts.isIdentifier(n)&&!seen.has(n.text)&&!(ts.isPropertyAccessExpression(n.parent)&&n.parent.name===n))include(n,n.text);
      if(ts.isJsxElement(n)||ts.isJsxSelfClosingElement(n)||ts.isReturnStatement(n)&&ts.isBlock(n.parent)&&n.parent===source.body)fail(n);
      ts.forEachChild(n,collect);
    };
    lines.push(projected?"{":"{const "+live+"=__state;");
    slots.set(live,live);
    seen.add(live);
    for(const statement of panel.slice(projected?0:1,-1)){
      if(ts.isVariableStatement(statement)){
        const [d]=statement.declarationList.declarations;
        const init=d.initializer;
        const name=d.name.getText();
        if(projected&&init?.getText().includes("useUiState")){
          if(!ts.isIdentifier(d.name)||statement.declarationList.declarations.length!==1){fail(d);continue;}
          lines.push("const "+name+"="+expression(init)+";");
          seen.add(name);
          slots.set(name,name);
          continue;
        }
        if(init&&isIntent(init)){slots.set(name,intent);continue;}
        if(ts.isArrayBindingPattern(d.name)&&init?.expression?.getText()==="useState"&&init.arguments.length===1&&ts.isStringLiteral(init.arguments[0])){
          const [value,setter]=d.name.elements.map(item=>item.name.getText());
          const field="__field"+(++local);
          declarations.push("let "+field+"="+quote(init.arguments[0].text)+";","const "+field+"Updates=new Map<number,string>();");
          changes.push("const "+field+"Value="+field+"Updates.get(id);if("+field+"Value!==undefined)"+field+"="+field+"Value;");
          reset.push(field+"Updates.clear();");
          lines.push("const "+value+"="+field+";");
          setters.set(setter,field);
          slots.set(value,value);
          continue;
        }
        if(init&&ts.isArrowFunction(init)&&setters.has(init.body.expression?.getText())){
          slots.set(name,init);
          continue;
        }
        if(!ts.isIdentifier(d.name)||statement.declarationList.declarations.length!==1){fail(d);continue;}
        slots.set(name,name);
        seen.add(name);
      }else if(grouped&&ts.isForOfStatement(statement)&&!statement.awaitModifier&&ts.isExpressionStatement(statement.statement)&&statement.statement.expression.expression?.name?.text==="set"){
        // Keep source insertion order when a repeated item updates an existing key.
      }else if(ts.isIfStatement(statement)&&statement.thenStatement.expression?.kind===ts.SyntaxKind.NullKeyword&&statement.expression.getText()===live+" === undefined")continue;
      else if(!ts.isIfStatement(statement)){fail(statement);continue;}
      collect(statement);
      lines.push(statement.getText());
    }
    emit(body.at(-1).expression);
    lines.push("}");
    return true;
  }
  function inline(fn,bindings,emit){
    if(active.has(fn)){fail(fn);return "undefined";}
    active.add(fn);
    const outer=slots;
    slots=bindings;
    if(!ts.isBlock(fn.body)){
      const value=emit(fn.body);
      slots=outer;
      active.delete(fn);
      return value;
    }
    let body=fn.body.statements;
    if(fn.name?.text==="Toast" && body.length===3 && body[1].getText().includes("state.toastId")){
      const effect=body[1].getText().replaceAll(/\s/g,"");
      const delay=effect.match(/setTimeout\(\(\)=>setShown\(false\),(\d+)\)/)?.[1];
      if(!delay||!effect.includes("if(state.toastId===0)return;setShown(true);")||!effect.includes("[state.toastId]"))fail(fn);
      declarations.push("let __toastId=0;let __until=0;");
      locals.push("if(__state.toastId!==__toastId){__toastId=__state.toastId;if(__toastId!==0)__until=__now+"+delay+";}");
      slots.set("shown","(__now<__until)");
      body=body.slice(2);
    }
    if(fn.name?.text==="Help" && body.length===2 && body[0].getText().includes("onClose")){
      const effect=body[0].getText().replaceAll(/\s/g,"");
      const call=slots.get("onClose")?.callback?.body;
      if(!effect.includes('if(event.key==="Escape")onClose();')||!ts.isCallExpression(call)||!setters.has(call.expression.getText())||call.arguments[0]?.getText()!=="false")fail(fn);
      else{locals.push("if(__escape)"+setters.get(call.expression.getText())+"=false;");body=body.slice(1);}
    }
    if(fn.name?.text==="Range" && slots.get("send")===intent){
      const text=fn.getText().replaceAll(/\s/g,"");
      if(row||!text.includes("const[local,setLocal]=useState(value);const[dragging,setDragging]=useState(false);useEffect(()=>{if(!dragging)setLocal(value);},[dragging,value]);")||!text.includes('send("set",{key:id,value:next})'))fail(fn);
      ranges=true;
      const index=++local;
      declarations.push("let __range"+index+": number|undefined=undefined;");
      slots.set("local","(__range"+index+"??"+slots.get("value")+")");
      slots.set("__range",index);
      body=body.slice(3);
    }
    if(emit!==expression&&panel(fn,emit)){
      slots=outer;
      active.delete(fn);
      return;
    }
    const guards=[];
    for(const s of body.slice(0,-1)){
      if(ts.isIfStatement(s)&&!s.elseStatement){
        const arm=ts.isBlock(s.thenStatement)&&s.thenStatement.statements.length===1?s.thenStatement.statements[0]:s.thenStatement;
        if(ts.isReturnStatement(arm)&&arm.expression){
        guards.push([expression(s.expression),arm.expression]);
        continue;
      }
      }
      if(ts.isIfStatement(s)){assignBranches(s);continue;}
      if(emit!==expression&&ts.isExpressionStatement(s)&&ts.isBinaryExpression(s.expression)&&s.expression.operatorToken.kind===ts.SyntaxKind.PlusEqualsToken){
        const counter=slots.get(s.expression.left.getText());
        if(!counters.has(counter)){fail(s);continue;}
        lines.push(counter+"+="+expression(s.expression.right)+";");
        continue;
      }
      if(ts.isForOfStatement(s)&&!s.awaitModifier&&ts.isBlock(s.statement)&&s.statement.statements.length===1){
        const decl=s.initializer.declarations?.[0];
        const test=s.statement.statements[0];
        const add=test.thenStatement?.expression;
        const counter=slots.get(add?.left?.getText());
        if(!decl||!ts.isIdentifier(decl.name)||!ts.isIfStatement(test)||test.elseStatement||!counters.has(counter)||add?.operatorToken?.kind!==ts.SyntaxKind.PlusEqualsToken){fail(s);continue;}
        const items=expression(s.expression);
        const prior=slots;
        slots=new Map(slots).set(decl.name.text,"__index");
        lines.push("for(const __index of "+items+")if("+expression(test.expression)+")"+counter+"+="+expression(add.right)+";");
        slots=prior;
        continue;
      }
      if(!ts.isVariableStatement(s)){fail(s);continue;}
      if(s.declarationList.flags&ts.NodeFlags.Let){
        const [d]=s.declarationList.declarations;
        if(s.declarationList.declarations.length!==1||!ts.isIdentifier(d.name)||!d.initializer){fail(s);continue;}
        if(emit!==expression&&ts.isNumericLiteral(d.initializer)){
          const id="__counter"+(++local);
          counters.add(id);
          lines.push("let "+id+"="+d.initializer.text+";");
          slots.set(d.name.text,id);
          continue;
        }
        if(d.initializer.kind!==ts.SyntaxKind.NullKeyword){fail(s);continue;}
        slots.set(d.name.text,[]);
        continue;
      }
      if(!(s.declarationList.flags&ts.NodeFlags.Const)){fail(s);continue;}
      for(const d of s.declarationList.declarations){
        const init=d.initializer;
        if(!init){fail(d);continue;}
        if(ts.isCallExpression(init)&&memoizedSnapshot(helpers.get(init.expression.getText()))){
          if(!ts.isIdentifier(d.name)){fail(d);continue;}
          slots.set(d.name.text,"__state");
          continue;
        }
        if(ts.isArrayBindingPattern(d.name)&&ts.isCallExpression(init)&&init.expression.getText()==="useState"){
          const [value,setter]=d.name.elements;
          if(row||d.name.elements.length!==2||!value?.name||!setter?.name||init.arguments.length!==1||![ts.SyntaxKind.FalseKeyword,ts.SyntaxKind.TrueKeyword].includes(init.arguments[0].kind)){fail(d);continue;}
          const field="__flag"+(++local);
          declarations.push("let "+field+"="+expression(init.arguments[0])+";");
          slots.set(value.name.text,field);
          setters.set(setter.name.text,field);
          continue;
        }
        if(ts.isArrayBindingPattern(d.name)&&(ts.isPropertyAccessExpression(init)||ts.isIdentifier(init))){
          const tuple=expression(init);
          for(const [i,part] of d.name.elements.entries()){
            if(!ts.isBindingElement(part)||!ts.isIdentifier(part.name)||part.initializer||part.dotDotDotToken){fail(part);continue;}
            slots.set(part.name.text,"("+tuple+")["+i+"]");
          }
          continue;
        }
        // Snapshot per-row values once. A component may read the same parsed
        // cell several times in a label, class and visibility condition.
        if(emit!==expression&&ts.isArrayBindingPattern(d.name)&&ts.isCallExpression(init)&&helpers.has(init.expression.getText())){
          const value="__tuple"+(++local);
          lines.push("const "+value+"="+expression(init)+";");
          for(const [index,part] of d.name.elements.entries()){
            if(!ts.isBindingElement(part)||!ts.isIdentifier(part.name)||part.initializer||part.dotDotDotToken){fail(part);continue;}
            slots.set(part.name.text,value+"["+index+"]");
          }
          continue;
        }
        if(row&&ts.isArrayBindingPattern(d.name)&&ts.isCallExpression(init)&&ts.isPropertyAccessExpression(init.expression)&&init.expression.name.text==="split"){
          const parts="__parts"+(++local);
          lines.push("const "+parts+"="+expression(init)+";");
          for(const [i,item] of d.name.elements.entries()){
            if(!ts.isBindingElement(item)||!ts.isIdentifier(item.name)||item.dotDotDotToken||!item.initializer){fail(item);continue;}
            slots.set(item.name.text,"("+parts+"["+i+"]??"+expression(item.initializer)+")");
          }
          continue;
        }
        if(row&&ts.isObjectBindingPattern(d.name)&&ts.isCallExpression(init)&&typeof slots.get(init.expression.getText())==="string"){
          const result="__projection"+(++local);
          lines.push("const "+result+"="+slots.get(init.expression.getText())+"("+init.arguments.map(expression).join(",")+");");
          for(const field of d.name.elements){
            if(!ts.isIdentifier(field.name)||field.initializer||field.propertyName||field.dotDotDotToken){fail(field);continue;}
            slots.set(field.name.text,result+"."+field.name.text);
          }
          continue;
        }
        if(!ts.isIdentifier(d.name)){fail(d);continue;}
        if(emit!==expression&&isList(init)&&init.expression.getText()==="Array.from"&&!init.getText().includes("__element(")){
          const [size,fn]=init.arguments;
          if(!ts.isObjectLiteralExpression(size)||size.properties[0]?.name?.text!=="length"||!fn||!ts.isArrowFunction(fn)||fn.parameters.length!==2){fail(init);continue;}
          const id="__list"+(++local);
          let body=inline(fn,new Map(slots).set(fn.parameters[1].name.getText(),"__index"),expression);
          // The display may reserve more slots than the published array.
          // Keep empty positions explicit instead of narrowing them to records.
          if(ts.isElementAccessExpression(fn.body)&&fn.body.argumentExpression.getText()===fn.parameters[1].name.getText()){
            paddedLists.add(id);
            body="__index<("+expression(fn.body.expression)+").length?"+body+":undefined";
          }
          lines.push("const "+id+"=Array.from({length:"+expression(size.properties[0].initializer)+"},(_,__index)=>"+body+");");
          slots.set(d.name.text,id);
        }else if(isIntent(init))slots.set(d.name.text,intent);
        else if(ts.isArrowFunction(init)||isList(init))slots.set(d.name.text,init);
        else {
          const value=expression(init);
          // A repeated optional call loses the narrowing established by its JSX guard.
          if(emit!==expression&&((row&&!guards.length)||(ts.isCallExpression(init)&&lookups.has(value)))){
            const cell="__cell"+(++local);
            if(lookups.has(value))lookups.add(cell);
            const when=guards.map(([test])=>"!("+test+")").join("&&");
            lines.push("const "+cell+"="+(when?when+"?"+value+":undefined":value)+";");
            slots.set(d.name.text,cell);
          }else slots.set(d.name.text,value);
        }
      }
    }
    const result=body.at(-1);
    if(!result||!ts.isReturnStatement(result)||!result.expression){fail(fn);slots=outer;active.delete(fn);return "undefined";}
    let value;
    if(emit===expression){
      value=expression(result.expression);
      for(const [test,yes] of guards.reverse())value="("+test+"?"+expression(yes)+":"+value+")";
      if(guards.some(([,arm])=>arm.getText()==="undefined"))lookups.add(value);
    }else{
      let live="";
      for(const [test,arm] of guards){
        if(arm.kind!==ts.SyntaxKind.NullKeyword)emit(arm,live+test);
        live+="!("+test+")&&";
      }
      if(result.expression.kind!==ts.SyntaxKind.NullKeyword)emit(result.expression,live.slice(0,-2));
    }
    slots=outer;
    active.delete(fn);
    return value;
  }
  function isList(n){
    return ts.isCallExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&
      (n.expression.name.text==="map"||n.expression.getText()==="Array.from");
  }
  function expression(n){
    if(ts.isArrayLiteralExpression(n)&&n.elements.every(ts.isStringLiteral))return "["+n.elements.map(expression).join(",")+"]";
    if(n.kind===ts.SyntaxKind.NullKeyword)return "null";
    if(ts.isPropertyAccessExpression(n)&&n.getText()==="window.innerHeight"){
      viewport=true;
      return "__height";
    }
    if(n.kind===ts.SyntaxKind.TrueKeyword||n.kind===ts.SyntaxKind.FalseKeyword)return n.getText();
    if(ts.isPrefixUnaryExpression(n)&&[ts.SyntaxKind.MinusToken,ts.SyntaxKind.ExclamationToken].includes(n.operator))
      return "("+ts.tokenToString(n.operator)+expression(n.operand)+")";
    if(ts.isObjectLiteralExpression(n))return "{"+n.properties.map(p=>{
      if(ts.isShorthandPropertyAssignment(p))return p.name.text+":"+expression(p.name);
      if(!ts.isPropertyAssignment(p)||!ts.isIdentifier(p.name)){fail(p);return "";}
      return p.name.text+":"+expression(p.initializer);
    }).filter(Boolean).join(",")+"}";
    if(ts.isStringLiteralLike(n))return quote(n.text);
    if(ts.isNumericLiteral(n))return n.text;
    if(ts.isIdentifier(n)&&slots.has(n.text)){
      const value=slots.get(n.text);
      if(typeof value!=="string"){fail(n);return "undefined";}
      return value;
    }
    if(ts.isPropertyAccessExpression(n)&&n.getText()==="Math.PI")return "Math.PI";
    if(ts.isPropertyAccessExpression(n)&&stateNames.has(n.expression.getText()))return "__state."+n.name.text;
    if(ts.isIdentifier(n)&&(names.has(n.text)||n.text==="undefined"))return n.text;
    if(ts.isIdentifier(n)&&constant(n,n.text)){
      const value=constant(n,n.text);
      if(imports.has(n.text)&&ts.isObjectLiteralExpression(value))return runtimeName(n);
      if(ts.isCallExpression(value)&&(ts.isArrowFunction(unwrap(value.expression))||value.expression.getText()==="Object.fromEntries")&&include(n,n.text))return n.text;
      if(active.has(value)){fail(value);return "undefined";}
      active.add(value);
      const result=expression(value);
      active.delete(value);
      return result;
    }
    if(ts.isIdentifier(n)&&include(n,n.text))return n.text;
    const record=(ts.isElementAccessExpression(n)||ts.isPropertyAccessExpression(n))&&constant(n,n.expression.getText());
    if(record&&imports.has(n.expression.getText())&&ts.isElementAccessExpression(n)&&ts.isObjectLiteralExpression(record)&&record.properties.some(p=>ts.isObjectLiteralExpression(p.initializer)&&p.initializer.properties.some(q=>!ts.isPropertyAssignment(q)||!ts.isLiteralExpression(q.initializer))))return runtimeName(n.expression)+"["+expression(n.argumentExpression)+" as keyof typeof "+n.expression.getText()+"]";
    if(record&&ts.isArrayLiteralExpression(record)&&ts.isElementAccessExpression(n))
      return "["+record.elements.map(expression).join(",")+"]["+expression(n.argumentExpression)+"]";
    if(record&&ts.isObjectLiteralExpression(record)){
      if(ts.isPropertyAccessExpression(n)){
        const prop=record.properties.find(p=>p.name?.text===n.name.text);
        if(!prop||!ts.isPropertyAssignment(prop)){fail(n);return "undefined";}
        return expression(prop.initializer);
      }
      const index=expression(n.argumentExpression);
      const key=record.properties.every(p=>p.name&&ts.isIdentifier(p.name))?"String("+index+")":index;
      // Large inline string tables repeated in several icons can exceed
      // TypeScript's control-flow limit. Share a single typed lookup.
      if(record.properties.length>12&&record.properties.every(p=>ts.isPropertyAssignment(p)&&ts.isIdentifier(p.name)&&ts.isStringLiteral(p.initializer))){
        if(!tables.has(record)){
          const name="__lookup"+tables.size;
          tables.set(record,name);
          declarations.push("function "+name+"(key:string):string|undefined{",
            ...record.properties.map(p=>"if(key==="+quote(p.name.text)+")return "+quote(p.initializer.text)+";"),
            "return undefined;}");
        }
        const result=tables.get(record)+"("+key+")";
        lookups.add(result);
        return result;
      }
      const lookup=record.properties.reduceRight((otherwise,p)=>{
        if(!ts.isPropertyAssignment(p)){fail(p);return otherwise;}
        const name=ts.isComputedPropertyName(p.name)?expression(p.name.expression):ts.isNumericLiteral(p.name)?p.name.text:quote(p.name.text);
        return "("+key+"==="+name+"?"+expression(p.initializer)+":"+otherwise+")";
      },"undefined");
      lookups.add(lookup);
      return lookup;
    }
    if(ts.isArrayLiteralExpression(n))return "["+n.elements.map(expression).join(",")+"]";
    if(ts.isElementAccessExpression(n))return "("+expression(n.expression)+")["+expression(n.argumentExpression)+"]";
    if(ts.isPropertyAccessExpression(n)){
      const base=expression(n.expression);
      // Keep a missing table key undefined for ?? and ?. . Only narrow the
      // lookup where the original component unconditionally reads a field.
      const access=n.questionDotToken?"?.":lookups.has(base)?"!.":".";
      return (ts.isIdentifier(n.expression)&&base===n.expression.text?base:"("+base+")")+access+n.name.text;
    }
    if(ts.isParenthesizedExpression(n))return "("+expression(n.expression)+")";
    if(ts.isBinaryExpression(n)&&n.operatorToken.kind===ts.SyntaxKind.EqualsEqualsEqualsToken&&n.right.kind===ts.SyntaxKind.NullKeyword){
      const list=slots.get(n.left.getText());
      if(!Array.isArray(list))return "("+expression(n.left)+"===null)";
      if(!list.length){fail(n);return "true";}
      return "!("+list.map(b=>b.test).join("||")+")";
    }
    if(ts.isBinaryExpression(n)&&n.operatorToken.kind===ts.SyntaxKind.EqualsEqualsToken&&n.right.kind===ts.SyntaxKind.NullKeyword)return "("+expression(n.left)+"==null)";
    if(ts.isBinaryExpression(n)&&["|","&","<<","??","===","!==",">","<",">=","<=","+","-","*","/","%","&&","||"].includes(n.operatorToken.getText()))
      return "("+expression(n.left)+" "+n.operatorToken.getText()+" "+expression(n.right)+")";
    if(ts.isConditionalExpression(n)&&expression(n.condition)==="undefined")return expression(n.whenFalse);
    if(ts.isConditionalExpression(n)){
      const branch="("+expression(n.condition)+"?"+expression(n.whenTrue)+":"+expression(n.whenFalse)+")";
      if(n.whenFalse.getText()==="undefined"||n.whenTrue.getText()==="undefined")lookups.add(branch);
      return branch;
    }
    if(ts.isTemplateExpression(n))return "("+quote(n.head.text)+n.templateSpans.map(span=>" + String("+expression(span.expression)+") + "+quote(span.literal.text)).join("")+")";
    if(ts.isCallExpression(n)){
      const callee=n.expression.getText();
      if(wholeUi&&!fields.has(callee)&&importedModules.has(callee)&&ts.isFunctionDeclaration(imports.get(callee)))return runtimeName(n.expression)+"("+n.arguments.map(expression).join(",")+")";
      if(callee==="useUiState"&&!n.arguments.length)return "__state";
      if(callee==="useUiState"&&n.arguments.length===1){
        const fn=n.arguments[0];
        if(ts.isArrowFunction(fn)&&fn.parameters.length===0)return inline(fn,new Map(slots),expression);
        if(!ts.isArrowFunction(fn)||fn.parameters.length!==1||!ts.isIdentifier(fn.parameters[0].name)){fail(n);return "undefined";}
        return inline(fn,new Map([[fn.parameters[0].name.text,"__state"]]),expression);
      }
      if(ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text==="reduce"&&n.arguments.length===2){
        const [fn,initial]=n.arguments;
        if(!ts.isArrowFunction(fn)||fn.parameters.length!==3||!fn.parameters.every(p=>ts.isIdentifier(p.name))){fail(n);return "undefined";}
        const args=["__acc","__entry","__at"];
        const bindings=new Map(slots);
        fn.parameters.forEach((p,i)=>bindings.set(p.name.text,args[i]));
        return "("+expression(n.expression.expression)+").reduce(("+args.join(",")+")=>"+inline(fn,bindings,expression)+","+expression(initial)+")";
      }
      if(callee==="Object.values"&&n.arguments.length===1&&ts.isIdentifier(n.arguments[0])&&include(n,n.arguments[0].text))
        return "Object.values("+n.arguments[0].text+")";
      if(ts.isPropertyAccessExpression(n.expression)&&["filter","find"].includes(n.expression.name.text)){
        const fn=n.arguments[0];
        if(!fn||!ts.isArrowFunction(fn)||fn.parameters.length!==1||!ts.isIdentifier(fn.parameters[0].name)){fail(n);return "undefined";}
        const receiver=expression(n.expression.expression);
        const outer=slots;
        slots=new Map(slots).set(fn.parameters[0].name.text,"__entry");
        const test=expression(fn.body);
        slots=outer;
        return "("+receiver+")."+n.expression.name.text+"(__entry=>"+test+")";
      }
      if(ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text==="map"&&n.arguments.length===1){
        const project=n.arguments[0];
        const receiver=n.expression.expression;
        if(!ts.isArrowFunction(project)||!ts.isIdentifier(project.body)||!ts.isObjectBindingPattern(project.parameters[0]?.name)||!project.parameters[0].name.elements.some(p=>p.name.getText()===project.body.text&&!p.propertyName)||!include(n,receiver.getText())){fail(n);return "undefined";}
        return receiver.getText()+".map(__entry=>__entry."+project.body.text+")";
      }
      const f=slots.get(callee)??constant(n,callee);const arrow=f?.callback??f;
      if(arrow&&typeof arrow!=="string"&&ts.isArrowFunction(arrow)){
        if(arrow.parameters.length!==n.arguments.length){fail(n);return "undefined";}
        const bindings=new Map(slots);
        for(const [i,p] of arrow.parameters.entries()){
          if(!ts.isIdentifier(p.name)){fail(p);continue;}
          bindings.set(p.name.text,expression(n.arguments[i]));
        }
        return inline(arrow,bindings,expression);
      }
      if(!helpers.has(callee)&&!fields.has(callee)&&ts.isIdentifier(n.expression)){
        // Keep the type annotations on a standalone helper shared by imported
        // panels. The compiler checks its body and resolves every dependency.
        const module=n.getSourceFile();
        for(const item of module.statements){
          if(!ts.isImportDeclaration(item)||!item.moduleSpecifier.text.startsWith(".")||!item.importClause?.namedBindings?.elements?.some(i=>!i.propertyName&&i.name.text===callee))continue;
          const path=join(dirname(module.fileName),item.moduleSpecifier.text.replace(/\.js$/u,".ts"));
          if(!existsSync(path)){fail(item);continue;}
          const src=ts.createSourceFile(path,readFileSync(path,"utf8"),ts.ScriptTarget.Latest,true);
          const fn=src.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text===callee&&s.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword));
          if(!fn){fail(item);continue;}
          runtimeImports.set(callee,fn.getText());
          return callee+"("+n.arguments.map(expression).join(",")+")";
        }
      }
      if(!helpers.has(callee)&&ts.isIdentifier(n.expression)&&!fields.has(callee)&&include(n,callee))
        return callee+"("+n.arguments.map(expression).join(",")+")";
      if(helpers.has(callee)){
        const fn=helpers.get(callee);
        if(fn.body.statements.some(s=>ts.isExpressionStatement(s)||ts.isReturnStatement(s)&&s.expression&&ts.isArrayLiteralExpression(s.expression)||ts.isVariableStatement(s)&&s.declarationList.declarations.some(d=>ts.isArrayBindingPattern(d.name)))&&include(n,callee))return callee+"("+n.arguments.map(expression).join(",")+")";
        if(fn.parameters.length!==n.arguments.length){fail(n);return "undefined";}
        return inline(fn,new Map(fn.parameters.map((p,i)=>{
          if(!ts.isIdentifier(p.name)||p.initializer){fail(p);return ["__bad"+i,"undefined"];}
          return [p.name.text,expression(n.arguments[i])];
        })),expression);
      }
      // The V8 player links no ICU, so a bare toLocaleString() prints the number as String() does
      // on every build host; the build host's locale would group digits V8 never groups.
      if(ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text==="toLocaleString"&&!n.arguments.length)
        return "String("+expression(n.expression.expression)+")";
      if(ts.isPropertyAccessExpression(n.expression)&&["startsWith","toLocaleString","toUpperCase","toFixed","padStart","toString","repeat","join","split","slice","replace"].includes(n.expression.name.text))
        return "("+expression(n.expression.expression)+")."+n.expression.name.text+"("+n.arguments.map(expression).join(",")+")";
      if(fields.has(callee)&&n.arguments.length===1&&ts.isStringLiteral(n.arguments[0])&&/^[a-zA-Z_$][\w$]*$/u.test(n.arguments[0].text))
        return "__state."+n.arguments[0].text;
      if(["String","Number","Number.parseInt","Math.atan2","Math.sin","Math.cos","Math.tan","Math.round","Math.ceil","Math.floor","Math.min","Math.max","Math.hypot","Math.abs"].includes(callee))return callee+"("+n.arguments.map(expression).join(",")+")";
    }
    fail(n);
    return "undefined";
  }
  function style(node){
    let n=node;
    if(ts.isConditionalExpression(n)&&n.whenFalse.getText()==="undefined")
      return "("+expression(n.condition)+"?"+style(n.whenTrue)+":'')";
    if(ts.isIdentifier(n)&&constants.has(n.text))n=constants.get(n.text);
    if(!ts.isObjectLiteralExpression(n)||!n.properties.length){fail(n);return "''";}
    return n.properties.map(p=>{
      if(!ts.isPropertyAssignment(p)||!(ts.isIdentifier(p.name)||ts.isStringLiteral(p.name)&&p.name.text.startsWith("--"))){fail(p);return "";}
      const key=p.name.text.replaceAll(/[A-Z]/gu,c=>"-"+c.toLowerCase());
      if(ts.isNumericLiteral(p.initializer)){
        if(!["left","top","width","height","bottom","right"].includes(key)){fail(p);return "";}
        return quote(key+": "+p.initializer.text+"px");
      }
      const cssValue=expression(p.initializer);
      if(["width","height","left","right","top","bottom"].includes(key)&&ts.isBinaryExpression(p.initializer)&&[ts.SyntaxKind.PlusToken,ts.SyntaxKind.MinusToken,ts.SyntaxKind.AsteriskToken,ts.SyntaxKind.SlashToken].includes(p.initializer.operatorToken.kind))
        return quote(key+": ")+"+"+cssValue+"+'px'";
      return quote(key+": ")+"+"+cssValue;
    }).filter(Boolean).join('+"; "+');
  }
  const body=component.body.statements;
  const updates=[];
  const guards=[];
  for(const s of body.slice(0,-1)){
    if(ts.isIfStatement(s)&&!s.elseStatement&&ts.isReturnStatement(s.thenStatement)&&s.thenStatement.expression?.kind===ts.SyntaxKind.NullKeyword){
      guards.push("!("+expression(s.expression)+")");
      continue;
    }
    if(!ts.isVariableStatement(s)||!(s.declarationList.flags&ts.NodeFlags.Const)){fail(s);continue;}
    for(const d of s.declarationList.declarations){
      if(ts.isArrayBindingPattern(d.name)&&d.name.elements.length===2&&ts.isCallExpression(d.initializer)&&d.initializer.expression.getText()==="useState"){
        const [value,set]=d.name.elements.map(e=>e.name?.getText()??"");
        const init=d.initializer.arguments[0]?.getText();
        if(!value||!set||!["true","false"].includes(init)){fail(d);continue;}
        declarations.push("let "+value+"="+init+";");
        names.add(value);
        setters.set(set,value);
        continue;
      }
      if(!ts.isIdentifier(d.name)||d.name.text.startsWith("__")||!d.initializer){fail(d);continue;}
      if(ts.isCallExpression(d.initializer)&&d.initializer.expression.getText()==="useUiState"&&!d.initializer.arguments.length){
        stateNames.add(d.name.text);
        names.add(d.name.text);
        locals.push("const "+d.name.text+"=__state;");
        continue;
      }
      if(isIntent(d.initializer)){slots.set(d.name.text,intent);continue;}
      if(isList(d.initializer)){
        slots.set(d.name.text,d.initializer);
        continue;
      }
      const value=expression(d.initializer);
      if(lookups.has(value))lookups.add(d.name.text);
      locals.push("const "+d.name.text+"="+value+";");
      names.add(d.name.text);
    }
  }
  const returned=body.at(-1);
  if(!returned||!ts.isReturnStatement(returned)||!returned.expression)fail(returned);
  let next=0;
  let slot=0;
  // A repeated row uses the same mount/update paths as any other node.
  // Reserve one ID stride per index and track each text/attribute per row.
  const rowEnd=new Map();
  const owners=new Map();
  function encode(op,suffix){
    if(!row)return quote(quote(op).slice(0,-1)+suffix);
    const parts=[];
    let text="{";
    for(const [key,value] of Object.entries(op)){
      text+=quote(key)+":";
      if(typeof value==="number"&&value>=row&&value<=(rowEnd.get(row)??Number.POSITIVE_INFINITY)){
        parts.push(quote(text),"String("+value+"+__i*__stride)");
        text="";
      }else if(owners.has(row)&&typeof value==="number"&&value>=owners.get(row)&&value<row){
        parts.push(quote(text),"String("+value+"+__owner*__stride)");
        text="";
      }else text+=quote(value);
      text+=",";
    }
    return [...parts,quote(text.slice(0,-1)+suffix)].join("+");
  }
  const push=op=>"__ops.push("+encode(op,"}")+");";
  function value(op,key,code,mount){
    const k=++slot;
    const last="__last"+k+(row?"[__i]":"");
    declarations.push("let __last"+k+(row?":string[]=[];":"='';"));
    const encoded=action=>encode(action,',"'+key+'":')+"+JSON.stringify(__v"+k+")+'}'";
    const record=op.name==="style"?"(__v"+k+"===''?"+encode({...op,value:null},"}")+":"+encoded(op)+")":op.op==="text"?"("+mount+"?"+encoded(op)+":"+encoded({...op,op:"setText"})+")":encoded(op);
    lines.push("const __v"+k+"=String("+code+");",
      "if("+mount+"||__v"+k+"!=="+last+"){__ops.push("+record+");"+last+"=__v"+k+";}");
  }
  function conditional(n){
    const c=unwrap(n);
    if(ts.isBinaryExpression(c)&&c.operatorToken.kind===ts.SyntaxKind.AmpersandAmpersandToken)
      return [expression(c.left),c.right];
    if(ts.isConditionalExpression(c)&&c.whenFalse.kind===ts.SyntaxKind.NullKeyword)
      return [expression(c.condition),c.whenTrue];
    if(ts.isConditionalExpression(c)&&c.whenTrue.kind===ts.SyntaxKind.NullKeyword)
      return ["!("+expression(c.condition)+")",c.whenFalse];
    return undefined;
  }
  function emitList(childNode,id,mount,guard){
        const c=childNode;
        const call=childNode.expression;
        const receiver=constant(call,call.expression.getText())??call.expression;
        let values;
        let callback;
        let count;
        let items;
        let project;
        if(call.name.text==="map"){
          callback=childNode.arguments[0];
          if(ts.isArrayLiteralExpression(receiver)&&receiver.elements.length===1&&ts.isSpreadElement(receiver.elements[0])&&slots.has(receiver.elements[0].expression.getText()))
            items="[..."+expression(receiver.elements[0].expression)+"]";
          else if(ts.isArrayLiteralExpression(receiver)&&receiver.elements.some(ts.isSpreadElement))
            items=include(call,call.expression.getText())?call.expression.getText():runtimeName(call.expression);
          else if(ts.isArrayLiteralExpression(receiver)){
            const entries=receiver.elements.map(expression);
            if(!row&&entries.length&&(receiver.elements.every(ts.isStringLiteral)||receiver.elements.every(ts.isNumericLiteral)))
              items="["+entries.join(",")+"]";
            else values=entries;
          }
          else if(isList(receiver)&&receiver.expression.getText()==="Array.from"){
            const [size,fn]=receiver.arguments;
            if(!ts.isObjectLiteralExpression(size)||size.properties[0]?.name?.text!=="length"||!fn||!ts.isArrowFunction(fn)||fn.parameters.length!==2){fail(receiver);return;}
            count=expression(size.properties[0].initializer);
            project=fn;
          }else items=expression(receiver);
        }else {
          const length=childNode.arguments[0];
          if(!length||!ts.isObjectLiteralExpression(length)||length.properties.length!==1||length.properties[0].name?.getText()!=="length"){fail(length);return;}
          count=expression(length.properties[0].initializer);
          callback=childNode.arguments[1];
        }
        if(!callback||!ts.isArrowFunction(callback)||callback.parameters.length>2){fail(c);return;}
        if(items&&callback.parameters.length===1&&ts.isBlock(callback.body)){
          const guard=callback.body.statements[0];
          if(ts.isIfStatement(guard)&&!guard.elseStatement&&guard.thenStatement.expression?.kind===ts.SyntaxKind.NullKeyword){
            const prior=slots;
            slots=new Map(slots).set(callback.parameters[0].name.getText(),"__entry");
            items="("+items+").filter(__entry=>!("+expression(guard.expression)+"))";
            slots=prior;
          }
        }
        const outer=slots;
        function draw(item,index,first){
          slots=new Map(outer);
          for(const [i,p] of callback.parameters.entries()){
            if(ts.isArrayBindingPattern(p.name)&&i===0){
              for(const [at,field] of p.name.elements.entries()){
                if(ts.isOmittedExpression(field))continue;
                if(field.initializer||field.dotDotDotToken||!ts.isIdentifier(field.name)){fail(field);continue;}
                slots.set(field.name.text,"("+item+")["+at+"]");
              }
            }else if(ts.isIdentifier(p.name))slots.set(p.name.text,i===0?item:index);
            else fail(p);
          }
          const emit=result=>element(result,id,first,values?guard:undefined);
          if(ts.isBlock(callback.body))inline(callback,slots,emit);
          else emit(callback.body);
        }
        if(values){
          for(const [index,item] of values.entries())draw(item,String(index),mount);
        }else{
          const parentRow=row;
          if(owners.has(parentRow)){fail(c);slots=outer;return;}
          row=next+1;
          const counter="__count"+row;
          const old=counter+(parentRow?"[__owner]":"");
          const index=parentRow?"__j":"__i";
          lines.push("{");
          if(parentRow){
            // Nested lists keep their own stable slots. An earlier row growing
            // leaves the later rows and their attribute caches untouched.
            owners.set(row,parentRow);
            declarations.push("let "+counter+":number[]=[];","const __ids"+row+":number[][]=[];","let __next"+row+"=0;");
            lines.push("const __owner=__i;",
              "if(!__ids"+row+"[__owner])__ids"+row+"[__owner]=[];",
              "const __ids=__ids"+row+"[__owner]!;");
          }else declarations.push("let "+counter+"=0;");
          lines.push("if("+mount+")"+old+"=0;");
          if(items)lines.push("const __items="+items+";");
          lines.push("const __count="+(guard?"!("+guard+")?0:":"")+(items?"__items.length":"Math.max(0,Math.floor("+count+"))")+";",
            "for(let "+index+"=__count;"+index+"<"+old+";"+index+"++){"+(parentRow?"const __i=__ids[__j]!;":"")+push({op:"remove",id:row})+"}",
            "for(let "+index+"=0;"+index+"<__count;"+index+"++){const __new="+index+">="+old+";");
          if(parentRow)lines.push("if(__j>=__ids.length)__ids.push(__next"+row+"++);const __i=__ids[__j]!;");
          if(items)lines.push("const __item=__items["+index+"]"+(paddedLists.has(items)?"":"!")+";");
          const item=project?inline(project,new Map([[project.parameters[1].name.getText(),index]]),expression):items?"__item":"undefined";
          draw(item,index,"__new");
          lines.push("}",old+"=__count;","}");
          rowEnd.set(row,next);
          row=parentRow;
        }
        slots=outer;
      }
  function element(node,parent,first,show){
    const n=unwrap(node);
    const arm=conditional(n);
    if(arm){
      element(arm[1],parent,first,[show,arm[0]].filter(Boolean).join("&&"));
      return;
    }
    if(!ts.isCallExpression(n)){fail(n);return;}
    const arrow=slots.get(n.expression.getText());
    if(arrow&&ts.isArrowFunction(arrow)){
      if(arrow.parameters.length!==n.arguments.length){fail(n);return;}
      const bindings=new Map(slots);
      for(const [i,p] of arrow.parameters.entries()){
        if(!ts.isIdentifier(p.name)){fail(p);continue;}
        bindings.set(p.name.text,expression(n.arguments[i]));
      }
      inline(arrow,bindings,result=>element(result,parent,first,show));
      return;
    }
    if(n.expression.getText()!=="__element"){fail(n);return;}
    const [tag,props,...children]=n.arguments;
    if(wholeUi&&tag.getText()==="ControlsHint"){
      const attrs=ts.isObjectLiteralExpression(props)?new Map(props.properties.map(p=>[p.name.text,expression(p.initializer)])):new Map();
      if(attrs.size!==3||!["labels","device","controls"].every(k=>attrs.has(k))){fail(n);return;}
      lines.push("const __labels:Record<string,string>="+attrs.get("labels")+";const __parts:string[]=[];",
        "for(const entry of "+attrs.get("controls")+"){const binding="+attrs.get("device")+"==='keyboard'?entry.keyboard:entry.gamepad;if(binding!=='')__parts.push(binding+' '+(__labels[entry.action]??entry.action));}");
      slots.set("__hint","__parts.join(' · ')");
      const hint=ts.createSourceFile("hint.js",'__element("span",{"data-tn-controls-hint":""},__hint)',ts.ScriptTarget.Latest,true);
      element(hint.statements[0].expression,parent,first,[show,"__parts.length>0"].filter(Boolean).join("&&"));return;
    }
    if(tag.getText()==="__fragment"||wholeUi&&["UiLayer","SafeArea"].includes(tag.getText())){
      if(props.kind!==ts.SyntaxKind.NullKeyword)fail(n);
      for(const child of children){
        if(isList(child)){emitList(child,parent,first,show);continue;}
        const branch=conditional(child);
        if(branch)element(branch[1],parent,first,show?"("+show+"&&"+branch[0]+")":branch[0]);
        else element(child,parent,first,show);
      }
      return;
    }
    const component=ts.isIdentifier(tag)&&(slots.get(tag.text)?.component??tag.getSourceFile().statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text===tag.text)??helpers.get(tag.text));
    if(component){
      if(canvasEffect(component,element,parent,first,show))return;
      const fn=component;
      const emit=(result,guard)=>element(result,parent,first,[show,guard].filter(Boolean).join("&&"));
      if(fn.parameters.length===0&&props.kind===ts.SyntaxKind.NullKeyword&&!children.length){
        const start=lines.length;
        inline(fn,new Map(),emit);
        if(wholeUi&&!show&&first&&!row&&lines.length-start>100&&parent)
          panelRanges.push({start,end:lines.length,first});
        return;
      }
      const pattern=fn.parameters[0]?.name;
      if(fn.parameters.length!==1||!ts.isObjectBindingPattern(pattern)||!ts.isObjectLiteralExpression(props)){fail(n);return;}
      const bindings=new Map();
      for(const key of pattern.elements){
        if(!ts.isIdentifier(key.name)||key.dotDotDotToken||key.propertyName){fail(key);continue;}
        bindings.set(key.name.text,key.initializer?expression(key.initializer):"undefined");
      }
      for(const prop of props.properties){
        if(!ts.isPropertyAssignment(prop)){fail(prop);continue;}
        if(prop.name.text==="key")continue;
        if(!bindings.has(prop.name.text)){fail(prop);continue;}
        const argument=prop.initializer;
        const slot=ts.isIdentifier(argument)&&slots.get(argument.text);
        const component=helpers.get(argument.getText());
        if(component&&ts.isFunctionDeclaration(component)){bindings.set(prop.name.text,{component});continue;}
        bindings.set(prop.name.text,slot===intent||slot?.callback?slot:ts.isArrowFunction(argument)||slot&&ts.isArrowFunction(slot)?{callback:slot||argument,env:slots}:ts.isStringLiteral(argument)?"String("+expression(argument)+")":expression(argument));
      }
      if(children.length){
        if(!bindings.has("children"))fail(n);
        bindings.set("children",{children,outer:slots,owner:fn});
      }
      inline(fn,bindings,emit);
      return;
    }
    if(!ts.isStringLiteral(tag)||!CSS_UI_TAGS.includes(tag.text)){fail(n);return;}
    const id=++next;
    const mount=show?"__mount"+id:first;
    mounts.set(id,mount);
    const visible="__visible"+id+(row?"[__i]":"");
    if(show){
      if(row===id)fail(node);
      declarations.push("let __visible"+id+(row?":boolean[]=[];":"=false;"));
      if(parent)lines.push("if("+first+")"+visible+"=false;");
      lines.push("if("+show+"){");
      const key=ts.isObjectLiteralExpression(props)&&props.properties.find(p=>p.name?.text==="key");
      if(key&&!row){
        // A key change remounts the subtree, e.g. to replay a toast.
        const old="__key"+id;
        const current="__current"+id;
        declarations.push("let "+old+"='';");
        lines.push("const "+current+"=String("+expression(key.initializer)+");if("+visible+"&&"+old+"!=="+current+"){"+push({op:"remove",id})+visible+"=false;}"+old+"="+current+";");
      }
      lines.push("const "+mount+"=!"+visible+";"+visible+"=true;");
    }
    const init=op=>lines.push("if("+mount+")"+push(op));
    init({op:"create",id,tag:tag.text});
    if (tag.text==="canvas"){
      interactive=true;
      canvas=true;
      canvasElement({out,node:n,props,id,mount,init,lines,declarations,changes,include,sourceGame,fail});
    }else if(props.kind!==ts.SyntaxKind.NullKeyword){
      if(!ts.isObjectLiteralExpression(props))fail(props);
      else for(const p of props.properties){
        if(!ts.isPropertyAssignment(p)){fail(p);continue;}
        if(p.name.text==="key"){expression(p.initializer);continue;}
        if(p.name.text==="autoFocus"&&p.initializer.kind===ts.SyntaxKind.TrueKeyword){init({op:"attr",id,name:"autofocus",value:""});continue;}
        if(p.name.text==="disabled"||p.name.text==="open"){
          const last="__disabled"+id+(row?"[__i]":"");
          declarations.push("let __disabled"+id+(row?":boolean[]=[];":"=false;"));
          const condition=expression(p.initializer);
          const set=push({op:"attr",id,name:p.name.text,value:""});
          const unset=push({op:"attr",id,name:p.name.text,value:null});
          lines.push("if("+condition+"){if("+mount+"||!"+last+")"+set+last+"=true;}else{if(!"+mount+"&&"+last+")"+unset+last+"=false;}");
          continue;
        }
        if(weather&&p.name.text==="onChange"){
          const channel=p.initializer.text?.slice("weather".length);
          if(!weather.channels.includes(channel)&&channel!=="Quality"){fail(p);continue;}
          interactive=true;
          init({op:"listen",event:"change",id});
          if(channel==="Quality")updates.push("if(id==="+id+")return {name:'setQuality',payload:"+quote(weather.choices)+"[value]};");
          else updates.push("if(id==="+id+"){weatherCustom=true;return {name:'setWeather',payload:{"+channel+":value/100}};}");
          continue;
        }
        if(tag.text==="input" && slots.has("__range") && p.name.text.startsWith("on")){
          if(!["onBlur","onChange","onPointerDown","onPointerUp"].includes(p.name.text)){fail(p);continue;}
          if(p.name.text==="onChange"){
            interactive=true;
            init({op:"listen",event:"change",id});
            updates.push("if(id==="+id+"){__range"+slots.get("__range")+"=dragging?value:undefined;return {name:'set',payload:{key:"+slots.get("id")+",value:value}};}");
          }
          continue;
        }
        if(p.name.text==="onPointerDown"){
          const callback=p.initializer;
          const call=callback.body;
          if(!row&&tag.text==="button"&&ts.isArrowFunction(callback)&&callback.parameters.length===1&&ts.isBlock(call)){
            const [cancel,stop,invoke]=call.statements;
            const event=callback.parameters[0].name.getText();
            const prop=slots.get(invoke?.expression?.expression?.getText());
            if(call.statements.length!==3||cancel.expression?.getText()!==event+".preventDefault()"||stop.expression?.getText()!==event+".stopPropagation()"||!prop?.callback||prop.callback.parameters.length||invoke.expression.arguments.length){fail(p);continue;}
            const body=prop.callback.body;
            interactive=true;
            init({op:"listen",event:"pointerdown",id});
            if(ts.isCallExpression(body)&&prop.env.get(body.expression.getText())===intent&&body.arguments.length===1){
              lines.push("__actions.set("+id+",{name:"+expression(body.arguments[0])+",payload:undefined});");
            }else{
              const helper=body.statements?.[0]?.expression;
              const request=helpers.get(helper?.expression?.expression?.getText());
              if(body.statements?.length!==1||helper?.kind!==ts.SyntaxKind.VoidExpression||!request?.body?.getText().includes("document.documentElement.requestFullscreen(")){fail(p);continue;}
              fullscreen=true;
              lines.push("__fullscreen="+id+";");
            }
            continue;
          }
          if(!row||tag.text!=="button"||!ts.isArrowFunction(callback)||callback.parameters.length||!ts.isCallExpression(call)||!ts.isPropertyAccessExpression(call.expression)||call.expression.name.text!=="push"||call.arguments.length!==1||props.properties.some(p=>p.name?.text==="onClick")){fail(p);continue;}
          const target=runtimeName(call.expression.expression);
          if(downTarget&&downTarget!==target){fail(p);continue;}
          downTarget=target;
          interactive=true;
          init({op:"listen",event:"pointerdown",id});
          lines.push("__presses.set("+id+"+__i*__stride,"+expression(call.arguments[0])+");");
          continue;
        }
        if(p.name.text==="onClick"){
          const handler=ts.isIdentifier(p.initializer)&&slots.get(p.initializer.text);
          const callback=handler?.callback??(handler||p.initializer);
          const outer=slots;
          if(handler?.env)slots=handler.env;
          let send=callback.body;
          let guard="";
          if(send&&ts.isBlock(send)&&send.statements.length===1){
            const branch=send.statements[0];
            if(ts.isIfStatement(branch)&&!branch.elseStatement&&ts.isExpressionStatement(branch.thenStatement)){
              guard="if("+expression(branch.expression)+")";
              send=branch.thenStatement.expression;
            }
          }
          const setter=send&&ts.isCallExpression(send)&&setters.get(send.expression.getText());
          if(setter&&ts.isArrowFunction(callback)&&!callback.parameters.length&&send.arguments.length===1&&!row){
            interactive=true;
            init({op:"listen",event:"click",id});
            updates.push("if(id==="+id+"){"+setter+"="+expression(send.arguments[0])+";return undefined;}");
            slots=outer;
            continue;
          }
          if(tag.text!=="button"||!ts.isArrowFunction(callback)||callback.parameters.length>1){fail(p);slots=outer;continue;}
          send=unwrap(send);
          const change=ts.isConditionalExpression(send)?send.whenTrue:send;
          const state=slots.get(change.expression?.getText());
          let localGuard;
          if(state&&ts.isArrowFunction(state)&&setters.has(state.body.expression?.getText())){
            const field=setters.get(state.body.expression.getText());
            if(change.arguments.length!==1||state.parameters.length!==1||state.body.arguments.length!==1){fail(change);slots=outer;continue;}
            const before=slots;
            slots=new Map(slots).set(state.parameters[0].name.getText(),expression(change.arguments[0]));
            const update=expression(state.body.arguments[0]);
            slots=before;
            interactive=true;
            init({op:"listen",event:"click",id});
            localGuard=ts.isConditionalExpression(send)?expression(send.condition):undefined;
            lines.push((localGuard?"if("+localGuard+")":"")+field+"Updates.set("+id+(row?"+__i*__stride":"")+","+update+");");
            if(!localGuard){slots=outer;continue;}guard="if(!("+localGuard+"))";
            send=send.whenFalse;
          }
          if(ts.isBlock(send)){
            const [update,dispatch]=send.statements;
            const setter=update?.expression;
            const field=setters.get(setter?.expression?.getText());
            if(row||send.statements.length!==2||!field||setter.arguments.length!==1||!ts.isExpressionStatement(dispatch)){fail(p);slots=outer;continue;}
            changes.push("if(id==="+id+"&&__actions.has(id))"+field+"="+expression(setter.arguments[0])+";");
            send=dispatch.expression;
          }
          if(!ts.isCallExpression(send)||slots.get(send.expression.getText())!==intent||send.arguments.length<1||send.arguments.length>2){fail(p);slots=outer;continue;}
          const [action,payload]=send.arguments;
          if(payload&&ts.isObjectLiteralExpression(payload))objectPayload=true;
          interactive=true;
          if(!localGuard)init({op:"listen",event:"click",id});
          const disabled=props.properties.find(p=>p.name?.text==="disabled");
          const key=id+(row?"+__i*__stride":"");
          const put=(map,value)=>lines.push(guard+(disabled?"if(!("+expression(disabled.initializer)+"))":"")+map+".set("+key+",{name:"+expression(action)+",payload:"+(value?expression(value):"undefined")+"});");
          if(callback.parameters.length){
            const event=callback.parameters[0].name.getText();
            if(!payload||!ts.isConditionalExpression(payload)||payload.condition.getText()!==event+".ctrlKey || "+event+".shiftKey"){fail(p);slots=outer;continue;}
            modifiers=true;
            put("__modified",payload.whenTrue);
            put("__actions",payload.whenFalse);
          }else put("__actions",payload);
          slots=outer;
          continue;
        }
        const svg=Object.hasOwn(CSS_UI_SVG_ATTRIBUTES,p.name.text);
        const name=p.name.text==="htmlFor"?"for":svg?CSS_UI_SVG_ATTRIBUTES[p.name.text]:p.name.text==="className"?"class":p.name.text;
        if(!svg&&!["class","style","id","role","title","type","for","min","max","step","value"].includes(name)&&!name.startsWith("aria-")&&!name.startsWith("data-")){fail(p);continue;}
        const op={op:"attr",id,name};
        if(ts.isStringLiteral(p.initializer))init({...op,value:p.initializer.text});
        else if(svg&&ts.isConditionalExpression(p.initializer)&&[p.initializer.whenTrue,p.initializer.whenFalse].some(n=>n.getText()==="undefined")){
          const attr=expression(p.initializer);
          if(attr==="undefined")continue;
          const prior="__attr"+(++slot)+(row?"[__i]":"");
          declarations.push("let __attr"+slot+(row?":(string|undefined)[]=[];":":string|undefined;"));
          lines.push("{const __attr="+attr+";const __val=__attr===undefined?undefined:String(__attr);",
            "if("+mount+")"+prior+"=undefined;if(__val!=="+prior+"){__ops.push("+encode(op,',"value":')+"+JSON.stringify(__val??null)+'}');"+prior+"=__val;}}");
        }else value(op,"value",name==="style"?style(p.initializer):expression(p.initializer),mount);
      }
    }
    mountChild(parent,id,mount,show);
    init({op:"append",parent,child:id});
    childrenOf(children,id,mount,init);
    if(show)lines.push("}else if("+visible+"){"+visible+"=false;"+push({op:"remove",id})+"}");
  }
  function childrenOf(children,id,mount,init){
    for(const c of children){
      const named=ts.isIdentifier(c)&&slots.get(c.text);
      if(named?.children&&named.outer){
        const inner=slots;
        slots=named.outer;
        // A caller can nest instances of the same wrapper in its children.
        // Only a call *inside* its implementation is recursive.
        active.delete(named.owner);
        childrenOf(named.children,id,mount,init);
        active.add(named.owner);
        slots=inner;
        continue;
      }
      if(named==="undefined")continue;
      if(Array.isArray(named)){
        for(const branch of named)element(branch.node,id,mount,branch.test);
        continue;
      }
      const childNode=unwrap(named&&typeof named!=="string"?named:c);
      if(ts.isCallExpression(childNode)&&childNode.expression.getText()==="__element"){element(c,id,mount);continue;}
      const branch=conditional(c);
      if(branch){element(branch[1],id,mount,branch[0]);continue;}
      if(ts.isConditionalExpression(childNode)){
        const {condition,whenTrue,whenFalse}=childNode;
        const arm=unwrap(whenTrue);
        if(ts.isCallExpression(arm)&&arm.expression.getText()==="__element"){
          const test=expression(condition);
          element(whenTrue,id,mount,test);
          element(whenFalse,id,mount,"!("+test+")");
          continue;
        }
      }
      if(isList(childNode)){
        emitList(childNode,id,mount);
        continue;
      }
      const child=++next;
      // React omits the empty text node. A conditional label must disappear
      // entirely and mount in its original position when it returns.
      if(!ts.isStringLiteral(childNode)){
        const text="__label"+child;
        const visible="__visible"+child+(row?"[__i]":"");
        lines.push("const "+text+"=String("+expression(childNode)+");");
        declarations.push("let __visible"+child+(row?":boolean[]=[];":"=false;"));
        lines.push("if("+mount+")"+visible+"=false;","if("+text+"!==''){const __mount"+child+"=!"+visible+";"+visible+"=true;");
        value({op:"text",id:child},"text",text,"__mount"+child);
        mountChild(id,child,"__mount"+child,true);
        lines.push("if(__mount"+child+")"+push({op:"append",parent:id,child}),"}else if("+visible+"){"+visible+"=false;"+push({op:"remove",id:child})+"}");
        continue;
      }
      init({op:"text",id:child,text:childNode.text});
      mountChild(id,child,mount);
      init({op:"append",parent:id,child});
    }
  }
  if(returned&&ts.isReturnStatement(returned)&&returned.expression){
    element(returned.expression,0,"",guards.join("&&")||"true");
    if(!next)fail(returned);
  }
  // A returning branch precedes its first already-mounted sibling. On the
  // parent's first mount all children are appended in source order.
  for(const [parent,children] of siblings){
    for(const [index,child] of children.entries()){
      if(!child.show&&child.row!==child.id)continue;
      row=child.row;
      let insert="";
      for(const next of children.slice(index+1)){
        const live=next.row===next.id?"(!"+mounts.get(parent)+"&&__count"+next.id+(owners.has(next.id)?"[__i]":"")+">0)":next.show?(parent?"!"+mounts.get(parent)+"&&":"")+"__visible"+next.id+(next.row?"[__i]":""):"!"+next.mount;
        insert+="if("+live+")"+push({op:"insertBefore",parent,child:child.id,before:next.id})+"else ";
        if(!next.show&&next.row!==next.id)break;
      }
      if(insert)lines[child.line]="if("+child.mount+"){"+insert+push({op:"append",parent,child:child.id})+"}";
    }
  }
  // Large panels get their own flow graph after sibling ordering is final.
  let previous=lines.length;
  for(const {start,end,first} of panelRanges.reverse()){
    if(end>previous)continue;
    const name="__panel"+start;
    const body=lines.splice(start,end-start,name+"(__state,__ops,"+first+");");
    declarations.push("function "+name+"(__state:GameState,__ops:string[],"+first+":boolean):void{",...body,"}");
    previous=start;
  }
  // The kits keep GameState in src/state.ts; a game that declares it elsewhere says where in its UI import.
  function stateModule(){
    // The transpiled sources dropped type-only imports, so read the authored files.
    for(const path of new Set([file,join(dirname(file),"GameUi.tsx")])){
      if(!existsSync(path))continue;
      const found=/import\s+type\s*\{[^}]*\bGameState\b[^}]*\}\s*from\s*"(\.[^"]+)"/u.exec(readFileSync(path,"utf8"));
      if(!found)continue;
      const from=relative(dirname(sourceGame),join(dirname(path),found[1]));
      if(from.startsWith("..")){fail(source);return "./kit/src/state.js";}
      return "./kit/src/"+from;
    }
    return "./kit/src/state.js";
  }
  writeFileSync(join(out,"hud.ts"),[
    'import type {GameState} from "'+stateModule()+'";',
    ...runtimeImports.values(),...(weather?[weatherRuntime(weather)]:[]),
    ...(fullscreen?["let __fullscreen=0;declare function playerHudSetFullscreen(value:boolean):number;"]:[]),
    ...(downTarget?["const __presses=new Map<number,number>();"]:[]),
    "const __stride="+(next+1)+";",...declarations,
    ...(interactive?["type HudAction={name:string;payload:"+(canvas||ranges||objectPayload?"unknown":"string|undefined")+"};",
    "const __actions=new Map<number,HudAction>();",
    ...(modifiers?["const __modified=new Map<number,HudAction>();"]:[]),
    "export function hudAction(id:number,modifiers:number=0"+(ranges?",value:number=0,dragging:boolean=false":"")+"):HudAction|undefined{",
    ...changes,
    ...(fullscreen?["if(id>0&&id===__fullscreen&&playerHudSetFullscreen(true)!==1)throw new Error('TN_SCRIPTW_FULLSCREEN');"]:[]),
    ...(modifiers?["if(modifiers!==0&&__modified.has(id))return __modified.get(id);"]:[]),
    ...(downTarget?["const index=__presses.get(id);if(index!==undefined)"+downTarget+".push(index);"]:[]),
    ...updates,"return __actions.get(id);}"]:[]),
    "export function renderHud(__state:GameState,__height"+(viewport||ranges?"":"?")+":number"+(ranges?",__now:number,__escape:boolean":"")+"):string {",
    ...(fullscreen?["__fullscreen=0;"]:[]),
    ...(downTarget?["__presses.clear();"]:[]),
    ...(interactive?["__actions.clear();"]:[]),
    ...(modifiers?["__modified.clear();"]:[]),
    "const __ops:string[]=[];",
    ...(weather?["const weatherLoading=stillLoading();const toastVisible=nowMs<toastEnd;"]:[]),...reset,...locals,lines.join("\n").replace(/(?:^if\((__mount\d+)\)__ops\.push\(.*\);\n)(?:if\(\1\)__ops\.push\(.*\);\n)+/gm,(block,flag)=>"if("+flag+"){\n"+block.replaceAll("if("+flag+")","")+"}\n"),
    "return "+quote('{"type":"'+CSS_UI_MESSAGE+'","ops":[')+"+__ops.join(',')+']}';",
    "}"
  ].join("\n"));
  return {interactive,range:!!ranges,weather:!!weather};
}
