import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";
import { CSS_UI_MESSAGE, CSS_UI_SVG_ATTRIBUTES, CSS_UI_TAGS } from "../../../core/dist/react-css.js";

// TypeScript owns JSX whitespace, entities and fragments. Lower only the
// read-only host tree, leaving expressions in the game for Scriptw to compile.
export function stageHud(out, sourceGame) {
  const file=join(dirname(sourceGame),"ui/Hud.tsx");
  function parse(file) {
  const result=ts.transpileModule(readFileSync(file,"utf8"),{
    fileName:file,reportDiagnostics:true,
    compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ESNext,
      jsx:ts.JsxEmit.React,jsxFactory:"__element",jsxFragmentFactory:"__fragment"}
  });
  if(result.diagnostics?.length) throw new Error("TN_HUD_SYNTAX "+file+": "+ts.flattenDiagnosticMessageText(result.diagnostics[0].messageText," "));
  return ts.createSourceFile(file+".js",result.outputText,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  }
  const source=parse(file);
  const fail=node=>{throw new Error("TN_HUD_UNSUPPORTED "+file+" "+(node?.getText().slice(0,100)??"missing Hud"));};
  const component=source.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text==="Hud");
  if(!component?.body||component.parameters.length)fail(component);
  const fields=new Set();
  const helpers=new Map();
  const constants=new Map();
  // Load named relative imports as syntax, without executing the game at build time.
  const imports=new Map();
  for(const s of source.statements){
    if(!ts.isImportDeclaration(s)||!s.moduleSpecifier.text.startsWith("."))continue;
    const stem=join(dirname(file),s.moduleSpecifier.text.replace(/\.js$/u,""));
    const module=parse(stem+(existsSync(stem+".ts")?".ts":".tsx"));
    const names=s.importClause?.namedBindings;
    if(!names||!ts.isNamedImports(names)||s.importClause.name)fail(s);
    for(const item of names.elements){
      if(item.propertyName)fail(item);
      const name=item.name.text;
      const declaration=module.statements.find(d=>d.name?.text===name||d.declarationList?.declarations.some(c=>c.name.getText()===name));
      if(!declaration||!declaration.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword))fail(item);
      imports.set(name,declaration);
    }
  }
  for(const s of [...source.statements,...imports.values()]){
    if(ts.isImportDeclaration(s)&&s.moduleSpecifier.text.startsWith("."))continue;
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
    if(ts.isFunctionDeclaration(s)&&s.name&&s.body){helpers.set(s.name.text,s);continue;}
    if(ts.isVariableStatement(s)&&s.declarationList.flags&ts.NodeFlags.Const){
      for(const d of s.declarationList.declarations){
        if(!ts.isIdentifier(d.name)||!d.initializer)fail(d);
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
  let local=0;
  let row=0;
  function inline(fn,bindings,emit){
    if(active.has(fn))fail(fn);
    active.add(fn);
    const outer=slots;
    slots=bindings;
    if(!ts.isBlock(fn.body)){
      const value=emit(fn.body);
      slots=outer;
      active.delete(fn);
      return value;
    }
    const body=fn.body.statements;
    const guards=[];
    for(const s of body.slice(0,-1)){
      if(ts.isIfStatement(s)&&!s.elseStatement&&ts.isReturnStatement(s.thenStatement)&&s.thenStatement.expression){
        guards.push([expression(s.expression),s.thenStatement.expression]);
        continue;
      }
      if(!ts.isVariableStatement(s)||!(s.declarationList.flags&ts.NodeFlags.Const))fail(s);
      for(const d of s.declarationList.declarations){
        const init=d.initializer;
        if(!init)fail(d);
        // Snapshot per-row values once. A component may read the same parsed
        // cell several times in a label, class and visibility condition.
        if(row&&ts.isArrayBindingPattern(d.name)&&ts.isCallExpression(init)&&ts.isPropertyAccessExpression(init.expression)&&init.expression.name.text==="split"){
          const parts="__parts"+(++local);
          lines.push("const "+parts+"="+expression(init)+";");
          for(const [i,item] of d.name.elements.entries()){
            if(!ts.isBindingElement(item)||!ts.isIdentifier(item.name)||item.dotDotDotToken||!item.initializer)fail(item);
            slots.set(item.name.text,"("+parts+"["+i+"]??"+expression(item.initializer)+")");
          }
          continue;
        }
        if(!ts.isIdentifier(d.name))fail(d);
        if(ts.isArrowFunction(init)||isList(init))slots.set(d.name.text,init);
        else if(row&&emit!==expression&&!guards.length){
          const cell="__cell"+(++local);
          lines.push("const "+cell+"="+expression(init)+";");
          slots.set(d.name.text,cell);
        }else slots.set(d.name.text,expression(init));
      }
    }
    const result=body.at(-1);
    if(!result||!ts.isReturnStatement(result)||!result.expression)fail(fn);
    let value;
    if(emit===expression){
      value=expression(result.expression);
      for(const [test,yes] of guards.reverse())value="("+test+"?"+expression(yes)+":"+value+")";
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
    if(n.kind===ts.SyntaxKind.TrueKeyword||n.kind===ts.SyntaxKind.FalseKeyword)return n.getText();
    if(ts.isPrefixUnaryExpression(n)&&[ts.SyntaxKind.MinusToken,ts.SyntaxKind.ExclamationToken].includes(n.operator))
      return "("+ts.tokenToString(n.operator)+expression(n.operand)+")";
    if(ts.isObjectLiteralExpression(n))return "{"+n.properties.map(p=>{
      if(ts.isShorthandPropertyAssignment(p))return p.name.text+":"+expression(p.name);
      if(!ts.isPropertyAssignment(p)||!ts.isIdentifier(p.name))fail(p);
      return p.name.text+":"+expression(p.initializer);
    }).join(",")+"}";
    if(ts.isStringLiteralLike(n))return quote(n.text);
    if(ts.isNumericLiteral(n))return n.text;
    if(ts.isIdentifier(n)&&slots.has(n.text)){
      const value=slots.get(n.text);
      if(typeof value!=="string")fail(n);
      return value;
    }
    if(ts.isPropertyAccessExpression(n)&&n.getText()==="Math.PI")return "Math.PI";
    if(ts.isPropertyAccessExpression(n)&&stateNames.has(n.expression.getText()))return "__state."+n.name.text;
    if(ts.isIdentifier(n)&&(names.has(n.text)||n.text==="undefined"))return n.text;
    if(ts.isIdentifier(n)&&constants.has(n.text)){
      const value=constants.get(n.text);
      if(active.has(value))fail(value);
      active.add(value);
      const result=expression(value);
      active.delete(value);
      return result;
    }
    const record=(ts.isElementAccessExpression(n)||ts.isPropertyAccessExpression(n))&&constants.get(n.expression.getText());
    if(record&&ts.isArrayLiteralExpression(record)&&ts.isElementAccessExpression(n))
      return "["+record.elements.map(expression).join(",")+"]["+expression(n.argumentExpression)+"]";
    if(record&&ts.isObjectLiteralExpression(record)){
      if(ts.isPropertyAccessExpression(n)){
        const prop=record.properties.find(p=>p.name?.text===n.name.text);
        if(!prop||!ts.isPropertyAssignment(prop))fail(n);
        return expression(prop.initializer);
      }
      const key=expression(n.argumentExpression);
      const lookup=record.properties.reduceRight((otherwise,p)=>{
        if(!ts.isPropertyAssignment(p))fail(p);
        const name=ts.isComputedPropertyName(p.name)?expression(p.name.expression):ts.isNumericLiteral(p.name)?p.name.text:quote(p.name.text);
        return "("+key+"==="+name+"?"+expression(p.initializer)+":"+otherwise+")";
      },"undefined");
      lookups.add(lookup);
      return lookup;
    }
    if(ts.isArrayLiteralExpression(n)&&!n.elements.length)return "[]";
    if(ts.isElementAccessExpression(n))return "("+expression(n.expression)+")["+expression(n.argumentExpression)+"]";
    if(ts.isPropertyAccessExpression(n)){
      const base=expression(n.expression);
      // Keep a missing table key undefined for ?? and ?. . Only narrow the
      // lookup where the original component unconditionally reads a field.
      const access=n.questionDotToken?"?.":lookups.has(base)?"!.":".";
      return "("+base+")"+access+n.name.text;
    }
    if(ts.isParenthesizedExpression(n))return "("+expression(n.expression)+")";
    if(ts.isBinaryExpression(n)&&["??","===","!==",">","<",">=","<=","+","-","*","/","%","&&","||"].includes(n.operatorToken.getText()))
      return "("+expression(n.left)+" "+n.operatorToken.getText()+" "+expression(n.right)+")";
    if(ts.isConditionalExpression(n))return "("+expression(n.condition)+"?"+expression(n.whenTrue)+":"+expression(n.whenFalse)+")";
    if(ts.isTemplateExpression(n))return "("+quote(n.head.text)+n.templateSpans.map(span=>" + String("+expression(span.expression)+") + "+quote(span.literal.text)).join("")+")";
    if(ts.isCallExpression(n)){
      const callee=n.expression.getText();
      if(ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text==="filter"){
        const fn=n.arguments[0];
        if(!fn||!ts.isArrowFunction(fn)||fn.parameters.length!==1||!ts.isIdentifier(fn.parameters[0].name))fail(n);
        const receiver=expression(n.expression.expression);
        const outer=slots;
        slots=new Map(slots).set(fn.parameters[0].name.text,"__entry");
        const test=expression(fn.body);
        slots=outer;
        return "("+receiver+").filter(__entry=>"+test+")";
      }
      const arrow=slots.get(callee)??constants.get(callee);
      if(arrow&&typeof arrow!=="string"&&ts.isArrowFunction(arrow)){
        if(arrow.parameters.length!==n.arguments.length)fail(n);
        const bindings=new Map(slots);
        for(const [i,p] of arrow.parameters.entries()){
          if(!ts.isIdentifier(p.name))fail(p);
          bindings.set(p.name.text,expression(n.arguments[i]));
        }
        return inline(arrow,bindings,expression);
      }
      if(helpers.has(callee)){
        const fn=helpers.get(callee);
        if(fn.parameters.length!==n.arguments.length)fail(n);
        return inline(fn,new Map(fn.parameters.map((p,i)=>{
          if(!ts.isIdentifier(p.name)||p.initializer)fail(p);
          return [p.name.text,expression(n.arguments[i])];
        })),expression);
      }
      if(ts.isPropertyAccessExpression(n.expression)&&["toFixed","padStart","toString","repeat","join","split","slice","replace"].includes(n.expression.name.text))
        return "("+expression(n.expression.expression)+")."+n.expression.name.text+"("+n.arguments.map(expression).join(",")+")";
      if(fields.has(callee)&&n.arguments.length===1&&ts.isStringLiteral(n.arguments[0])&&/^[a-zA-Z_$][\w$]*$/u.test(n.arguments[0].text))
        return "__state."+n.arguments[0].text;
      if(["String","Number","Math.sin","Math.cos","Math.round","Math.ceil","Math.floor","Math.min","Math.max","Math.abs"].includes(callee))return callee+"("+n.arguments.map(expression).join(",")+")";
    }
    fail(n);
  }
  function style(node){
    let n=node;
    if(ts.isConditionalExpression(n)&&n.whenFalse.getText()==="undefined")
      return "("+expression(n.condition)+"?"+style(n.whenTrue)+":'')";
    if(ts.isIdentifier(n)&&constants.has(n.text))n=constants.get(n.text);
    if(!ts.isObjectLiteralExpression(n)||!n.properties.length)fail(n);
    return n.properties.map(p=>{
      if(!ts.isPropertyAssignment(p)||!ts.isIdentifier(p.name))fail(p);
      const key=p.name.text.replaceAll(/[A-Z]/gu,c=>"-"+c.toLowerCase());
      if(ts.isNumericLiteral(p.initializer)){
        if(!["left","top","width","height","bottom","right"].includes(key))fail(p);
        return quote(key+": "+p.initializer.text+"px");
      }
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
  function encode(op,suffix){
    if(!row)return quote(quote(op).slice(0,-1)+suffix);
    const parts=[];
    let text="{";
    for(const [key,value] of Object.entries(op)){
      text+=quote(key)+":";
      if(typeof value==="number"&&value>=row&&value<=(rowEnd.get(row)??Number.POSITIVE_INFINITY)){
        parts.push(quote(text),"String("+value+"+__i*__stride)");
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
  function element(node,parent,first,show){
    const n=unwrap(node);
    if(!ts.isCallExpression(n)||n.expression.getText()!=="__element")fail(n);
    const [tag,props,...children]=n.arguments;
    if(tag.getText()==="__fragment"){
      if(props.kind!==ts.SyntaxKind.NullKeyword)fail(n);
      for(const child of children){
        const branch=conditional(child);
        if(branch)element(branch[1],parent,first,show?"("+show+"&&"+branch[0]+")":branch[0]);
        else element(child,parent,first,show);
      }
      return;
    }
    if(ts.isIdentifier(tag)&&helpers.has(tag.text)){
      const fn=helpers.get(tag.text);
      const emit=(result,guard)=>element(result,parent,first,[show,guard].filter(Boolean).join("&&"));
      if(fn.parameters.length===0&&props.kind===ts.SyntaxKind.NullKeyword&&!children.length){
        inline(fn,new Map(),emit);
        return;
      }
      const pattern=fn.parameters[0]?.name;
      if(fn.parameters.length!==1||!ts.isObjectBindingPattern(pattern)||!ts.isObjectLiteralExpression(props)||children.length)fail(n);
      const bindings=new Map();
      for(const key of pattern.elements){
        if(!ts.isIdentifier(key.name)||key.dotDotDotToken||key.initializer||key.propertyName)fail(key);
        bindings.set(key.name.text,"undefined");
      }
      for(const prop of props.properties){
        if(!ts.isPropertyAssignment(prop))fail(prop);
        if(prop.name.text==="key")continue;
        if(!bindings.has(prop.name.text))fail(prop);
        bindings.set(prop.name.text,expression(prop.initializer));
      }
      inline(fn,bindings,emit);
      return;
    }
    if(!ts.isStringLiteral(tag)||!CSS_UI_TAGS.includes(tag.text))fail(n);
    const id=++next;
    const mount=show?"__mount"+id:first;
    mounts.set(id,mount);
    const visible="__visible"+id+(row?"[__i]":"");
    if(show){
      if(row===id)fail(node);
      declarations.push("let __visible"+id+(row?":boolean[]=[];":"=false;"));
      if(parent)lines.push("if("+first+")"+visible+"=false;");
      lines.push("if("+show+"){const "+mount+"=!"+visible+";"+visible+"=true;");
    }
    const init=op=>lines.push("if("+mount+")"+push(op));
    init({op:"create",id,tag:tag.text});
    if(props.kind!==ts.SyntaxKind.NullKeyword){
      if(!ts.isObjectLiteralExpression(props))fail(props);
      for(const p of props.properties){
        if(!ts.isPropertyAssignment(p))fail(p);
        if(p.name.text==="key"&&slots.size){expression(p.initializer);continue;}
        const svg=Object.hasOwn(CSS_UI_SVG_ATTRIBUTES,p.name.text);
        const name=svg?CSS_UI_SVG_ATTRIBUTES[p.name.text]:p.name.text==="className"?"class":p.name.text;
        if(!svg&&!["class","style","id","role","title"].includes(name)&&!name.startsWith("aria-")&&!name.startsWith("data-"))fail(p);
        const op={op:"attr",id,name};
        if(ts.isStringLiteral(p.initializer))init({...op,value:p.initializer.text});
        else value(op,"value",name==="style"?style(p.initializer):expression(p.initializer),mount);
      }
    }
    mountChild(parent,id,mount,show);
    init({op:"append",parent,child:id});
    for(const c of children){
      const named=ts.isIdentifier(c)&&slots.get(c.text);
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
        const call=childNode.expression;
        const receiver=constants.get(call.expression.getText())??call.expression;
        let values;
        let callback;
        let count;
        let items;
        let project;
        if(call.name.text==="map"){
          callback=childNode.arguments[0];
          if(ts.isArrayLiteralExpression(receiver))values=receiver.elements.map(expression);
          else if(isList(receiver)&&receiver.expression.getText()==="Array.from"){
            const [size,fn]=receiver.arguments;
            if(!ts.isObjectLiteralExpression(size)||size.properties[0]?.name?.text!=="length"||!fn||!ts.isArrowFunction(fn)||fn.parameters.length!==2)fail(receiver);
            count=expression(size.properties[0].initializer);
            project=fn;
          }else items=expression(receiver);
        }else {
          const length=childNode.arguments[0];
          if(!ts.isObjectLiteralExpression(length)||length.properties.length!==1||length.properties[0].name?.getText()!=="length")fail(length);
          count=expression(length.properties[0].initializer);
          callback=childNode.arguments[1];
        }
        if(!callback||!ts.isArrowFunction(callback)||callback.parameters.length>2)fail(c);
        const outer=slots;
        function draw(item,index,first){
          slots=new Map(outer);
          for(const [i,p] of callback.parameters.entries()){
            if(!ts.isIdentifier(p.name))fail(p);
            slots.set(p.name.text,i===0?item:index);
          }
          const emit=result=>element(result,id,first);
          if(ts.isBlock(callback.body))inline(callback,slots,emit);
          else emit(callback.body);
        }
        if(values){
          for(const [index,item] of values.entries())draw(item,String(index),mount);
        }else{
          if(row)fail(c);
          row=next+1;
          const old="__count"+row;
          declarations.push("let "+old+"=0;");
          lines.push("{", "if("+mount+")"+old+"=0;");
          if(items)lines.push("const __items="+items+";");
          lines.push("const __count="+(items?"__items.length":"Math.max(0,Math.floor("+count+"))")+";",
            "for(let __i=__count;__i<"+old+";__i++){"+push({op:"remove",id:row})+"}",
            "for(let __i=0;__i<__count;__i++){const __new=__i>="+old+";");
          const item=project?inline(project,new Map([[project.parameters[1].name.getText(),"__i"]]),expression):items?"(__items[__i]!)":"undefined";
          draw(item,"__i","__new");
          lines.push("}",old+"=__count;","}");
          rowEnd.set(row,next);
          row=0;
        }
        slots=outer;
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
    if(show)lines.push("}else if("+visible+"){"+visible+"=false;"+push({op:"remove",id})+"}");
  }
  element(returned.expression,0,"",guards.join("&&")||"true");
  if(!next)fail(returned);
  // A returning branch precedes its first already-mounted sibling. On the
  // parent's first mount all children are appended in source order.
  for(const [parent,children] of siblings){
    for(const [index,child] of children.entries()){
      if(!child.show&&child.row!==child.id)continue;
      row=child.row;
      let insert="";
      for(const next of children.slice(index+1)){
        const live=next.row===next.id?"(!"+mounts.get(parent)+"&&__count"+next.id+">0)":next.show?(parent?"!"+mounts.get(parent)+"&&":"")+"__visible"+next.id+(row?"[__i]":""):"!"+next.mount;
        insert+="if("+live+")"+push({op:"insertBefore",parent,child:child.id,before:next.id})+"else ";
        if(!next.show&&next.row!==next.id)break;
      }
      if(insert)lines[child.line]="if("+child.mount+"){"+insert+push({op:"append",parent,child:child.id})+"}";
    }
  }
  writeFileSync(join(out,"hud.ts"),[
    'import type {GameState} from "./kit/src/state.js";',
    "const __stride="+(next+1)+";",...declarations,
    "export function renderHud(__state:GameState):string {",
    "const __ops:string[]=[];",
    ...locals,...lines,
    "return "+quote('{"type":"'+CSS_UI_MESSAGE+'","ops":[')+"+__ops.join(',')+']}';",
    "}"
  ].join("\n"));
}
