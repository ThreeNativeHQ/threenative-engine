import {writeFileSync} from "node:fs";
import {join} from "node:path";

// Preserve core's throttle, stale-frame clock, landing order and counters. The
// host owns each copy until a poll lands it or the owner drops the ticket.
export function stageGPUReadback(out,source) {
 const module=source("gpu-readback");
 const part=name=>module.find(s=>s.name?.text===name);
 const readback=part("GPUReadback");
 const code=readback.getText()
   .replace("#attribute: unknown;", "#attribute: InstancedBufferAttribute | undefined;")
   .replace("request(renderer: IRendererLike)", "request(_renderer?: IRendererLike)")
   .replace("this.#frame += 1;", "this.#frame += 1; this.#poll();")
   .replace(/ {4}renderer\s*\.readback[\s\S]*?\.catch\(\(\) => this\.#fail\(\)\);/, `    const attribute=this.#attribute;
    if(!attribute)throw new Error("TN_NATIVE_STORAGE_RELEASED");
    const id=playerGpuStorageRead(attribute.handle.id);
    if(id===0n) this.#fail();
    else this.#tickets.push({id,issuedFrame,data:new Float32Array(attribute.count*attribute.itemSize)});
  }
  #tickets:{id:bigint;issuedFrame:number;data:Float32Array}[]=[];
  #poll():void {
    if(settling)return;
    for(let i=this.#tickets.length-1;i>=0;i--){
      const t=this.#tickets[i];
      const status=playerGpuStoragePoll(t.id,new Uint8Array(t.data.buffer));
      if(status===0) continue;
      this.#tickets.splice(i,1);
      playerGpuStorageDrop(t.id);
      if(status<0)this.#fail();
      else this.#land(t.data.buffer as ArrayBuffer,t.issuedFrame);
    }`)
   .replaceAll(/(get (?:pending|data|stats|staleFrames|sample)\(\)[^\n]*\{\n|take\(\): IGPUReadbackSample\[\] \{\n)/g, "$1    this.#poll();\n")
   .replace("this.#released = true;", `this.#released = true;
    for(const t of this.#tickets)playerGpuStorageDrop(t.id);
    this.#tickets.length=0;`);
 if(!code.includes("playerGpuStorageRead("))throw new Error("Missing GPUReadback request");
 writeFileSync(join(out,"gpu-readback.ts"),[
  'import type {ComputeNode,InstancedBufferAttribute} from "three/webgpu";',
  `interface IRendererLike { compute(node: ComputeNode): void; }
let settling=false;
export function setReadbackSettling(value:boolean):void{settling=value;}
declare function playerGpuStorageRead(id:number):bigint;
declare function playerGpuStoragePoll(ticket:bigint,output:Uint8Array):number;
declare function playerGpuStorageDrop(ticket:bigint):void;
declare function playerGpuStorageRelease(id:number):void;
declare function playerComputeBatch(nodes:Uint8Array):number;
export function dispatchPasses(passes:readonly ComputeNode[]):void{
 if(!passes.length)return;
 const ids=new Float64Array(passes.length);
 for(let i=0;i<passes.length;i++)ids[i]=passes[i].nodeId;
 if(!playerComputeBatch(new Uint8Array(ids.buffer)))throw new Error("TN_NATIVE_COMPUTE_BATCH");
}
export function releaseStorage(attribute:InstancedBufferAttribute):void{
 playerGpuStorageRelease(attribute.handle.id);
}`,
  part("IGPUReadbackOptions").getText().replace("attribute: unknown","attribute: InstancedBufferAttribute"),
  part("IGPUReadbackSample").getText(),code,
 ].join("\n"));
}
