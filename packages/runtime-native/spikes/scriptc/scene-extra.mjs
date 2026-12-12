import {stageEdgeImports} from "./edges.mjs";
import ts from "typescript";
import {join, dirname} from "node:path";
import {readFileSync} from "node:fs";
// Scriptw needs a single record layout for both stages. Preserve the callbacks,
// eligibility checks and shader nodes even when the active preset uses neither.
export function stageSceneExtras(file,edits) {
  stageEdgeImports(file,edits);
  const swap=(text,replacement)=>{
    const start=file.text.indexOf(text);
    if(start>=0) edits.push([start,start+text.length,replacement]);
  };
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
    swap("PETALS.map(() => [])","PETALS.map((): Placement[] => [])");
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
