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
 const pendingTicks:(()=>void)[]=[];
 export function flushAnimationTicks():void{
  for(const apply of pendingTicks)apply();
  pendingTicks.length=0;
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
      pendingTicks.push(()=>{
      this.#batchQueued=false;
      if(!playerAnimationTick(this.mixer.handle.id,action.handle.id,this.#strideRoot.handle.id,dt,
        measured.groundSpeed,this.#strideSynced?this.#strideRate:0,sync,this.#batchReset,step,this.#tickBytes))
        throw new Error("TN_NATIVE_ANIMATION");
      this.#engineBank=!step;
      if(step)this.#skippedFrames=0;
      this.#batchReset = false;
      this.#jsGapDt += dt;
      this.#strideRate=this.#tickResult[0]!;
      this.#strideGroundSpeed=this.#tickResult[1]!;
      this.#strideInPlace=measured.inPlace;
      this.#strideSynced=measured.groundSpeed>=CLIP_GROUND_FLOOR && sync;
      this.#strideOverridden=measured.groundSpeed>=CLIP_GROUND_FLOOR && !sync;
      if(this.#tickResult[2]! & 2)this.#advancedFrames++;
      });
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
