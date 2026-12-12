// A single canvas driven by a component effect. Preserve the drawing code and
// the game's client-to-world function. The host supplies normalised coordinates
// measured against the CSS content box and the same Skia canvas as scene code.
import ts from "typescript";

const effects = (fn) => fn.body.statements.filter(s=>ts.isExpressionStatement(s)&&ts.isCallExpression(s.expression)&&s.expression.expression.getText()==="useEffect");
export function canvasEffect(fn,element,parent,first,show){
  if(fn.parameters.length||!fn.body||!fn.body.getText().includes('__element("canvas"')||effects(fn).length!==1)return false;
  const returned=fn.body.statements.at(-1);
  if(!ts.isReturnStatement(returned)||!returned.expression)return false;
  element(returned.expression,parent,first,show);
  return true;
}

export function canvasElement({node,props,id,mount,init,lines,declarations,changes,include,fail}){
  let fn=node;
  while(fn&&!ts.isFunctionDeclaration(fn))fn=fn.parent;
  if(!fn||!ts.isObjectLiteralExpression(props)||effects(fn).length!==1)fail(node);
  const [effect,deps]=effects(fn)[0].expression.arguments;
  if(!ts.isArrowFunction(effect)||!ts.isBlock(effect.body)||!ts.isArrayLiteralExpression(deps))fail(effect);
  const entries=new Map(props.properties.map(p=>[p.name.text,p.initializer]));
  for(const [key,expr] of entries){
    if(["ref","width","height","onPointerDown","onPointerMove","onPointerCancel","onPointerUp","onContextMenu"].includes(key))continue;
    if(!ts.isStringLiteral(expr)||!(key.startsWith("aria-")||key==="role"||key==="className"))fail(expr);
    init({op:"attr",id,name:key==="className"?"class":key,value:expr.text});
  }
  const dimension=name=>{
    const n=entries.get(name);
    if(!n||!ts.isNumericLiteral(n)||!Number.isInteger(+n.text)||+n.text<=0||+n.text>8192)fail(n);
    return n.text;
  };
  const locals=new Map();
  for(const statement of fn.body.statements)if(ts.isVariableStatement(statement))for(const d of statement.declarationList.declarations)locals.set(d.name.getText(),d.initializer);
  const vars=deps.elements.map(dep=>{
    const decl=locals.get(dep.getText());
    if(!decl||!ts.isPropertyAccessExpression(decl)||decl.expression.getText()!=="state")fail(dep);
    return [dep.getText(),decl.name.text];
  });
  const source=effect.body.statements;
  const ref=source[0].declarationList?.declarations?.[0];
  if(!ref||ref.initializer.getText()!==`${entries.get("ref")?.getText()}.current`)fail(effect);
  const canvas=ref.name.getText();
  const context=source.find(s=>ts.isVariableStatement(s)&&s.declarationList.declarations[0]?.initializer?.getText()===`${canvas}.getContext("2d")`);
  if(!context)fail(effect);
  const binding=context.declarationList.declarations[0].name.getText();
  const collect=n=>{
    if(ts.isIdentifier(n)&&!(ts.isPropertyAccessExpression(n.parent)&&n.parent.name===n))include(n,n.text);
    ts.forEachChild(n,collect);
  };
  collect(effect.body);
  const key=`__canvas${id}`;
  declarations.push(`import {OffscreenCanvas as ${key}Type} from "./gen/bindings.js";`,
    'declare function playerHudCanvas(id:number,handle:number):number;',
    'declare function playerHudPointX():number; declare function playerHudPointY():number; declare function playerHudButton():number;',
    `const ${key}=new ${key}Type(${dimension("width")},${dimension("height")});`,
    `const ${key}Context=${key}.getContext("2d");`,
    `let ${key}Ready=false;`,
    ...vars.map(([name,field])=>`let ${key}_${name}:GameState[${JSON.stringify(field)}]|undefined;`),
    `function ${key}Draw(state:GameState):void{`,
    ...vars.map(([name,field])=>`const ${name}=state.${field};`),
    `const ${canvas}=${key};`,
    ...source.slice(1).map(s=>s===context?`const ${binding}=${key}Context;`:s.getText()),
    `if(!playerHudCanvas(${id},${key}.handle.id))throw new Error("TN_SCRIPTW_HUD_CANVAS");`,'}');
  lines.push(`if(${[mount,`!${key}Ready`,...vars.map(([name,field])=>`${key}_${name}!==__state.${field}`)].join('||')}){`,
    `${key}Draw(__state);${key}Ready=true;`,...vars.map(([name,field])=>`${key}_${name}=__state.${field};`),'}');
  const sends=name=>{
    const handler=entries.get(name);
    if(!handler||!ts.isArrowFunction(handler))fail(node);
    const calls=[];
    function walk(n){
      if(ts.isCallExpression(n)&&n.expression.getText()==="send")calls.push(n);
      ts.forEachChild(n,walk);
    }
    walk(handler.body);
    const [action,arg]=calls[0]?.arguments??[];
    if(calls.length!==1||!ts.isStringLiteral(action)||!ts.isCallExpression(arg)||arg.expression.getText()!=="point")fail(handler);
    return JSON.stringify(action.text);
  };
  const down=sends("onPointerDown");
  const right=sends("onContextMenu");
  if(sends("onPointerMove")!==down)fail(node);
  const point=locals.get("point")?.body.statements.at(-1)?.expression;
  if(!point||!ts.isCallExpression(point)||!include(point,point.expression.getText()))fail(node);
  init({op:"listen",id,event:"pointerdown"});
  changes.push(`if(id===${id})return {name:playerHudButton()===2?${right}:${down},payload:${point.expression.getText()}(playerHudPointX(),playerHudPointY(),{left:0,top:0,width:1,height:1})};`);
}
