import ts from "typescript";

// Static fields use the same sampler, interpolation, normals and mesh as core.
// GPU generation, erosion and mutable regions need separate dispatch support.
export function stageWorld(source) {
  const budget = source("world-load-limiter").find(s=>s.name?.text==="AdmissionBudget");
  const module=source("world-heightfield");
  const field=module.find(s=>s.name?.text==="Heightfield");
  const members = field.members.filter(m=>ts.isConstructorDeclaration(m) || [
    "columns","rows","width","depth","origin","#cellDepth","#cellWidth","#colliderHeights",
    "#heights","#minimumX","#minimumZ","fromSampler","heightAt","heights","surfaceAt","normalAt",
    "colliderHeight","toColliderHeights","toGeometry","#interpolate","#height",
  ].includes(m.name?.getText()));
  return [
    'import {BufferAttribute,BufferGeometry,Group,Vector3} from "three";',
    budget.getText().replace(" implements IAdmissionBudget",""),
    ...module.filter(s=>["IHeightfieldOrigin","IHeightfieldOptions","IHeightfieldSamplerOptions","finite","positive","count"].includes(s.name?.text))
      .map(s=>s.getText().replace("readonly worldPasses?: IHeightfieldWorldPassOptions;","readonly worldPasses?: undefined;")),
    "export class Heightfield extends Group {",
    ...members.map(m=>m.getText()
      .replace("IHeightfieldOptions & IStoredHeightfieldChannels","IHeightfieldOptions")
      .replace(/if \(options\.flow [\s\S]*?this\.#colliderHeights =/, `for (const height of options.heights) finite(height, "height sample");
    this.#heights = options.heights.slice();
    this.#colliderHeights =`)
      .replace("...(options.worldPasses === undefined ? {} : { worldPasses: options.worldPasses }),","")),
    "}",
  ].join("\n");
}
