import ts from "typescript";

// Reuse the shared mutable terrain sampler, tracker and snow simulation.
export function stageWorld(source) {
  const budget = source("world-load-limiter").find(s=>s.name?.text==="AdmissionBudget");
  const module=source("world-heightfield");
  const field=module.find(s=>s.name?.text==="Heightfield");
  const members = field.members.filter(m=>ts.isConstructorDeclaration(m) || [
    "columns","rows","width","depth","origin","#cellDepth","#cellWidth","#colliderHeights",
    "#heights","#minimumX","#minimumZ","fromSampler","heightAt","heights","surfaceAt","normalAt",
    "#trackers","#released","#version","version","updateHeights","trackChanges","refreshGeometry","#gridNormal",
    "colliderHeight","toColliderHeights","toGeometry","#interpolate","#height",
  ].includes(m.name?.getText()));
  return [
    'import {BufferAttribute,BufferGeometry,Group,Vector3} from "three";',
    budget.getText().replace(" implements IAdmissionBudget",""),
    ...module.filter(s=>["regionAxis","regionColumns","regionRows","IHeightfieldChangeTracker","IHeightfieldRegionBounds","IHeightfieldRegion","IHeightfieldOrigin","IHeightfieldOptions","IHeightfieldSamplerOptions","finite","positive","count"].includes(s.name?.text))
      .map(s=>s.getText().replace("readonly worldPasses?: IHeightfieldWorldPassOptions;","readonly worldPasses?: undefined;")),
    "export class Heightfield extends Group {",
    ...members.map(m=>m.getText()
      // Native attributes live behind handles. Always use their setters and refresh bounds.
      .replace(/const floatLanes =[\s\S]*?const column =/, "const column =")
      .replace(/if \(positionArray === undefined\)[\s\S]*?lowest = Math.min/, "position.setY(vertex,height); lowest = Math.min")
      .replaceAll("normalAttribute === undefined","normalAttribute == null")
      .replace("normalArray ?? normalAttribute","normalAttribute")
      .replace("attribute instanceof BufferAttribute && ","")
      .replace(/const box = geometry.boundingBox;[\s\S]*?new Sphere\(\)\);/,"geometry.computeBoundingBox(); geometry.computeBoundingSphere();")
      .replace(/target: \{ setXYZ[^\n]+/,"target: BufferAttribute,")
      .replace(/if \(target instanceof Float32Array\)[\s\S]*?\} else \{/, "{")
      .replace("IHeightfieldOptions & IStoredHeightfieldChannels","IHeightfieldOptions")
      .replace(/if \(options\.flow [\s\S]*?this\.#colliderHeights =/, `for (const height of options.heights) finite(height, "height sample");
    this.#heights = options.heights.slice();
    this.#colliderHeights =`)
      .replace("...(options.worldPasses === undefined ? {} : { worldPasses: options.worldPasses }),","")),
    "}",
    ...source("world-region").filter(s=>!ts.isImportDeclaration(s)).map(s=>s.getText()),
    ...source("snow-field").filter(s=>!ts.isImportDeclaration(s)).map(s=>s.getText()
      .replaceAll("finite(","snowFinite(").replaceAll("positive(","snowPositive(")
      .replace('typeof field?.updateHeights !== "function"', 'field == null')),
  ].join("\n");
}

// Scriptw binds records by exact layout and represents a live accessor as a callback.
export function stageSnowSurface(file,edits) {
  const replace=(text,value)=>{
    const i=file.text.indexOf(text);
    if(i>=0)edits.push([i,i+text.length,value]);
  };
  if(file.fileName.endsWith("/render/snowSurface.ts") && file.text.includes("createSnowSurface(snow: ISnowSource)")){
    replace("snow: ISnowSource", 'snow: import("@threenative/core/world").SnowField');
    replace("readonly pendingRows: number;", "pendingRows(): number;");
    replace("get pendingRows()","pendingRows()");
    // The native array getter returns a copy. Write through the live attribute.
    replace("const values = state.array as Float32Array;","");
    replace("values[vertex * 2] = indents[cell] as number;","state.setXY(vertex,indents[cell] as number,compactions[cell] as number);");
    replace("values[vertex * 2 + 1] = compactions[cell] as number;","");
  }
  if(file.fileName.endsWith("/scenes/Snow.ts") && file.text.includes("createSnowSurface(snow)"))
    replace("surface.pendingRows,", "surface.pendingRows(),");
}
