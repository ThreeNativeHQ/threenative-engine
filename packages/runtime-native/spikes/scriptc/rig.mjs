// Use the same projected rig rates and native mixer time bank as core.
export function rigSource(source) {
  const animation = source("animation");
  const player = animation.find((s) => s.name?.text === "AnimationPlayer");
  const named = (s) => s.name?.getText() ?? s.declarationList?.declarations[0]?.name.getText();
  const select = (nodes, names) =>
    names.map((name) => nodes.find((s) => named(s) === name).getText()).join("\n");
  const helpers = select(animation, [
    "IAnimationPlayOptions",
    "IAnimationUpdateRateReport",
    "AnimationMode",
    "IStrideReport",
    "IClipStride",
    "STRIDE_RATE_MIN",
    "STRIDE_RATE_MAX",
    "STRIDE_SPEED_FLOOR",
    "CLIP_GROUND_FLOOR",
    "PLANT_SAMPLES",
    "CONTACT_BAND",
    "PLANT_BAND",
    "scratchWorld",
    "scratchScale",
    "cornerX",
    "cornerY",
    "cornerZ",
    "cornerOrder",
    "clipRootMotionSpeed",
    "tracksTargetRoot",
    "cameraCarried",
    "contactBox",
    "contactPoint",
    "IDENTITY",
    "worldOf",
    "composeLocal",
    "multiplyInto",
    "footPlantSpeed",
    "blendTargets",
  ])
    .replace("(node as { isCamera?: boolean }).isCamera === true", "node instanceof Camera")
    .replace(
      /const mesh = object as Object3D & .*\n .*return undefined;/u,
      "if (!(object instanceof Mesh) || object instanceof SkinnedMesh) return undefined; const mesh=object;",
    )
    // Native matrices expose their elements directly, so the copyMatrixWorld bridge is redundant.
    .replace(/if \(copyMatrixWorld\(object, scratchMatrixWorld\)\).*\n {2}else /u, "")
    .replace("const parentOf = new Map(objects.map((object, index) => [object, index]));",
      "const parentOf = new Map<Object3D,number>(); objects.forEach((object,index)=>parentOf.set(object,index));");
  const members = select(player.members, [
    "#updateFrame",
    "#skippedFrames",
    "#engineBank",
    "#actions",
    "#clips",
    "#current",
    "#mode",
    "#advancedFrames",
    "#finished",
    "#posed",
    "#fadeOut",
    "#fadeElapsed",
    "#fadeDuration",
    "#fadeInFrom",
    "current",
    "advancedFrames",
    "finished",
    "posed",
    "clip",
    "#playAction",
    "#replayCurrent",
    "#playCurrent",
    "#playNext",
    "#poseAtStart",
    "#start",
    "play",
    "#blendTargets",
    "#blendDuration",
    "#blendElapsed",
    "#blendStarts",
    "playWeighted",
    "#dominantPhase",
    "#startBlendParticipant",
    "#advanceBlend",
    "#settleBlend",
    "#clipGroundSpeed",
    "#strideSync",
    "#strideRoot",
    "#batchReset",
    "#batchQueued",
    "#settle",
    "#jsGapDt",
    "#cameraCarried",
    "#lastRootPosition",
    "#hasLastRootPosition",
    "#strideGroundSpeed",
    "#strideRate",
    "#strideSynced",
    "#strideOverridden",
    "#strideInPlace",
    "stride",
    "#measureOf",
    "#trackScale",
    "#syncStride",
    "#syncBlendParticipants",
  ])
    .replace("#syncStride(dt: number): void {", "#syncStride(dt: number): void { if(dt>0){ dt += this.#jsGapDt; this.#jsGapDt=0; }")
    .replace(
      /if \(this.#current !== name \|\| this.#finished [^\n]+\n\s*this.#flushPending\(\);/u,
      "",
    )
    .replace("this.#flushPending();", "")
    .replace(/const shared = this.#sharedStride[\s\S]*?const rootMotion =/u, "const rootMotion =")
    .replace(/this.#rememberSharedStride\(clip, measured\);\s*\}/u, "")
    .replaceAll("this.mixer.getRoot() as Object3D", "this.root")
    .replaceAll(/\s*&&\s*!this.#timeScaleInterpolations.has\(action\)/gu, "")
    .replace(" || this.#timeScaleInterpolations.has(action)", "")
    .replaceAll(/this.#strideReportOnlyFor = [^;]+;/gu, "");
  const advance = player.members
    .flatMap((m) => Array.from(m.body?.statements ?? []))
    .find((s) => s.getText().startsWith("if (this.#fadeOut.length > 0)"));
  return `
 import {AnimationAction,AnimationClip,AnimationMixer,Camera,LoopOnce,LoopRepeat,SkeletonUtils,VectorKeyframeTrack} from "./gen/bindings.js";
 ${helpers}
 function localTrs(_object:Object3D):readonly number[]|undefined{return undefined}
 declare function playerAnimationTick(mixer:number,action:number,body:number,dt:number,speed:number,rate:number,sync:boolean,reset:boolean,step:boolean,out:Uint8Array):number;
 declare function playerAnimationTickBatch(count:number,input:Uint8Array,output:Uint8Array):number;
 let animationFrame=0;
 const rates:number[]=[], observed:number[]=[];
 export function prepareAnimation(scene:Object3D,camera:Camera,scale:number):void {
  if(!rates.length)return;
  if(camera.matrixWorldAutoUpdate===true)camera.updateMatrixWorld();
  const pairs=scene.__bandAnimation(camera,scale,++animationFrame);
  for(let i=0;i<pairs.length;i+=2){
   const id=pairs[i]!;
   rates[id]=pairs[i+1]!;
   observed[id]=animationFrame;
  }
 }
 const pendingPlayers:(AnimationPlayer|undefined)[]=[];
 const pendingActions:number[]=[];
 const pendingBodies:number[]=[];
 const pendingDts:number[]=[];
 const pendingSpeeds:number[]=[];
 const pendingRates:number[]=[];
 const pendingFlags:number[]=[];
 let pendingCount=0;
 const singleTickOut=new Float64Array(3);
 const singleTickOutBytes=new Uint8Array(singleTickOut.buffer);
 let batchCap=0;
 let batchIn=new Float64Array(0);
 let batchInBytes=new Uint8Array(0);
 let batchOut=new Float64Array(0);
 let batchOutBytes=new Uint8Array(0);
 function ensureBatchCapacity(count:number):void{
  if(count<=batchCap)return;
  batchCap=count;
  batchIn=new Float64Array(count*7);
  batchInBytes=new Uint8Array(batchIn.buffer);
  batchOut=new Float64Array(count*3);
  batchOutBytes=new Uint8Array(batchOut.buffer);
 }
 export function flushAnimationTicks():void{
  const count=pendingCount;
  if(count===0)return;
  pendingCount=0;
  if(count===1){
   const player=pendingPlayers[0]!;
   pendingPlayers[0]=undefined;
   const flags=pendingFlags[0]!;
   const step=(flags&1)!==0;
   const sync=(flags&2)!==0;
   const reset=(flags&4)!==0;
   const inPlace=(flags&8)!==0;
   const dt=pendingDts[0]!;
   const speed=pendingSpeeds[0]!;
   if(!playerAnimationTick(player.mixer.handle.id,pendingActions[0]!,pendingBodies[0]!,dt,speed,pendingRates[0]!,sync,reset,step,singleTickOutBytes))
    throw new Error("TN_NATIVE_ANIMATION");
   player.__applyTickResult(dt,speed,sync,inPlace,step,singleTickOut[0]!,singleTickOut[1]!,singleTickOut[2]!);
   return;
  }
  ensureBatchCapacity(count);
  for(let i=0;i<count;i++){
   const base=i*7;
   batchIn[base]=pendingPlayers[i]!.mixer.handle.id;
   batchIn[base+1]=pendingActions[i]!;
   batchIn[base+2]=pendingBodies[i]!;
   batchIn[base+3]=pendingDts[i]!;
   batchIn[base+4]=pendingSpeeds[i]!;
   batchIn[base+5]=pendingRates[i]!;
   batchIn[base+6]=pendingFlags[i]!&7;
  }
  const inView=count===batchCap?batchInBytes:new Uint8Array(batchIn.buffer,0,count*7*8);
  const outView=count===batchCap?batchOutBytes:new Uint8Array(batchOut.buffer,0,count*3*8);
  if(!playerAnimationTickBatch(count,inView,outView))
   throw new Error("TN_NATIVE_ANIMATION");
  for(let i=0;i<count;i++){
   const player=pendingPlayers[i]!;
   pendingPlayers[i]=undefined;
   const flags=pendingFlags[i]!;
   const step=(flags&1)!==0;
   const sync=(flags&2)!==0;
   const inPlace=(flags&8)!==0;
   const outBase=i*3;
   player.__applyTickResult(pendingDts[i]!,pendingSpeeds[i]!,sync,inPlace,step,batchOut[outBase]!,batchOut[outBase+1]!,batchOut[outBase+2]!);
  }
 }
 export class AnimationPlayer {
 readonly #staggerOffset=rates.length;
 #updateRate:"auto"|number="auto";
 #evaluated=false;
 readonly #tickResult = new Float64Array(3);
 readonly #tickBytes = new Uint8Array(this.#tickResult.buffer);
 readonly root:Object3D;
 readonly mixer:AnimationMixer;
 ${members}
 constructor(options:{root:Object3D;clips?:readonly AnimationClip[];requiredClips?:readonly string[];strideRoot?:Object3D;strideSync?:boolean;updateRate?:"auto"|number}) {
  this.root=options.root;
  this.updateRate=options.updateRate??"auto";
  rates.push(1);
  observed.push(0);
  this.root.__trackAnimationRate(this.#staggerOffset);
  this.#strideRoot=options.strideRoot??options.root;
  this.#strideSync=options.strideSync;
  this.mixer=new AnimationMixer(this.root);
  for(const clip of options.clips??[]){
   if(this.#clips.has(clip.name))throw new Error("Duplicate animation clip "+clip.name);
   this.#clips.set(clip.name,clip);
   this.#actions.set(clip.name,this.mixer.clipAction(clip));
  }
  for(const name of options.requiredClips??[]){
   const clip=this.clip(name);
   if(!name||!clip.tracks.some(track=>this.root.getObjectByName(track.name.split(".")[0])!=null)) throw new Error("Unbound animation clip "+name);
  }
 }
 // Core's #effectiveUpdateRate: an explicit updateRate replaces the measured band, and an event
 // (a one-shot, a fade, a blend still ramping) stays on the gameplay tick.
 #rateOf():number {
  if(this.mixer.timeScale!==1)return 1;
  if(this.#mode==="once"||this.#fadeOut.length>0||this.#blendElapsed<this.#blendDuration)return 1;
  if(this.#updateRate!=="auto")return this.#updateRate;
  const frame=observed[this.#staggerOffset]!;
  const rate=frame===0?1:frame===animationFrame?rates[this.#staggerOffset]!:8;
  return rate===2&&this.#strideSynced&&this.#strideGroundSpeed>=STRIDE_SPEED_FLOOR?1:rate;
 }
 get updateRate():"auto"|number{return this.#updateRate;}
 set updateRate(value:"auto"|number){
  if(value!=="auto"&&(!Number.isSafeInteger(value)||value<1))
   throw new Error("AnimationPlayer.updateRate requires 'auto' or a positive safe integer.");
  this.#updateRate=value;
 }
 get updateRateReport():IAnimationUpdateRateReport {
  const rate=this.#rateOf();
  return {rate,overridden:this.#updateRate!=="auto",evaluated:this.#evaluated,boneRate:rate};
 }
 #handBackToEngine():void {
  if(!this.#engineBank)return;
  this.#engineBank=false;
  const action=this.#actions.get(this.#current??"");
  if(action && !playerAnimationTick(this.mixer.handle.id,action.handle.id,0,0,0,0,false,false,true,this.#tickBytes))
   throw new Error("TN_NATIVE_ANIMATION");
 }
 __applyTickResult(dt:number,speed:number,sync:boolean,inPlace:boolean,step:boolean,r0:number,r1:number,r2:number):void{
  this.#batchQueued=false;
  this.#engineBank=!step;
  if(step)this.#skippedFrames=0;
  this.#batchReset = false;
  this.#jsGapDt+=dt;
  this.#strideRate=r0;
  this.#strideGroundSpeed=r1;
  this.#strideInPlace=inPlace;
  this.#strideSynced=speed>=CLIP_GROUND_FLOOR&&sync;
  this.#strideOverridden=speed>=CLIP_GROUND_FLOOR&&!sync;
  if(r2&2)this.#advancedFrames++;
 }
 update(dt:number,force=false):void{
  if (!Number.isFinite(dt) || dt < 0) throw new Error("AnimationPlayer.update requires a finite non-negative dt.");
  this.#settle();
  this.#updateFrame++;
  this.#skippedFrames++;
  const name = this.#current;
  if (name !== undefined && dt>0 && this.mixer.timeScale===1 && this.#mode==="loop" &&
      !this.#finished && this.#fadeOut.length === 0 && this.#blendTargets===undefined) {
    const action=this.#actions.get(name);
    if (action!==undefined && !action.paused) {
      const measured=this.#measureOf(name);
      this.#cameraCarried=cameraCarried(this.#strideRoot);
      const sync=this.#strideSync ?? !this.#cameraCarried;
      // Core queues steady loops through scene update. Gameplay may inspect the previous pose
      // until a player getter requests settlement or the loop reaches the physics phase.
      const rate=this.#rateOf();
      const step=force || (this.#updateFrame + this.#staggerOffset)%rate===0 || this.#skippedFrames>=rate;
      this.#evaluated=step;
      this.#batchQueued=true;
      const idx=pendingCount++;
      pendingPlayers[idx]=this;
      pendingActions[idx]=action.handle.id;
      pendingBodies[idx]=this.#strideRoot.handle.id;
      pendingDts[idx]=dt;
      pendingSpeeds[idx]=measured.groundSpeed;
      pendingRates[idx]=this.#strideSynced?this.#strideRate:0;
      pendingFlags[idx]=(step?1:0)|(sync?2:0)|(this.#batchReset?4:0)|(measured.inPlace?8:0);
      return;
    }
  }
  this.#handBackToEngine();
  this.#skippedFrames=0;
  this.#evaluated=true;
  this.#batchReset = true;
  const before=this.mixer.time;
  this.mixer.update(dt);
  if(this.#current!==undefined&&!this.#finished&&this.mixer.time!==before)this.#advancedFrames++;
  if(this.#mode==="once"&&this.#actions.get(this.#current??"")?.paused)this.#finished=true;
  ${advance.getText()}
  // Core measures the newly contributing clips after advancing the blend.
  this.#advanceBlend(dt);
  this.#syncStride(dt);
 }
 stop():void{
  this.#settle();
  this.#engineBank=false;
  this.#jsGapDt=0;
  this.#skippedFrames=0;
  this.#evaluated=false;
  this.mixer.stopAllAction();
  this.#current=undefined;
  this.#mode="loop";
  this.#finished=false;
  this.#advancedFrames=0;
  this.#fadeOut=[];
  this.#blendTargets=undefined;
  this.#blendDuration=0;
  this.#blendElapsed=0;
  this.#blendStarts.clear();
  this.#resetStride();
 }
 #resetStride():void{
  this.#hasLastRootPosition=false;
  this.#jsGapDt=0;
  this.#batchReset=true;
  this.#engineBank=false;
  this.#strideGroundSpeed=0;
  this.#strideRate=1;
  this.#strideSynced=false;
  this.#strideOverridden=false;
  this.#strideInPlace=false;
 }
 dispose():void{
  this.stop();
  this.root.__trackAnimationRate(-1);
  this.mixer.uncacheRoot(this.root);
  this.#actions.clear();
  this.#clips.clear();
  this.#clipGroundSpeed.clear();
 }
 }
 ${source("skeletal-mesh").find(s=>s.name?.text==="mapSizeToClone").getText()}
 export class SkeletalMesh3D extends AnimationPlayer {
 constructor(options:{source:Object3D;size?:INormaliseToMetresOptions;clips?:readonly AnimationClip[];requiredClips?:readonly string[];strideRoot?:Object3D;strideSync?:boolean;updateRate?:"auto"|number;gpuPose?:boolean}) {
  const root=new SkeletonUtils().clone(options.source);
  root.readModelChildren();
  super({root,clips:options.clips,requiredClips:options.requiredClips,strideRoot:options.strideRoot,strideSync:options.strideSync,updateRate:options.updateRate});
  if(options.size!==undefined)normaliseToMetres(root,mapSizeToClone(options.source,root,options.size));
 }
 }
 `;
}
