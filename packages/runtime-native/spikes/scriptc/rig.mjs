// Stage the single-action transitions against the native mixer. Weighted blends
// and the core scheduler require separate bindings and stay unavailable.
export function rigSource(source) {
  const animation = source("animation");
  const player = animation.find((s) => s.name?.text === "AnimationPlayer");
  const named = (s) => s.name?.getText();
  const members = (names) =>
    player.members
      .filter((s) => names.includes(named(s)))
      .map((s) => s.getText())
      .join("\n")
      .replaceAll("this.#settle();", "");
  const advance = player.members
    .flatMap((m) => Array.from(m.body?.statements ?? []))
    .find((s) => s.getText().startsWith("if (this.#fadeOut.length > 0)"));
  return `
 import {AnimationAction,AnimationClip,AnimationMixer,LoopOnce,LoopRepeat,SkeletonUtils} from "./gen/bindings.js";
 ${animation
   .filter((s) => ["IAnimationPlayOptions", "AnimationMode"].includes(named(s)))
   .map((s) => s.getText())
   .join("\n")}
 export class SkeletalMesh3D {
 readonly root:Object3D;
 readonly mixer:AnimationMixer;
 ${members(["#actions", "#clips", "#current", "#mode", "#advancedFrames", "#finished", "#posed", "#fadeOut", "#fadeElapsed", "#fadeDuration", "#fadeInFrom", "current", "advancedFrames", "finished", "posed", "clip", "#playAction", "#replayCurrent", "#playCurrent", "#playNext"])}
 constructor(options:{source:Object3D;clips?:readonly AnimationClip[];requiredClips?:readonly string[];strideRoot?:Object3D}) {
  this.root=new SkeletonUtils().clone(options.source);
  this.root.readModelChildren();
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
 play(name:string,options:IAnimationPlayOptions={}):void{
  const speed=options.speed??1;
  if(!(Number.isFinite(speed)&&speed>0))throw new Error("Invalid animation speed");
  const next=this.#actions.get(name);
  if(!next)throw new Error("Unknown animation clip "+name);
  if(this.#current===name)this.#playCurrent(next,options.mode,speed);
  else this.#playNext(name,next,options);
  this.mixer.update(0);
  this.#posed=true;
 }
 update(dt:number):void{
  const before=this.mixer.time;
  this.mixer.update(dt);
  if(this.#current!==undefined&&!this.#finished&&this.mixer.time!==before)this.#advancedFrames++;
  if(this.#mode==="once"&&this.#actions.get(this.#current??"")?.paused)this.#finished=true;
  ${advance.getText()}
 }
 dispose():void{this.mixer.stopAllAction();this.mixer.uncacheRoot(this.root);}
 }
 `;
}
