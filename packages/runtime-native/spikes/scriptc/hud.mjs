import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";
import { CSS_UI_MESSAGE, CSS_UI_TAGS } from "../../../core/dist/react-css.js";

// TypeScript owns JSX whitespace, entities and fragments. Lower only the
// read-only host tree, leaving expressions in the game for Scriptw to compile.
export function stageHud(out, sourceGame) {
  const file=join(dirname(sourceGame),"ui/Hud.tsx");
  const result=ts.transpileModule(readFileSync(file,"utf8"),{
    fileName:file,reportDiagnostics:true,
    compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ESNext,
      jsx:ts.JsxEmit.React,jsxFactory:"__element",jsxFragmentFactory:"__fragment"}
  });
  if(result.diagnostics?.length) throw new Error("TN_HUD_SYNTAX "+file+": "+ts.flattenDiagnosticMessageText(result.diagnostics[0].messageText," "));
  const source=ts.createSourceFile(file+".js",result.outputText,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  const fail=node=>{throw new Error("TN_HUD_UNSUPPORTED "+file+" "+(node?.getText().slice(0,100)??"missing Hud"));};
  const component=source.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text==="Hud");
  if(!component?.body||component.parameters.length)fail(component);
  const fields=new Set();
  for(const s of source.statements){
    if(s===component)continue;
    if(ts.isImportDeclaration(s)&&s.moduleSpecifier.text==="@threenative/ui")continue;
    if(ts.isFunctionDeclaration(s)&&s.parameters.length===1&&
      s.body?.statements.length===1&&ts.isReturnStatement(s.body.statements[0])){
      const call=s.body.statements[0].expression;
      if(call&&ts.isCallExpression(call)&&call.expression.getText()==="useUiState"&&call.arguments.length===1){
        const selector=call.arguments[0];
        if(ts.isArrowFunction(selector)&&ts.isElementAccessExpression(selector.body)&&
          selector.body.expression.getText()===selector.parameters[0]?.name.getText()&&
          selector.body.argumentExpression.getText()===s.parameters[0].name.getText()){
          fields.add(s.name.text);
          continue;
        }
      }
    }
    fail(s);
  }
  const quote=JSON.stringify;
  const declarations=[];
  const locals=[];
  const lines=[];
  const names=new Set();
  const stateNames=new Set();
  const slots=new Map();
  const rootNodes=[];
  const unwrap=n=>ts.isParenthesizedExpression(n)?unwrap(n.expression):n;
  function expression(n){
    if(ts.isStringLiteralLike(n))return quote(n.text);
    if(ts.isNumericLiteral(n))return n.text;
    if(ts.isIdentifier(n)&&slots.has(n.text))return slots.get(n.text);
    if(ts.isPropertyAccessExpression(n)&&stateNames.has(n.expression.getText()))return "__state."+n.name.text;
    if(ts.isIdentifier(n)&&(names.has(n.text)||n.text==="undefined"))return n.text;
    if(ts.isParenthesizedExpression(n))return "("+expression(n.expression)+")";
    if(ts.isBinaryExpression(n)&&["??","===","!==",">","<",">=","<=","+","-","*","/","%","&&","||"].includes(n.operatorToken.getText()))
      return "("+expression(n.left)+" "+n.operatorToken.getText()+" "+expression(n.right)+")";
    if(ts.isConditionalExpression(n))return "("+expression(n.condition)+"?"+expression(n.whenTrue)+":"+expression(n.whenFalse)+")";
    if(ts.isTemplateExpression(n))return "("+quote(n.head.text)+n.templateSpans.map(span=>" + String("+expression(span.expression)+") + "+quote(span.literal.text)).join("")+")";
    if(ts.isCallExpression(n)){
      const callee=n.expression.getText();
      if(ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text==="toFixed"&&n.arguments.length===1)
        return "("+expression(n.expression.expression)+").toFixed("+expression(n.arguments[0])+")";
      if(fields.has(callee)&&n.arguments.length===1&&ts.isStringLiteral(n.arguments[0])&&/^[a-zA-Z_$][\w$]*$/u.test(n.arguments[0].text))
        return "__state."+n.arguments[0].text;
      if(["Math.round","Math.ceil","Math.floor","Math.min","Math.max"].includes(callee))return callee+"("+n.arguments.map(expression).join(",")+")";
    }
    fail(n);
  }
  function style(n){
    if(!ts.isObjectLiteralExpression(n)||!n.properties.length)fail(n);
    return n.properties.map(p=>{
      if(!ts.isPropertyAssignment(p)||!ts.isIdentifier(p.name)||!(ts.isStringLiteralLike(p.initializer)||ts.isTemplateExpression(p.initializer)))fail(p);
      const key=p.name.text.replaceAll(/[A-Z]/gu,c=>"-"+c.toLowerCase());
      return quote(key+": ")+"+"+expression(p.initializer);
    }).join('+"; "+');
  }
  const body=component.body.statements;
  const guards=[];
  for(const s of body.slice(0,-1)){
    if(ts.isIfStatement(s)&&!s.elseStatement&&ts.isReturnStatement(s.thenStatement)&&s.thenStatement.expression?.kind===ts.SyntaxKind.NullKeyword){
      guards.push("!("+expression(s.expression)+")");
      continue;
    }
    if(!ts.isVariableStatement(s)||!(s.declarationList.flags&ts.NodeFlags.Const))fail(s);
    for(const d of s.declarationList.declarations){
      if(!ts.isIdentifier(d.name)||d.name.text.startsWith("__")||!d.initializer)fail(d);
      if(ts.isCallExpression(d.initializer)&&d.initializer.expression.getText()==="useUiState"&&!d.initializer.arguments.length){
        stateNames.add(d.name.text);
        names.add(d.name.text);
        locals.push("const "+d.name.text+"=__state;");
        continue;
      }
      locals.push("const "+d.name.text+"="+expression(d.initializer)+";");
      names.add(d.name.text);
    }
  }
  const returned=body.at(-1);
  if(!returned||!ts.isReturnStatement(returned)||!returned.expression)fail(returned);
  let next=0;
  let slot=0;
  const push=op=>"__ops.push("+quote(quote(op))+");";
  function value(op,key,code,mount){
    const k=++slot;
    declarations.push("let __last"+k+"='';");
    const encoded=action=>quote(quote(action).slice(0,-1)+',"'+key+'":')+"+JSON.stringify(__v"+k+")+'}'";
    const record=op.op==="text"?"("+mount+"?"+encoded(op)+":"+encoded({...op,op:"setText"})+")":encoded(op);
    lines.push("const __v"+k+"=String("+code+");",
      "if("+mount+"||__v"+k+"!==__last"+k+"){__ops.push("+record+");__last"+k+"=__v"+k+";}");
  }
  // A conditional child mounts at the end. Fragment roots may come and go
  // independently, so insert returning roots before their first live sibling.
  function conditional(n){
    const c=unwrap(n);
    if(ts.isBinaryExpression(c)&&c.operatorToken.kind===ts.SyntaxKind.AmpersandAmpersandToken)
      return [expression(c.left),c.right];
    if(ts.isConditionalExpression(c)&&c.whenTrue.kind===ts.SyntaxKind.NullKeyword)
      return ["!("+expression(c.condition)+")",c.whenFalse];
    return undefined;
  }
  function element(node,parent,first,show){
    const n=unwrap(node);
    if(!ts.isCallExpression(n)||n.expression.getText()!=="__element")fail(n);
    const [tag,props,...children]=n.arguments;
    if(tag.getText()==="__fragment"){
      if(parent||props.kind!==ts.SyntaxKind.NullKeyword)fail(n);
      for(const child of children){
        const branch=conditional(child);
        if(branch)element(branch[1],0,first,"("+show+"&&"+branch[0]+")");
        else element(child,0,first,show);
      }
      return;
    }
    if(!ts.isStringLiteral(tag)||!CSS_UI_TAGS.includes(tag.text))fail(n);
    const id=++next;
    const mount=show?"__mount"+id:first;
    if(show){
      declarations.push("let __visible"+id+"=false;");
      if(parent)lines.push("if("+first+")__visible"+id+"=false;");
      lines.push("if("+show+"){const "+mount+"=!__visible"+id+";__visible"+id+"=true;");
    }
    const init=op=>lines.push("if("+mount+")"+push(op));
    init({op:"create",id,tag:tag.text});
    if(props.kind!==ts.SyntaxKind.NullKeyword){
      if(!ts.isObjectLiteralExpression(props))fail(props);
      for(const p of props.properties){
        if(!ts.isPropertyAssignment(p))fail(p);
        if(p.name.text==="key"&&slots.size){expression(p.initializer);continue;}
        const name=p.name.text==="className"?"class":p.name.text;
        if(!["class","style","id","role","title"].includes(name))fail(p);
        const op={op:"attr",id,name};
        if(ts.isStringLiteral(p.initializer))init({...op,value:p.initializer.text});
        else value(op,"value",name==="style"?style(p.initializer):expression(p.initializer),mount);
      }
    }
    if(!parent)rootNodes.push({id,line:lines.length,mount});
    init({op:"append",parent,child:id});
    for(const c of children){
      const childNode=unwrap(c);
      if(ts.isCallExpression(childNode)&&childNode.expression.getText()==="__element"){element(c,id,mount);continue;}
      if(c===children.at(-1)){
        const branch=conditional(c);
        if(branch){element(branch[1],id,mount,branch[0]);continue;}
      }
      if(ts.isCallExpression(childNode)&&ts.isPropertyAccessExpression(childNode.expression)&&childNode.expression.name.text==="map"&&
         ts.isArrayLiteralExpression(childNode.expression.expression)){
        const callback=childNode.arguments[0];
        if(!callback||!ts.isArrowFunction(callback)||callback.parameters.length!==1||
          !ts.isIdentifier(callback.parameters[0].name))fail(c);
        const name=callback.parameters[0].name.text;
        if(slots.has(name)||names.has(name))fail(c);
        for(const item of childNode.expression.expression.elements){
          if(!ts.isNumericLiteral(item)&&!ts.isStringLiteral(item))fail(item);
          slots.set(name,expression(item));
          element(callback.body,id,mount);
        }
        slots.delete(name);
        continue;
      }
      const child=++next;
      if(ts.isStringLiteral(c))init({op:"text",id:child,text:c.text});
      else value({op:"text",id:child},"text",expression(c),mount);
      init({op:"append",parent:id,child});
    }
    if(show)lines.push("}else if(__visible"+id+"){__visible"+id+"=false;"+push({op:"remove",id})+"}");
  }
  element(returned.expression,0,"",guards.join("&&")||"true");
  if(!next)fail(returned);
  for(const [index,root] of rootNodes.entries()){
    const insert=rootNodes.slice(index+1).map(({id})=>"if(__visible"+id+")"+push({op:"insertBefore",parent:0,child:root.id,before:id})+"else ").join("");
    if(insert)lines[root.line]="if("+root.mount+"){"+insert+push({op:"append",parent:0,child:root.id})+"}";
  }
  writeFileSync(join(out,"hud.ts"),[
    'import type {GameState} from "./kit/src/state.js";',
    ...declarations,
    "export function renderHud(__state:GameState):string {",
    "const __ops:string[]=[];",
    ...locals,...lines,
    "return "+quote('{"type":"'+CSS_UI_MESSAGE+'","ops":[')+"+__ops.join(',')+']}';",
    "}"
  ].join("\n"));
}
