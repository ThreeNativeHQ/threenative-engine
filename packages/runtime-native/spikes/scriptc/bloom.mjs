import { writeFileSync } from "node:fs";
import { join } from "node:path";

// A native player has a fixed square surface. Specialize core's resize uniforms
// at construction, keeping the six downscales, paired Gaussian taps and tints.
export function stageBloom(out, source) {
  const core = source("look/unreal-bloom")[0].getSourceFile().text;
  const section = (begin, end) => {
    const start = core.indexOf(begin);
    const stop = core.indexOf(end, start);
    if (start < 0 || stop < 0) throw new Error("Core bloom changed at " + begin);
    return core.slice(start, stop);
  };
  const down = section("material.fragmentNode = Fn(", "this.#downMaterials.push");
  const blur = section("const blur = (source:", "this.#stages.push")
    .replace('Loop({ start: 0, end: taps, type: "int" }', "Loop(taps")
    // Tiny kernels underflow on the last pair. Keep its zero contribution
    // without sampling an undefined coordinate.
    .replace("w1.div(weight)", "w1.div(weight.max(1e-30))");
  const vignette = source("look/vignette")
    .find((s) => s.name?.text === "vignetteMask")
    .getText();
  writeFileSync(
    join(out, "bloom.ts"),
    `
import {HalfFloatType, LinearFilter, RenderTarget} from "three";
import {NodeMaterial, type TslNode} from "three/webgpu";
import {dot, screenSize, Fn, Loop, float, texture, uv, vec2, vec3, vec4} from "three/tsl";
type ColourTexture=TslNode;
${vignette.replace('Node<"float">', "TslNode")}
${section("const unrealBloomSettings", "export interface IBloomStageSize")}
export class BloomPass {
  readonly input: RenderTarget;
  readonly colour: TslNode;
  private readonly ownsInput: boolean;
  private readonly passes:{material:NodeMaterial;target:RenderTarget}[]=[];
  constructor(side:number,height:number,externalInput?:RenderTarget){
    this.ownsInput=externalInput===undefined;
    this.input=externalInput??scratch();
    if(this.ownsInput)this.input.setSize(side,height);
    const colour=texture(this.input.texture);
    const levels:ColourTexture[]=[colour];
    for(let level=1;level<=STAGES;level++){
      const target=scratch();
      const w=levelSize(side,level), h=levelSize(height,level);
      target.setSize(w,h);
      const source=levels[level-1]!;
      const step=vec2(0.5/levelSize(side,level-1),0.5/levelSize(height,level-1));
      const material=new NodeMaterial();
      ${down}
      levels.push(texture(target.texture));
      this.passes.push({material,target});
    }
    ${section("const { sizes, tints, intensity, gaussianIntensity }", "const radius = uniform(1)")}
      const w=levelSize(side,level), h=levelSize(height,level);
      across.setSize(w,h);
      out.setSize(w,h);
      const r=bloomRadius(w,sizes[stageIndex]??0);
      const taps=Math.min(Math.ceil(r),MAX_RADIUS)+1;
      let total=0;
      for(let i=1-taps;i<taps;i++)total+=Math.exp(SHAPE*(i/r)**2);
      const radius=float(r);
      const reach=float(taps-1);
      const norm=float(1/total);
      const texel=vec2(1/w,1/h);
      const downSource=levels[level]!;
      const acrossTexture=texture(across.texture);
      const additive=previous;
      ${blur}
      this.passes.push({material:acrossMaterial,target:across});
      this.passes.push({material:outMaterial,target:out});
      previous=texture(out.texture);
    }
    if(!previous)throw new Error("Missing bloom result");
    this.colour=vec4(colour.rgb.add(previous.sample(uv()).rgb),colour.a);
  }
  update(draw:(m:NodeMaterial,t:RenderTarget)=>void):void{
    for(const pass of this.passes)draw(pass.material,pass.target);
  }
  dispose():void{
    if(this.ownsInput)this.input.dispose();
    for(const pass of this.passes){pass.material.dispose();pass.target.dispose();}
  }
}
`,
  );
}
