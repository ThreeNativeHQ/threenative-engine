// Native mixers evaluate synchronously each tick. Stage core's play, weighted
// transitions and stride measurement without its deferred evaluation scheduler.
export function rigSource(source) {
  const animation = source("animation");
  const player = animation.find((s) => s.name?.text === "AnimationPlayer");
  const named = (s) => s.name?.getText() ?? s.declarationList?.declarations[0]?.name.getText();
  const select = (nodes, names) =>
    names.map((name) => nodes.find((s) => named(s) === name).getText()).join("\n");
  const helpers = select(animation, [
    "IAnimationPlayOptions",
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
    .replaceAll("this.#settle();", "")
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
 export class AnimationPlayer {
 readonly root:Object3D;
 readonly mixer:AnimationMixer;
 ${members}
 constructor(options:{root:Object3D;clips?:readonly AnimationClip[];requiredClips?:readonly string[];strideRoot?:Object3D;strideSync?:boolean}) {
  this.root=options.root;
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
 update(dt:number):void{
  const before=this.mixer.time;
  this.mixer.update(dt);
  if(this.#current!==undefined&&!this.#finished&&this.mixer.time!==before)this.#advancedFrames++;
  if(this.#mode==="once"&&this.#actions.get(this.#current??"")?.paused)this.#finished=true;
  ${advance.getText()}
  // Core measures the newly contributing clips after advancing the blend.
  this.#advanceBlend(dt);
  this.#syncStride(dt);
 }
 dispose():void{this.mixer.stopAllAction();this.mixer.uncacheRoot(this.root);}
 }
 ${source("skeletal-mesh").find(s=>s.name?.text==="mapSizeToClone").getText()}
 export class SkeletalMesh3D extends AnimationPlayer {
 constructor(options:{source:Object3D;size?:INormaliseToMetresOptions;clips?:readonly AnimationClip[];requiredClips?:readonly string[];strideRoot?:Object3D;strideSync?:boolean}) {
  const root=new SkeletonUtils().clone(options.source);
  root.readModelChildren();
  super({root,clips:options.clips,requiredClips:options.requiredClips,strideRoot:options.strideRoot,strideSync:options.strideSync});
  if(options.size!==undefined)normaliseToMetres(root,mapSizeToClone(options.source,root,options.size));
 }
 }
 `;
}
