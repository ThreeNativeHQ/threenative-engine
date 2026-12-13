import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";
import { createRandom } from "../../core/src/random.js";
import { parseReplayRecording } from "../../core/src/replay-protocol.js";

it.runIf(process.env.SCRIPTW_SRC && process.env.TN_ENGINE_LIBS)(
  "loads a game, switches scenes and reuses the native device across frames",
  () => {
    const out = makeTempDirSync("scriptw-player-");
    try {
      const game = join(out, "src/game.ts");
      mkdirSync(join(out, "src"));
      writeFileSync(join(out, "size.bin"), new Uint8Array(1048577).fill(1));
      writeFileSync(join(out, "src/main.ts"), 'throw new Error("browser shell loaded");');
      const templates = relative(dirname(game), resolve("packages/create-threenative/templates"));
      const collapse = `
const merged=mergeByMaterial(stage.group,{label:"stage",skip:mesh=>{
 if(mesh.userData.moving===true)return true;
 for(let node=mesh.parent;node!==null && node!==stage.group;node=node.parent){
  if(node.userData.moving===true)return true;
 }
 return mesh.userData.solid===true||mesh.userData.faceted===true;
}});
let vertices=0,indices=0;
for(const baked of merged){
 const geo=baked.geometry;
 const count=geo.getAttribute("position").count;
 const elements=geo.index?.count??0;
 vertices+=count;
 indices+=elements;
 geo.computeBoundingBox();
 const box=geo.boundingBox;
 if(!box || baked.parent!==null)throw new Error("invalid static batch");
 let line="bounds "+count+" "+elements+" "+geo.getAttribute("normal").count+" "+(geo.hasAttribute("uv")?geo.getAttribute("uv").count:0);
 for(const v of [box.min.x,box.min.y,box.min.z,box.max.x,box.max.y,box.max.z])line+=" "+Math.round(v*1000);
 console.log(line);
}
console.log("merged "+merged.length+" "+vertices+" "+indices);
`;
      const clouds = `
const bank=new Group();
const cloudShape=new SphereGeometry(1,8,6);
cloudShape.userData.tnAssetPath="test/cloud";
const batch=new InstancedBatch({geometry:cloudShape,material:new MeshBasicMaterial()});
for(const lobe of cloudLobes(makeRng(4242))) batch.place(lobe);
const cloudMesh=batch.build({name:"clouds",parent:bank});
if(!cloudMesh || bank.children[0]!==cloudMesh || cloudMesh.count!==batch.count || !cloudMesh.boundingSphere || cloudMesh.userData.tnAssetPath!=="test/cloud")
 throw new Error("bad cloud batch");
console.log("clouds "+cloudMesh.count+" "+cloudMesh.instanceMatrix.count+" "+cloudMesh.name);
const m=new Matrix4();
for(let i=0;i<cloudMesh.count;i++){
 cloudMesh.getMatrixAt(i,m);
 let line="lobe "+i;
 for(let j=0;j<16;j++)line+=" "+Math.round(m.elements[j]*100000);
 console.log(line);
}
`;
      writeFileSync(
        game,
        `
import { createFollowCamera, setupCamera } from "${templates}/platformer/src/render/camera.js";
import { makeRng, buildStage } from "${templates}/platformer/src/level/Stage.js";
import { qualityPreset as platformer } from "${templates}/platformer/src/render/quality.js";
import { cloudLobes, skyTexture } from "${templates}/platformer/src/render/sky.js";
import { skyEnvironment } from "${templates}/platformer/src/render/skyEnvironment.js";
import { qualityPreset as shooter, materialLightingEnabled } from "${templates}/shooter/src/render/quality.js";
import { qualityPreset as collectathon } from "${templates}/collectathon/src/render/quality.js";
import { PathFollow3D, type IPathFollow3DSample, CameraShake, mergeByMaterial, mergeParts, type IMergePart, addInSlices, InstancedBatch, defineGame, Scene, type SceneFrame, afterPhysics, type ICtx, isMobile, isTouchscreenAvailable, getPlatform, type IThreeNativeConfig, type QualityTier, type IExposureSettings, type IWorldEnvironmentOptions, qualityTiers, qualityPreset, exposureSettings } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import { Heightfield, SnowField } from "@threenative/core/world";
import { rapier, attachSnowPhysics, Buoyancy3D, Area3D, VehicleBody3D, CharacterBody3D, RigidBody3D, CollisionShape3D, buildStaticColliders } from "@threenative/physics";
import { captureEnvironmentSnapshot, environmentSnapshotCurrent, measureEnvironment, reportEnvironmentContribution, sampleEnvironment } from "@threenative/core/render/environment";
import {mergeGeometries} from "three/addons/utils/BufferGeometryUtils.js";
import { BufferAttribute, Matrix4, SphereGeometry, PerspectiveCamera, Color, DataTexture, EquirectangularReflectionMapping, FloatType, RGBAFormat, BoxGeometry, Mesh, MeshBasicMaterial, Group, Vector3 } from "three";
if(isMobile() || isTouchscreenAvailable() || getPlatform().runtime!=="native" || getPlatform().os!=="linux")throw new Error("scriptw platform mismatch");
const config:IThreeNativeConfig={display:{maxFps:60}};
if(config.display?.maxFps!==60)throw new Error("scriptw config mismatch");
const tier:QualityTier=qualityTiers.resolve({gpuClass:"integrated"});
const options:IWorldEnvironmentOptions=qualityPreset(tier);
const meter:IExposureSettings={...exposureSettings,key:0.18};
if(tier!=="medium" || options.gtaoResolutionScale!==0.5 || meter.key!==0.18 || !meter.enabled || exposureSettings.key!==0.36)
 throw new Error("scriptw quality settings mismatch");
if(qualityTiers.resolve({software:true})!=="low" || qualityPreset("high").samples!==4)
 throw new Error("scriptw quality tier mismatch");
let rejected=false;
try { qualityPreset("unknown"); } catch { rejected=true; }
if(!rejected)throw new Error("scriptw accepted unknown quality");
if(platformer(tier).exposurePolicy?.key!==0.18 || collectathon(tier).exposurePolicy?.key!==0.18 || shooter(tier).exposurePolicy?.key!==0.14 || shooter(tier).gtaoSamples!==8)
 throw new Error("scriptw kit overrides mismatch");
if(materialLightingEnabled("high",{web:getPlatform().runtime==="web",rendererKind:"webgpu"}) || !materialLightingEnabled("high",{web:true,rendererKind:"webgpu"}))throw new Error("scriptw material gate mismatch");
${clouds}
const painted=new BoxGeometry();
const vertexCount=painted.getAttribute("position").count;
const colors=new Float32Array(3*vertexCount);
colors[0]=0.5;
painted.setAttribute("color",new BufferAttribute(colors,3));
const colorMerge=mergeGeometries([painted,painted],false);
const mergedColor=colorMerge.getAttribute("color");
if(mergedColor.count!==2*vertexCount || mergedColor.getX(vertexCount)!==0.5)throw new Error("lost vertex colors on native merge");
let mixedColor=false;
try{mergeGeometries([painted,new BoxGeometry()],false);}catch{mixedColor=true;}
if(!mixedColor)throw new Error("accepted inconsistent color attributes");
const mixed=new Group();
const shared=new MeshBasicMaterial();
mixed.add(new Mesh(new BoxGeometry(),shared),new Mesh(new BoxGeometry().deleteAttribute("uv"),shared));
let refusedMerge=false;
try{ mergeByMaterial(mixed,{label:"mixed"}); }catch{refusedMerge=true;}
if(!refusedMerge || mixed.children.length!==2)throw new Error("lost mixed UVs or source meshes");
const unsupportedBatch=new InstancedBatch({geometry:cloudShape,material:new MeshBasicMaterial(),autoLod:{maxPixelError:1}});
unsupportedBatch.place({position:[0,0,0]});
let refusedLod=false;
try { unsupportedBatch.build(); } catch { refusedLod=true; }
if(!refusedLod)throw new Error("accepted unsupported cloud LOD");
const rnd=makeRng();
const replay=makeRng(90210);
for(let i=0;i<100;i++)if(rnd()!==replay())throw new Error("stage replay diverged");
console.log("stage "+Math.floor(rnd()*4294967296));
const camera=new PerspectiveCamera();
setupCamera(camera);
const pivot=new Vector3(0,1,0);
const follow=createFollowCamera((_origin,_direction,far)=>far>4?4:undefined);
follow(camera,new Vector3(),2,1/60);
if(camera.fov!==52 || Math.abs(camera.position.distanceTo(pivot)-3.5)>0.00001)throw new Error("spring arm missed");
{
const points=[new Vector3(0,0,0),new Vector3(2,0,0),new Vector3(4,0,0)];
const path=new PathFollow3D({points,speed:2});
const sample:IPathFollow3DSample={point:new Vector3(),progress:0,tangent:new Vector3()};
path.advance(1,sample);
if(Math.abs(sample.point.x-2)>0.001||sample.tangent.x<0.99||sample.progress!==2)throw new Error("path advance");
path.advance(2,sample);
if(!path.completed||path.progress!==4)throw new Error("path stop");
const proj=path.project(new Vector3(2,0,1));
if(Math.abs(proj.lateralDistance-1)>0.001)throw new Error("projection");
const loop=new PathFollow3D({points,loop:true});
if(Math.abs(loop.sample(loop.totalLength+0.25).progress-0.25)>0.001)throw new Error("path wrap");
const shake=new CameraShake({amplitude:new Vector3(1,0,0),rotationAmplitude:new Vector3(),curve:Math.sin,frequency:1,decay:1});
shake.trigger().update(0.25);
const offset=shake.update(0.25);
if(Math.abs(offset.position.x-Math.exp(-0.25))>0.001)throw new Error("shake");
}
const physics=rapier();
class Boot extends Scene {
 override enter(ctx:ICtx):SceneFrame | undefined {
  const world=physics.physics;
  const floor=new Mesh(new BoxGeometry(10,1,10),new MeshBasicMaterial());
  floor.position.y=-0.5;
  floor.userData.solid=true;
  ctx.scene.add(floor);
  buildStaticColliders({physics:world},ctx.scene,{predicate:(node)=>node.userData.solid===true,collisionLayer:1,reachableCeiling:40});
  const actor=new Group();
  actor.position.y=1;
  const hero=new CharacterBody3D({
    physics:world,object:actor,shape:CollisionShape3D.capsule(0.2,0.3),entity:"hero",
    autostep:{maxHeight:0.4,minWidth:0.2},snapToGround:0.3,gravity:-36,maxFallSpeed:50,collisionLayer:2,
  });
  const block=new Group();
  block.position.set(-3,3,0);
  const body=new RigidBody3D({physics:world,object:block,shape:CollisionShape3D.box(1,1,1),mass:1,type:"dynamic"});
  body.linearVelocity={x:1,y:0,z:0};
  if(body.linearVelocity.x!==1)throw new Error("velocity");
  const area=new Area3D({physics:world,position:{x:0,y:1,z:0},shape:CollisionShape3D.box(0.5,2,1),collisionMask:2});
  let entries=0;
  let exits=0;
  area.on("bodyEntered",node=>{if(node===hero)entries++;});
  area.on("bodyExited",node=>{if(node===hero)exits++;});
  hero.velocity.x=1;
  for(let i=0;i<60;i++){hero.moveAndSlide(1/60);physics.update(1/60);}
  if(world.completedSteps!==60)throw new Error("physics step count");
  if(entries!==1||exits!==1||area.drainContacts().length!==2)throw new Error("area transitions");
  area.dispose();
  const hits=world.directSpaceState.intersectShape({shape:CollisionShape3D.sphere(1),position:actor.position,collisionMask:2});
  if(hits.length!==1||hits[0]?.body.id!==hero.body.id)throw new Error("shape");
  if(!hero.grounded || Math.abs(actor.position.y-0.51)>0.02 || Math.abs(actor.position.x-1)>0.02 || block.position.x<=-3)
    throw new Error("scriptw physics pose mismatch");
  const hit=world.directSpaceState.intersectRay({collisionMask:1,from:new Vector3(0,3,0),to:{x:0,y:-1,z:0}});
  if(hit===undefined || Math.abs(hit.distance-3)>0.02)throw new Error("scriptw physics ray mismatch");
  hero.teleport({x:3,y:5,z:0});
  body.dispose();
  if(actor.position.y!==5 || world.numBodies()!==2)throw new Error("scriptw physics body lifetime");
  const deck=new Group();
  deck.position.set(3,2,0);
  new RigidBody3D({object:deck,type:"kinematic",shape:CollisionShape3D.box(2,0.5,2),physics:world});
  for(let frame=0;frame<90;frame++){
    if(frame>=60)deck.position.x+=0.01;
    hero.moveAndSlide(1/60);
    physics.update(1/60);
  }
  if(!hero.grounded || actor.position.x<3.25 || Math.abs(actor.position.y-2.76)>0.02)
    throw new Error("scriptw moving platform mismatch");
  const wheel={position:{x:0,y:0,z:0},wheelRadius:0.3,suspensionRestLength:0.5,suspensionStiffness:10,dampingCompression:2,dampingRelaxation:2,wheelFrictionSlip:2,useAsSteering:true,useAsTraction:true};
  const car=new VehicleBody3D({physics:world,object:new Group(),shape:CollisionShape3D.box(1,1,1),mass:900,wheels:[wheel]});
  car.teleport({x:0,y:4,z:0},0);
  car.engineForce=2;
  car.setWheelFrictionSlip(0,1);
  physics.update(1/60);
  if(!Number.isFinite(car.speed)||Math.abs(car.wheelSuspensionLength(0)-0.5)>0.001)throw new Error("vehicle");
  car.dispose();
  const grass=CollisionShape3D.heightfield(2,2,new Float32Array([1,1,1,1]),{x:10,y:2,z:10});
  const field=new RigidBody3D({physics:world,type:"fixed",position:{x:20,y:1,z:0},shape:grass});
  const ball=new Group();ball.position.set(22,6,0);
  const pushed=new RigidBody3D({physics:world,type:"dynamic",object:ball,shape:CollisionShape3D.sphere(0.25),mass:1});
  pushed.applyForce({x:60,y:0,z:0});
  physics.update(1/60);
  const ground=world.directSpaceState.intersectRay({from:new Vector3(20,8,0),to:{x:20,y:0,z:0},collisionMask:1});
  if(!ground||Math.abs(ground.distance-5)>0.001||pushed.linearVelocity.x<=0)throw new Error("heightfield or applied force");
  const lift=new Buoyancy3D({body:pushed,volume:1,density:4,hullPoints:[{position:[0,0,0]}],
    surface:{sample:(_x:number,_z:number,_time:number)=>({height:9})}});
  const before=pushed.linearVelocity.y;
  physics.update(1/60);
  if(!(pushed.linearVelocity.y>before))throw new Error("missing buoyancy");
  lift.dispose();
  const free=pushed.linearVelocity.y;
  physics.update(1/60);
  if(!(pushed.linearVelocity.y<free))throw new Error("stale buoyancy");
  pushed.dispose();field.dispose();
  const snow = new SnowField({depth:0.3,field:Heightfield.fromSampler({
    rows:21,columns:21,depth:2,width:2,origin:{x:20,z:0},sampleHeight:()=>0,
  })});
  const surface = attachSnowPhysics({snow,physics:world,colliderTolerance:0,loadScale:50});
  ball.position.set(20,0.64,0);
  const dropped=new RigidBody3D({physics:world,object:ball,shape:CollisionShape3D.sphere(0.25),mass:5});
  surface.add(dropped);
  dropped.applyImpulse({x:0,y:-12,z:0});
  let pressed=false;
  for(let i=0;i<18;i++){
    physics.update(1/60);
    surface.step(1/60);
    if(surface.loadOf(dropped)>0)pressed=true;
  }
  const pose=world.simulation.readBodyTransform(dropped.body.id);
  const snapshot=surface.observe();
  if(!pressed || !pose || pose.position.y!==ball.position.y || !(snow.heightAt(20,0)<0.299) ||
    snapshot.colliderError!==0 || snapshot.colliderVersion!==snow.version)throw new Error("snow collider mismatch");
  dropped.dispose();
  surface.dispose();
  const ray=world.directSpaceState.intersectRay({from:new Vector3(20,1,0),to:{x:20,y:-1,z:0}});
  if(ray)throw new Error("snow collision after disposal");
  playtest("physics");
  afterPhysics(ctx,()=>{throw new Error("callback survived scene exit");});
  ctx.goto("route");
  return undefined;
 }
 override exit(ctx:ICtx):void { playtest("exit"); }
}
class Route extends Scene {
 override enter(ctx:ICtx):SceneFrame | undefined {
  const world=physics.physics;
  if(world.numBodies()!==0)throw new Error("boot cleanup");
  const stage=buildStage(makeRng(90210));
  stage.update(1/60,1/60);
  let nodes=0;
  let solid=0;
  stage.group.traverse((node)=>{nodes++; if(node.userData.solid===true)solid++;});
  console.log("route "+stage.goalX+" "+stage.checkpoints.length+" "+stage.spawn.x+" "+stage.spawn.y+" "+stage.spawn.z+" "+nodes+" "+solid);
  for(const c of stage.checkpoints)console.log("checkpoint "+c.x+" "+c.y+" "+c.z);
  const before=world.numBodies();
  buildStaticColliders({physics:world},stage.group,{predicate:(node)=>node.userData.solid===true});
  console.log("colliders "+(world.numBodies()-before));
  ${collapse}
  ctx.scene.add(stage.group);
  const camera=ctx.camera;
  if(!(camera instanceof PerspectiveCamera))throw new Error("default perspective");
  setupCamera(camera);
  const track=createFollowCamera((origin,direction,far)=>world.directSpaceState.intersectRay({from:origin,to:origin.clone().addScaledVector(direction,far)})?.distance);
  afterPhysics(ctx,(dt)=>{
   track(camera,stage.spawn,0,dt);
   ctx.goto("play");
  });
  return undefined;
 }
}
class Play extends Scene {
 size=0;
 override async load(ctx:ICtx):Promise<void> {
  const source=new BoxGeometry();
  const translated=new Matrix4().makeTranslation(2,0,0);
  const pieces:IMergePart[]=[{geometry:source,matrix:translated,color:0xff0000},{geometry:source.toNonIndexed(),color:0x0000ff}];
  const merged=mergeParts(pieces,{label:"placed",preserve:["uv","normal"]});
  const colors=merged.getAttribute("color");
  if(merged.index!==null || merged.getAttribute("position").count!==72||colors.getX(0)!==1||colors.getZ(36)!==1||
     merged.getAttribute("uv").count!==72||merged.getAttribute("normal").count!==72||
     merged.getAttribute("position").getX(0)!==2.5||source.getAttribute("position").getX(0)!==0.5)throw new Error("merge data");
  const packed=new BoxGeometry();
  const count=packed.getAttribute("position").count;
  packed.setAttribute("position",new BufferAttribute(new Int16Array(3*count).fill(32767),3,true));
  packed.setAttribute("uv",new BufferAttribute(new Uint16Array(2*count).fill(65535),2,true));
  const decoded=mergeParts([{geometry:packed,matrix:translated},{geometry:source}],{label:"cooked",preserve:["uv"]});
  if(decoded.getAttribute("position").getX(0)!==3||decoded.getAttribute("uv").getY(0)!==1||
     packed.getAttribute("position").getX(0)!==1)throw new Error("merge cooked");
  const indexed=mergeParts([{geometry:source}],{label:"indexed"});
  if(indexed.index?.count!==36||indexed.hasAttribute("uv")||!indexed.hasAttribute("normal"))throw new Error("merge indexed");
  let denied=false;try{mergeParts([],{label:"empty"});}catch{denied=true;}
  if(!denied)throw new Error("merge empty");
  let sequence=0;
  const progress:number[]=[];
  const result=await addInSlices([1,2,3,4],(value)=>{sequence=sequence*10+value;},{sliceSize:2,while:()=>sequence<123,onProgress:(p)=>{progress.push(p.added);}});
  if(sequence!==123||!result.stopped||result.slices!==2||result.added!==3||progress.join(",")!=="2,3")throw new Error("slice order");

  const payload=[{geometry:source,matrix:translated},{geometry:source,matrix:translated}];
  let attachments=0;
  const budget=await addInSlices(payload,(piece)=>{attachments+=piece.geometry.getAttribute("position").count;});
  if(budget.added!==2||budget.sliceBudgetMs!==8||attachments!==48)throw new Error("default slices");
  ctx.scene.environment=skyTexture();
  const gradient=measureEnvironment(ctx.scene,32768);
  if(gradient.meanRadiance===null)throw new Error("missing platformer sky radiance");
  console.log("sky "+gradient.meanRadiance);
  const halfSky=skyEnvironment();
  ctx.scene.environment=halfSky;
  const halfImage=halfSky.image;
  if(!("data" in halfImage) || !(halfImage.data instanceof Uint16Array))throw new Error("missing half float data");
  if(measureEnvironment(ctx.scene,32768).status!=="unknown")throw new Error("half float must remain unqualified");
  const sky=new DataTexture(new Uint8Array([255,0,0,255,0,0,255,255]),1,2);
  sky.mapping=EquirectangularReflectionMapping;
  ctx.scene.environment=sky;
  ctx.scene.environmentIntensity=2;
  const snapshot=captureEnvironmentSnapshot(ctx.scene);
  if(!environmentSnapshotCurrent(ctx.scene,snapshot))throw new Error("fresh sky rejected");
  const measured=measureEnvironment(ctx.scene,2);
  if(measured.meanRadiance===null || Math.abs(measured.meanRadiance-0.2848)>1e-6)throw new Error("sky radiance mismatch");
  if(measureEnvironment(ctx.scene,1).status!=="unknown")throw new Error("sky texel limit ignored");
  const sample=await sampleEnvironment(null,ctx.scene,{web:false,rendererKind:"webgpu"});
  if(sample.measurement.status!=="unknown" || !environmentSnapshotCurrent(ctx.scene,sample))throw new Error("GPU gate mismatch");
  sky.needsUpdate=true;
  if(environmentSnapshotCurrent(ctx.scene,snapshot))throw new Error("stale sky accepted");
  const pixels=sky.image;
  if(!("data" in pixels))throw new Error("missing pixel storage");
  pixels.data=new Uint8Array([1]);
  let refused=false;
  try { sky.needsUpdate=true; } catch { refused=true; }
  if(!refused)throw new Error("invalid pixel count reached native upload");
  const hdr=new DataTexture(new Float32Array([2,2,2,1]),1,1,RGBAFormat,FloatType);
  hdr.mapping=EquirectangularReflectionMapping;
  ctx.scene.environment=hdr;
  const report=reportEnvironmentContribution(ctx.scene,{darkThreshold:0.02,rimGain:0.6,fillGain:0.4,fillAdmitted:true,fillColor:new Color(1,1,1),maxSourceTexels:1});
  if(report.meanRadiance!==4 || report.environmentState!=="bright")throw new Error("HDR report mismatch");
  ctx.scene.environment=null;
  ctx.scene.environmentIntensity=1;
  const [path]=await ctx.assets.resolve("size.bin");
  if(path!=="size.bin")throw new Error("asset resolve");
  const warm=await ctx.assets.prefetch([path]);
  if(warm.requested!==1||warm.settled!==1||warm.requestedBytes||warm.settledBytes||ctx.assets.progress.requested)
    throw new Error("installed asset prefetch");
  const request=ctx.assets.load(path);
  const loadProgress=ctx.assets.progress;
  if(loadProgress.requested!==1||loadProgress.pending.length+loadProgress.settled!==1||
    (loadProgress.pending.length&&loadProgress.pending[0]!==path))throw new Error("asset pending");
  const bytes=await request;
  const loaded=ctx.assets.progress;
  if(loaded.pending.length||loaded.settled!==1)throw new Error("asset settled");
  let rejected=false;
  try{await ctx.assets.load("missing.bin");}catch{rejected=true;}
  const failed=ctx.assets.progress;
  if(!rejected||failed.settled!==2||failed.pending.length)throw new Error("asset failed");
  this.size=bytes[1048576]!;
  playtest("loaded");
 }
 override enter(ctx:ICtx):SceneFrame | undefined {
  if(physics.physics.numBodies()!==0)throw new Error("scriptw scene leaked bodies");
  ctx.camera=new PerspectiveCamera(60,1,0.1,100);
  ctx.camera.position.z=4;
  ctx.scene.add(new Mesh(new BoxGeometry(this.size,this.size,this.size),new MeshBasicMaterial({color:0xffffff})));
  const unsubscribe=afterPhysics(ctx,()=>{throw new Error("removed callback fired");});
  unsubscribe();
  const falling=new Group();
  new RigidBody3D({physics:physics.physics,object:falling,shape:CollisionShape3D.box(1,1,1),mass:1,type:"dynamic"});
  afterPhysics(ctx,(dt)=>{
   if(dt===1/60 && falling.position.y<0)playtest("solved");
  });
  let frame=0;
  return (frameCtx,dt)=>{
   if(frame===0 && falling.position.y!==0)throw new Error("physics ran before frame");
   frameCtx.camera.position.x=frame===1 ? 0.5 : 0;
   frame++;
   if(frameCtx.input.pressed("Space") && dt===1/60 && frameCtx.time>0) playtest("tick");
  };
 }
 override update(_ctx:ICtx,_dt:number):void {
  throw new Error("update called alongside frame");
 }
}
const game=defineGame({start:"boot",scenes:[new Boot("boot"),new Route("route"),new Play("play")],physics});
export default game;
`,
      );
      const runner = fileURLToPath(new URL("../spikes/scriptc/run.mjs", import.meta.url));
      const log = execFileSync(
        process.execPath,
        [runner, "--player", game, "--canvas", "--frames", "4"],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            TN_PLAYER_CLOCK: "frame-step",
            SPIKE_OUT: out,
            TN_PLAYER_KEYS: "Space",
            TN_PLAYER_ASSETS: out,
          },
        },
      );
      const reference = execFileSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "--input-type=module",
          "-e",
          `import { Scene } from "three";
         import { skyTexture } from "../create-threenative/templates/platformer/src/render/sky.ts";
         import { measureEnvironment } from "./src/render/environment/environmentContribution.ts";
         const scene = new Scene();
         scene.environment = skyTexture();
         console.log(measureEnvironment(scene,32768).meanRadiance);`,
        ],
        // FORCE_COLOR in the caller would wrap printed numbers in ANSI codes.
        { cwd: "packages/core", encoding: "utf8", env: { ...process.env, FORCE_COLOR: "0" } },
      );
      expect(Number(log.match(/^sky (.+)$/m)?.[1])).toBeCloseTo(Number(reference), 6);
      const stageReference = execFileSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "--input-type=module",
          "-e",
          `import {buildStage, makeRng} from "../create-threenative/templates/platformer/src/level/Stage.ts";
         import {mergeByMaterial} from "../core/src/merge-parts.ts";
         import {InstancedBatch} from "../core/src/instanced-batch.ts";
         import {cloudLobes} from "../create-threenative/templates/platformer/src/render/sky.ts";
         import {Group, Matrix4, SphereGeometry, MeshBasicMaterial} from "three";
         ${clouds}
         import {rapier, buildStaticColliders} from "./src/index.ts";
         const stage=buildStage(makeRng(90210));
         stage.update(1/60,1/60);
         let nodes=0,solid=0;
         stage.group.traverse(node=>{nodes++;if(node.userData.solid===true)solid++;});
         console.log("route",stage.goalX,stage.checkpoints.length,stage.spawn.x,stage.spawn.y,stage.spawn.z,nodes,solid);
         for(const c of stage.checkpoints)console.log("checkpoint",c.x,c.y,c.z);
         const plugin=rapier();
         const ctx={physics:undefined};
         await plugin.setup(ctx);
         const bodies=buildStaticColliders(ctx,stage.group,{predicate:node=>node.userData.solid===true});
         console.log("colliders",bodies.length);
         ${collapse}
         await plugin.dispose?.(ctx);`,
        ],
        { cwd: "packages/physics", encoding: "utf8", env: { ...process.env, FORCE_COLOR: "0" } },
      );
      const route = /^(?:merged|bounds|clouds|lobe|route|checkpoint|colliders) .+$/gm;
      expect(stageReference).toContain("merged 24 79176 200214");
      expect(stageReference).toContain("clouds 124 128 clouds");
      expect(stageReference).toContain("route 92 10 -5 1.2 0 1672 34");
      expect(stageReference).toContain("colliders 33");
      expect(log.match(route)).toEqual(stageReference.match(route));
      const random = createRandom(90210);
      for (let i = 0; i < 100; ++i) random();
      expect(log).toContain(`stage ${Math.floor(random() * 4294967296)}`);
      const inspect = fileURLToPath(new URL("../scripts/inspect-js-free.mjs", import.meta.url));
      expect(
        execFileSync(process.execPath, [inspect, "--binary", join(out, "player/bin/game")], {
          encoding: "utf8",
        }),
      ).toContain("JS_FREE_OK");
      const pixels = Array.from(log.matchAll(/^frame \d+ pixels ([1-9]\d*)$/gm), (m) => m[1]);
      expect(pixels).toHaveLength(4);
      expect(pixels[1]).not.toBe(pixels[0]);
      expect(pixels[2]).not.toBe(pixels[1]);
      expect(pixels[3]).toBe(pixels[1]);
      expect(log.match(/Initializing headless mode/g)).toHaveLength(1);
      const presented = execFileSync("sh", ["scripts/xvfb.sh", join(out, "player/bin/game")], {
        encoding: "utf8",
        env: {
          ...process.env,
          TN_PLAYER_CLOCK: "frame-step",
          TN_SCRIPTW_WINDOW: "1280x720",
          TN_PLAYER_KEYS: "Space",
          TN_PLAYER_ASSETS: out,
        },
      });
      expect(presented).toContain("TN_SCRIPTW_PRESENT 1280x720");
      expect(presented).toContain("event tick");
      expect(presented).toContain("frame 4 presented");
      expect(presented).not.toMatch(/frame \d+ pixels/);
      expect(log).toMatch(
        /event physics[\s\S]*event exit[\s\S]*frame 1 pixels [1-9]\d*[\s\S]*event loaded[\s\S]*event tick[\s\S]*event solved[\s\S]*frame 2 pixels [1-9]\d*/,
      );
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  180000,
);

it.runIf(process.env.SCRIPTW_SRC && process.env.TN_ENGINE_LIBS)(
  "runs the Platformer entry, Boot and state with a scene that checks the headless host",
  () => {
    const out = makeTempDirSync("scriptw-kit-");
    try {
      writeFileSync(
        join(out, "sky.hdr"),
        Buffer.concat([
          Buffer.from("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 1\n"),
          Buffer.from([255, 0, 0, 129]),
        ]),
      );
      const kit = resolve("packages/create-threenative/templates/platformer");
      mkdirSync(join(out, "src/scenes"), { recursive: true });
      cpSync(join(kit, "src/render"), join(out, "src/render"), { recursive: true });
      copyFileSync(join(kit, "../kart/src/render/effects.ts"), join(out, "src/render/effects.ts"));
      writeFileSync(
        join(out, "pixel.png"),
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
          "base64",
        ),
      );
      for (const name of [
        "threenative.config.ts",
        "src/game.ts",
        "src/state.ts",
        "src/playtest-events.ts",
        "src/scenes/Boot.ts",
      ])
        copyFileSync(join(kit, name), join(out, name));
      writeFileSync(
        join(out, "src/scenes/Play.ts"),
        `
import {GPUParticles3D} from "@threenative/core";
import {HDRLoader} from "three/addons/loaders/HDRLoader.js";
import {EdgesGeometry as Edges,SphereGeometry,NoColorSpace,RepeatWrapping,SRGBColorSpace} from "three";
import {dustEffect} from "../render/effects.js";
import {Fn,instanceIndex,vec3} from "three/tsl";
import {SpriteNodeMaterial,type StorageBufferNode} from "three/webgpu";
import {setupPost} from "../render/postprocessing.js";
import {skyTexture} from "../render/sky.js";
import {Scene, WaveField, WorldEnvironment, type ICtx, type SceneFrame} from "@threenative/core";
import type {IPhysicsContext} from "@threenative/physics";
import {FloatType,HalfFloatType,RenderTarget,QuadMesh,NodeMaterial} from "three/webgpu";
declare function playerDrawPost(target:number,root:number,camera:number,graph:number,samples:number):number;
import {postTexture,ao,denoise,pipelineOutput,effectParameter,vec4,vec2,texture,textureLoad,screenCoordinate,ivec2,uniform,frameGroup} from "three/tsl";
import {AmbientLight,CustomToneMapping,Scene as PostWorld,PerspectiveCamera,Vector3,Mesh,BoxGeometry,MeshBasicMaterial,DirectionalLight,MeshPhysicalMaterial,MeshStandardMaterial,SkinnedMesh,InstancedMesh} from "three";
import {emitPlaytestEvent} from "../playtest-events.js";
import {createMaterialLighting} from "../render/materialLighting.js";
import {createLoadingScreen} from "../render/loading.js";
import game from "../game.js";
import type {GameState} from "../state.js";
export type GameCtx=ICtx<GameState,IPhysicsContext>;
const clock=typeof performance === "undefined" ? Date : performance;
const born=clock.now();
function coordinates(v:Vector3|null):number[]|null{return v?.toArray()??null;}
function groundMove(velocity: { x: number; z: number },x:number,z:number,speed:number,dt:number){
  velocity.x+=x*speed*dt;
  velocity.z+=z*speed*dt;
}
const position:{value:import("three").Vector3Like}={value:new Vector3(1,2,3)};
const velocity=new Vector3();
groundMove(velocity,1,-1,4,0.5);
const values=coordinates(velocity);
if(!(clock.now()>=born&&born>0) || position.value.z!==3 || coordinates(null)!==null ||
   !values || values[0]!==2 || values[2]!==-2)throw new Error("native vector layout or clock");
let disposals=0;
class Tracker {dispose():void{disposals++;}}
export class Play extends Scene<GameState,IPhysicsContext> {
 static override readonly initialState:GameState={
  checkpoint:0,coins:0,coyoteJumps:0,dashes:0,defeated:0,finished:false,gemTotal:5,gems:0,hearts:3,
  jumps:0,paused:false,peakRise:0,playerX:-5,grounded:false,respawns:0,stars:0,time:0,toast:"",topSpeed:0,uiReady:false
 };
 private finishLoading:(()=>void)|undefined;
 private disposeMeter:(()=>void)|undefined;
 override exit(ctx:GameCtx):void{
  // Direct output includes one fullscreen triangle. The metered world graph counts at V8's
  // boundary (Stress Lab mainDraws match V8): its two boxes (72 triangles), the graph's effect
  // and output triangles, and the antialias pass's five. A post sibling rebuilt every frame
  // drew none of those on its first frame, which this once read as 2/72.
  const totals=ctx.renderer.raw.info.render;
  const split=ctx.renderer.info.engine.frameSplit;
  // The metered pass combines like draws. Both paths submit 48 additional triangles,
  // including the collapsed range of the merged buffer.
  if(totals.drawCalls!==(this.disposeMeter?9:5) || totals.calls!==totals.drawCalls ||
     totals.triangles!==(this.disposeMeter?79:61) || split.mainDraws!==totals.drawCalls ||
     split.mainTriangles!==totals.triangles || split.shadowDraws!==0 || split.shadowTriangles!==0)
    throw new Error("wrong world draw counters "+totals.drawCalls+" "+totals.triangles);
  this.disposeMeter?.();
  this.finishLoading?.();this.finishLoading=undefined;super.exit(ctx);
 }
 override async load(ctx:GameCtx):Promise<void>{
  if(ctx.sceneLoad.progress!==0 || ctx.startup.progress!==ctx.state.getState().coins)throw new Error("wrong loading progress");
  const [url]=await ctx.assets.resolve("sky.hdr");
  if(!url)throw new Error("HDR URL");
  const panorama=await new HDRLoader().loadAsync(url);
  if(panorama.image.width!==1||panorama.image.height!==1||!panorama.flipY||panorama.type!==HalfFloatType||!("data" in panorama.image)||panorama.image.data?.[0]!==16384)throw new Error("HDR pixels");
  panorama.dispose();
  const pixel=await ctx.assets.texture("pixel.png");
  if(pixel.image.width!==1 || pixel.image.height!==1)throw new Error("bad texture size");
  pixel.dispose();
  const tiled=await ctx.assets.texture("pixel.png",{repeat:6.5,wrap:RepeatWrapping,anisotropy:8});
  if(tiled.colorSpace!==SRGBColorSpace||tiled.wrapS!==RepeatWrapping||tiled.wrapT!==RepeatWrapping||tiled.repeat.x!==6.5||tiled.repeat.y!==6.5||tiled.anisotropy!==8)throw new Error("tiled texture");
  tiled.dispose();
  const normal=await ctx.assets.texture("pixel.png",{data:true,repeat:[2,3]});
  if(normal.colorSpace!==NoColorSpace||normal.repeat.x!==2||normal.repeat.y!==3)throw new Error("data texture");
  normal.dispose();
  if(ctx.renderer.kind!=="webgpu")throw new Error("wrong renderer");
  {
  const cube=new BoxGeometry(1,2,3);
  const outline=new Edges(cube);
  const vertices=outline.getAttribute("position");
  if(vertices.count!==24 || vertices.getX(0)!==-0.5 || vertices.getZ(1)!==1.5 ||
     outline.type!=="EdgesGeometry" || outline.parameters.geometry!==cube || outline.parameters.thresholdAngle!==1)
    throw new Error("wrong indexed box edges");
  const sphere=new SphereGeometry(1,8,6).toNonIndexed();
  if(new Edges(sphere,15).getAttribute("position").count!==144 || new Edges().hasAttribute("position"))
    throw new Error("wrong edge threshold or empty source");
  const view=new PerspectiveCamera(50,1,0.1,100);
  view.position.z=4;
  const material=new SpriteNodeMaterial({toneMapped:false});
  material.scaleNode=vec2(0.6);
  material.colorNode=vec4(1,0,0,1);
  const start=({positions}:{positions:StorageBufferNode<"vec3">})=>Fn(()=>{positions.element(instanceIndex).assign(vec3(-1,0,0));})().compute(1);
  const process=({positions}:{positions:StorageBufferNode<"vec3">})=>Fn(()=>{positions.element(instanceIndex).assign(vec3(1,0,0));})().compute(1);
  const emitter=ctx.add(new GPUParticles3D({amount:1,material,start,process}));
  if(material.map!==null)throw new Error("soft sprite replaced a custom shader");
  const softMaterial=new SpriteNodeMaterial();
  const soft=new GPUParticles3D({amount:1,material:softMaterial,start,process});
  if(!softMaterial.transparent || softMaterial.map?.image.width!==64)throw new Error("missing default soft sprite");
  const shapedMaterial=new SpriteNodeMaterial();
  const shaped=new GPUParticles3D({amount:1,material:shapedMaterial,start,process,softSprite:{size:16,hardness:0.5}});
  if(shapedMaterial.map?.image.width!==16)throw new Error("ignored soft sprite dimensions");
  soft.detach();
  shaped.detach();
  softMaterial.dispose();
  shapedMaterial.dispose();
  const target=new RenderTarget(128,128,{type:FloatType,depthBuffer:false});
  for(let i=0;i<3;i++){
    if(i===1)emitter.process();
    if(i===2)emitter.restart();
    ctx.renderer.renderTarget(target,ctx.scene,view);
    const pixels=await ctx.renderer.readRenderTargetPixelsAsync(target,0,0,128,128);
    let sum=0;let x=0;
    for(let j=0;j<pixels.length;j+=4){sum+=pixels[j];x+=pixels[j]*((j/4)%128);}
    if(!(sum>0&&(i===1?x/sum>70:x/sum<58))) throw new Error("wrong particle position");
  }
  emitter.removeFromParent();
  emitter.detach();
  const dust=new GPUParticles3D({...dustEffect(),maxSpawnPerFrame:7});
  dust.emitParticle({count:3});
  ctx.add(dust);
  dust.emitParticle({count:5,origin:{x:1,y:2,z:3},direction:{x:2,y:4,z:2}});
  if(dust.stats.spawned!==7 || dust.stats.clamped!==1)throw new Error("lost queued particles or frame clamp");
  dust.process();
  dust.emitParticle({count:3});
  if(Number(dust.stats.spawned)!==10)throw new Error("particle budget did not reset");
  dust.removeFromParent();
  dust.detach();
  target.dispose();
  material.dispose();
  }
  const direct=new WorldEnvironment({authoredStages:()=>[],renderChainTier:"low",autoExposureEnabled:false,bloomEnabled:false,vignetteAmount:0,exposure:1.5,tonemapMode:"aces"});
  const applied=direct.apply(ctx.renderer,ctx.scene,ctx.camera);
  if(ctx.renderer.raw.toneMappingExposure!==1.5 || ctx.renderer.raw.toneMapping!==4)throw new Error("missing output state");
  const low=setupPost(ctx.renderer,ctx.scene,ctx.camera,{tier:"low"});
  if(low.tier!=="low")throw new Error("wrong tier");
  if(Number(ctx.renderer.raw.toneMapping)!==CustomToneMapping)throw new Error("filmic mapping missing");
  low.dispose();
  applied.dispose();
  {
  const world=new PostWorld();
  const view=new PerspectiveCamera(50,1,0.1,100);
  view.position.z=4;
  const sums:number[]=[];
  world.add(new AmbientLight(0xffffff,1));
  const block=new Mesh(new BoxGeometry(),new MeshStandardMaterial({color:0xffffff}));
  const back=new Mesh(new BoxGeometry(9,9,0.25),new MeshStandardMaterial({color:0xffffff}));
  back.position.z=0.24;
  world.add(block); world.add(back);
  const output=new RenderTarget(128,128,{type:FloatType,depthBuffer:false});
  // A fresh PMREM skips the target draw until its bake completes. The first synchronous sample must see the scene.
  world.environment=skyTexture();
  ctx.renderer.renderTarget(output,world,view);
  const lit=await ctx.renderer.readRenderTargetPixelsAsync(output,64,64,1,1);
  if(!(lit[0]>0))throw new Error("pending environment left the meter black");
  world.environment=null;
  for(let i=0;i<5;i++){
    const post=new WorldEnvironment({renderChainTier:"high",finalGatherMethod:"none",ssrEnabled:false,
    gtaoResolutionScale:0.5,gtaoScale:4,gtaoRadius:1,autoExposureEnabled:false,exposure:1,localExposureEnabled:false,
    gtaoEnabled:i<3,gtaoMultiBounceAlbedo:i===0?0:0.5,bloomEnabled:i>=2,unrealBloomEnabled:false,
    bloomStrength:0.5,bloomThreshold:i===3?0.1:0.85,bloomRadius:0.42,vignetteAmount:0,tonemapMode:"aces"}).apply(ctx.renderer,world,view);
    const meter=ctx.renderer.meter;
    if(!meter)throw new Error("no meter");
    world.updateMatrixWorld();view.updateMatrixWorld();
    ctx.renderer.renderTarget(meter.input,world,view);
    meter.draw(ctx.renderer,(world,camera)=>{ctx.renderer.renderTarget(output,world,camera);return 1;});
    const pixels=await ctx.renderer.readRenderTargetPixelsAsync(output,0,0,128,128);
    let sum=0;
    for(let j=0;j<pixels.length;j+=4)sum+=pixels[j];
    sums.push(sum);
    post.dispose();
  }
  if(!(sums[1]>sums[0]&&sums[4]>sums[1]))throw new Error("lost indirect AO or multi-bounce");
  if(!(sums[3]>sums[4]&&sums[2]<sums[4]))throw new Error("lost stock bloom threshold or occlusion");
  output.dispose();
  }
  {
  const world=new PostWorld();
  const view=new PerspectiveCamera(60,1,0.1,100);
  const reds:number[]=[],greens:number[]=[];
  view.position.set(0,1.6,4);
  view.lookAt(0,-0.1,0);
  world.add(new AmbientLight(0xffffff,1.5));
  const block=new Mesh(new BoxGeometry(1.4,1.5,1.2),new MeshStandardMaterial({color:0xff3311}));
  const floor=new Mesh(new BoxGeometry(10,0.25,10),new MeshStandardMaterial({color:0xaaaaaa,roughness:0.1,metalness:0}));
  floor.position.y=-0.875;
  world.add(block);world.add(floor);
  const output=new RenderTarget(128,128,{type:FloatType,depthBuffer:false});
  for(let i=0;i<4;i++){
    const post=new WorldEnvironment({renderChainTier:"high",finalGatherMethod:"none",ssrEnabled:i===1||i===3,ssgiEnabled:i>=2,
    gtaoResolutionScale:0.5,gtaoRadius:1,autoExposureEnabled:false,exposure:1,localExposureEnabled:false,
    gtaoEnabled:true,bloomEnabled:false,vignetteAmount:0,tonemapMode:"aces"}).apply(ctx.renderer,world,view);
    const meter=ctx.renderer.meter;
    if(!meter)throw new Error("no meter");
    world.updateMatrixWorld();view.updateMatrixWorld();
    ctx.renderer.renderTarget(meter.input,world,view);
    meter.draw(ctx.renderer,(world,camera)=>{ctx.renderer.renderTarget(output,world,camera);return 1;});
    const pixels=await ctx.renderer.readRenderTargetPixelsAsync(output,0,0,128,128);
    let sum=0;let green=0;
    for(let j=0;j<pixels.length;j+=4){sum+=pixels[j];green+=pixels[j+1];}
    reds.push(sum);greens.push(green);
    post.dispose();
  }
  if(!(reds[1]>reds[0]+1&&reds[3]>reds[2]+1))throw new Error("lost reflection on polished nonmetal");
  if(!(greens[2]+1<greens[0]&&greens[3]+1<greens[1]))throw new Error("lost indirect gather");
  output.dispose();
  }
  let stageRefused=false;
  try{
    new WorldEnvironment({renderChainTier:"low",autoExposureEnabled:false,bloomEnabled:false,vignetteAmount:0,tonemapMode:"aces",authoredStages:()=>[{name:"custom"}]}).apply(ctx.renderer,ctx.scene,ctx.camera);
  }catch{stageRefused=true;}
  if(!stageRefused)throw new Error("dropped authored stage");
  {
  const world=new PostWorld();
  const view=new PerspectiveCamera(50,1,0.1,100);
  view.position.z=4;
  const block=new Mesh(new BoxGeometry(),new MeshBasicMaterial());
  world.add(block);
  const back=new Mesh(new BoxGeometry(7,7,0.25),new MeshBasicMaterial());
  back.position.z=-0.65;world.add(back);
  const depth=postTexture("depth"), normal=postTexture("normal");
  const raw=ao(depth,null,view);
  effectParameter(raw,"radius",0.35);
  effectParameter(raw,"samples",16);
  const filtered=denoise(raw,depth,normal,view);
  effectParameter(filtered,"resolutionScale",1);
  const graph=pipelineOutput(vec4(filtered.r,postTexture("scene").g.mul(3),postTexture("emissive").b.add(postTexture("translucent").b),0.5),0);
  const target=new RenderTarget(128,128,{type:HalfFloatType,depthBuffer:false});
  const copy=new RenderTarget(128,128,{type:FloatType,depthBuffer:false});
  const mat=new NodeMaterial();mat.fragmentNode=texture(target.texture);
  const quad=new QuadMesh(mat);
  let occluded=0;
  for(let i=0;i<4;i++){
   block.visible=i%2===0;
   world.updateMatrixWorld();view.updateMatrixWorld();
   if(!playerDrawPost(target.handle.id,world.handle.id,view.handle.id,graph.nodeId,i>=2?4:0))throw new Error("draw post failed");
   ctx.renderer.renderTarget(copy,quad.mesh,quad.camera);
   const pixels=await ctx.renderer.readRenderTargetPixelsAsync(copy,0,0,128,128);
   let sum=0;
   for(let j=0;j<pixels.length;j+=4)sum+=pixels[j];
   if(pixels[1]!==3||pixels[3]!==0.5||!(sum>0&&sum<128*128))throw new Error("lost HDR post output");
   if(i%2===0)occluded=sum;
   else if(!(occluded<sum))throw new Error("AO ignored live scene");
   console.log("post "+i+" ao "+sum+" green "+pixels[1]+" blue "+pixels[2]+" alpha "+pixels[3]);
  }
  block.visible=true;
  playerDrawPost(0,0,0,0,0);
  target.dispose();copy.dispose();mat.dispose();quad.mesh.geometry.dispose();
  }
  const first=new RenderTarget(4,4,{type:HalfFloatType,depthBuffer:false});
  const target=new RenderTarget(2,2,{type:FloatType,depthBuffer:false});
  const pass=new NodeMaterial();
  pass.fragmentNode=vec4(uniform(0.5).setGroup(frameGroup),1,4,1);
  const quad=new QuadMesh(pass);
  ctx.renderer.renderTarget(first,quad.mesh,quad.camera);
  const second=new NodeMaterial();
  second.fragmentNode=textureLoad(texture(first.texture),ivec2(screenCoordinate.xy)).mul(vec4(0.5,0.5,0.5,1));
  quad.material=second;
  ctx.renderer.renderTarget(target,quad.mesh,quad.camera);
  const hdr=await ctx.renderer.readRenderTargetPixelsAsync(target,1,1,1,1);
  if(hdr.length!==4||hdr[0]!==0.25||hdr[1]!==0.5||hdr[2]!==2||hdr[3]!==1)throw new Error("bad HDR pixel "+hdr[0]+" "+hdr[1]+" "+hdr[2]+" "+hdr[3]);
  const metered=new WorldEnvironment({renderChainTier:"low",autoExposureEnabled:true,localExposureEnabled:true,bloomEnabled:false,vignetteAmount:0,tonemapMode:"aces"});
  const installed=metered.apply(ctx.renderer,ctx.scene,ctx.camera);
  const meter=ctx.renderer.meter;
  if(!meter||installed.stages.length!==0||!meter.local||installed.exposure!==meter)throw new Error("no meter");
  const grey=new NodeMaterial();
  grey.fragmentNode=vec4(0.18,0.18,0.18,1);
  quad.material=grey;
  ctx.renderer.renderTarget(meter.input,quad.mesh,quad.camera);
  meter.update(ctx.renderer);
  const meterSample=await ctx.renderer.readRenderTargetPixelsAsync(meter.result,0,0,1,1);
  if(!(Math.abs(meterSample[0]-1)<0.001&&Math.abs(meterSample[1]-0.18)<0.001))throw new Error("meter did not seed");
  const brighter=new NodeMaterial();
  brighter.fragmentNode=vec4(0.36,0.36,0.36,1);
  quad.material=brighter;
  ctx.renderer.renderTarget(meter.input,quad.mesh,quad.camera);
  meter.draw(ctx.renderer,(world,camera)=>{ctx.renderer.renderTarget(target,world,camera);return 1;});
  const resolved=await ctx.renderer.readRenderTargetPixelsAsync(target,1,1,1,1);
  if(!(Math.abs(resolved[0]-0.36*2**(0.8*Math.exp(-1/60)))<0.002))throw new Error("bad local exposure "+resolved[0]);
  const next=await ctx.renderer.readRenderTargetPixelsAsync(meter.result,0,0,1,1);
  if(!(Math.abs(next[0]-Math.exp(-1/60))<0.001&&Math.abs(next[1]-0.36)<0.001))throw new Error("meter did not adapt "+next[0]+" "+next[1]);
  const control:import("@threenative/core").AutoExposureNode|undefined=installed.exposure;
  if(!control)throw new Error("no exposure control");
  control.setExposureBias(-1);
  meter.update(ctx.renderer);
  const darker=await ctx.renderer.readRenderTargetPixelsAsync(meter.result,0,0,1,1);
  if(!(darker[0]<next[0]-0.025))throw new Error("bias did not move the meter "+darker[0]);
  installed.dispose();
  // The meter reads its input texture. The multisampled world resolve draws the live scene.
  const bloomWorld=new PostWorld();
  bloomWorld.add(quad.mesh);
  bloomWorld.updateMatrixWorld();
  const post = new WorldEnvironment({renderChainTier:"low",autoExposureEnabled:true,bloomEnabled:true,vignetteAmount:0.4,tonemapMode:"aces"}).apply(ctx.renderer,bloomWorld,quad.camera);
  const chain = ctx.renderer.meter;
  if (!chain || post.stages.join(",")!=="bloom,vignette,antialias") throw new Error("missing post stages");
  const targetHDR = new RenderTarget(128,128,{type:FloatType,depthBuffer:false});
  quad.material=grey;
  ctx.renderer.renderTarget(chain.input,quad.mesh,quad.camera);
  chain.draw(ctx.renderer,(world,camera)=>{ctx.renderer.renderTarget(targetHDR,world,camera);return 1;});
  const centre=await ctx.renderer.readRenderTargetPixelsAsync(targetHDR,64,64,1,1);
  const corner=await ctx.renderer.readRenderTargetPixelsAsync(targetHDR,0,0,1,1);
  // Uniform 18% grey metered to 0.36, then core's six tints and cosine-fourth mask.
  const lifted=0.36*(1+0.675*(0.3465+0.138+0.1176+0.066+0.066+0.061)/6);
  if (!(Math.abs(centre[0]-lifted)<0.002 && Math.abs(corner[0]-lifted/(1+2*(0.4*127/128)**2)**2)<0.002)) throw new Error("bad bloom or vignette "+centre[0]+" "+corner[0]+" expected centre "+lifted);
  post.dispose();
  const fixedBloom = new WorldEnvironment({renderChainTier:"low",autoExposureEnabled:false,exposure:1,bloomEnabled:true,vignetteAmount:0,tonemapMode:"aces"}).apply(ctx.renderer,bloomWorld,quad.camera);
  const fixedChain = ctx.renderer.meter;
  if(!fixedChain || fixedBloom.stages.join(",")!=="bloom,antialias")throw new Error("unexpected fixed bloom chain");
  const stripe = new NodeMaterial();
  stripe.fragmentNode=vec4(screenCoordinate.x.sub(64).abs().lessThan(8).select(8,0),0,0,1);
  quad.material=stripe;
  ctx.renderer.renderTarget(fixedChain.input,quad.mesh,quad.camera);
  fixedChain.draw(ctx.renderer,(world,camera)=>{ctx.renderer.renderTarget(targetHDR,world,camera);return 1;});
  const nearHalo=await ctx.renderer.readRenderTargetPixelsAsync(targetHDR,73,64,1,1);
  const farHalo=await ctx.renderer.readRenderTargetPixelsAsync(targetHDR,100,64,1,1);
  if(!(nearHalo[0]>farHalo[0] && farHalo[0]>0 && nearHalo[1]===0))throw new Error("missing bloom halo");
  fixedBloom.dispose();
  bloomWorld.remove(quad.mesh);
  stripe.dispose();
  targetHDR.dispose();
  if(ctx.renderer.meter!==undefined||Number(ctx.renderer.raw.toneMappingExposure)!==1)throw new Error("meter leaked");
  grey.dispose();brighter.dispose();
  const sea=new WaveField({waves:[
    {amplitude:0.09,direction:[0.8,0.6],speed:5.2,wavelength:17.1},
    {amplitude:0.07,direction:[0.3,0.95],speed:4.3,wavelength:11.9},
  ]});
  sea.setTime(0.125);
  const point=vec2(1.5,2.5);
  const sample=sea.sample(1.5,2.5,0.125);
  const water=new NodeMaterial();
  water.fragmentNode=vec4(sea.normalNode({point}),sea.heightNode({point}));
  quad.material=water;
  ctx.renderer.renderTarget(target,quad.mesh,quad.camera);
  const pixelWave=await ctx.renderer.readRenderTargetPixelsAsync(target,0,0,1,1);
  const expected=[sample.normal.x,sample.normal.y,sample.normal.z,sample.height];
  for(let i=0;i<4;i++){
    if(!(Math.abs(pixelWave[i]!-expected[i]!)<0.0001))throw new Error("bad wave pixel "+i+" "+pixelWave[i]+" "+expected[i]);
  }
  water.dispose();
  let badRead=false;
  try{await ctx.renderer.readRenderTargetPixelsAsync(target,2,0,1,1);}catch{badRead=true;}
  if(!badRead)throw new Error("read beyond target");
  target.dispose();
  first.dispose();
  second.dispose();
  quad.mesh.geometry.dispose();
  pass.dispose();
  const raw=ctx.renderer.raw as {shadowMap:{enabled:boolean;type:number}};
  const shadows=raw.shadowMap;
  shadows.enabled=true;
  shadows.type=2;
  if(!shadows.enabled || shadows.type!==2)throw new Error("lost shadow settings");
  ctx.camera.position.z=4;
  ctx.scene.add(new Mesh(new BoxGeometry(),new MeshBasicMaterial()));
  await ctx.renderer.compileAsync(ctx.scene,ctx.camera);
  ctx.scene.clear();
 }
 override enter(ctx:GameCtx):SceneFrame<GameState,IPhysicsContext>{
  if(disposals!==ctx.state.getState().coins)throw new Error("missed entity disposal "+disposals+" coins "+ctx.state.getState().coins);
  const standard=new MeshStandardMaterial();
  const physical=new MeshPhysicalMaterial();
  if(("isMeshPhysicalMaterial" in standard && standard.isMeshPhysicalMaterial===true) || !("isMeshPhysicalMaterial" in physical && physical.isMeshPhysicalMaterial===true))throw new Error("wrong material tag");
  const controls=createMaterialLighting(ctx.scene,ctx.camera,new DirectionalLight(),{web:false,rendererKind:ctx.renderer.kind,enabled:true});
  if(controls.controls.fillAdmitted || controls.debug().enabled)throw new Error("browser lighting on native");
  const skin=new SkinnedMesh(new BoxGeometry(),standard);
  const batch=new InstancedMesh(new BoxGeometry(),physical,1);
  const before=controls.debug().enrolledMeshes;
  controls.enroll(skin);
  controls.enroll(batch);
  controls.enroll(skin);
  if(controls.debug().enrolledMeshes!==before+2)throw new Error("lost mesh across specializations");
  controls.release(skin);
  controls.release(batch);
  if(controls.debug().enrolledMeshes!==before || skin.material!==standard || batch.material!==physical)throw new Error("lost mesh assignment");
  controls.dispose();
  const initialCoins=ctx.state.getState().coins;
  const remove=ctx.beforeRender(()=>{throw new Error("removed callback");});
  remove();
  ctx.beforeRender(()=>{
    if(ctx.state.getPublishedState().coins!==initialCoins+1)throw new Error("stale render callback");
    console.log("before draw "+initialCoins);
    ctx.beforeRender(()=>{throw new Error("callback registered during dispatch");});
  });
  const cover=createLoadingScreen(ctx);
  this.finishLoading=cover.finish;
  if(!ctx.canvasLayer.opaque || ctx.canvasLayer.scene.children.length<3)throw new Error("missing launch cover");
  ctx.entities.add("tracker",new Tracker());
  const staticMaterial=new MeshBasicMaterial();
  const moving=ctx.add(new Mesh(new BoxGeometry(),staticMaterial));
  const stable=ctx.add(new Mesh(new BoxGeometry(),staticMaterial));
  const exempt=ctx.add(new Mesh(new BoxGeometry(),staticMaterial));
  exempt.userData.batch="off";
  const box=ctx.entities.add("box",new Mesh(new BoxGeometry(),staticMaterial));
  if(ctx.entities.get("box")!==box)throw new Error("missing entity");
  let refused=false;
  try{ctx.entities.add("box",box);}catch{refused=true;}
  if(!refused)throw new Error("duplicate entity");
  if(ctx.add(box)!==box)throw new Error("lost object identity");
  if(ctx.viewport.size.width!==128 || ctx.viewport.size.height!==128 || ctx.viewport.safeArea.x!==0 || ctx.viewport.safeArea.y!==0 || ctx.viewport.safeArea.width!==128 || ctx.viewport.safeArea.height!==128 || ctx.input.raw.pointers.size!==0)throw new Error("bad headless viewport");
  const ray={origin:new Vector3(0,0,4),direction:new Vector3(0,0,-1),far:5,targets:box};
  if(ctx.raycast(ray)?.distance!==3.5)throw new Error("wrong ray distance");
  const hit=ctx.raycast({...ray,targets:[box]});
  if(!hit||hit.object!==box||hit.point.z!==0.5)throw new Error("lost hit details");
  ray.far=3;
  if(ctx.raycast(ray)!==undefined)throw new Error("miss beyond far");
  ctx.camera.position.z=4;
  if(ctx.physics.numBodies()!==0 || ctx.state.getState().hearts!==3)throw new Error("bad setup");
  if(initialCoins===1){
    const other=ctx.add(new Mesh(new BoxGeometry(),new MeshBasicMaterial({color:0xff0000})));
    other.position.x=0.75;
    const meter=new WorldEnvironment({renderChainTier:"low",autoExposureEnabled:true,ssrEnabled:false,gtaoEnabled:false,ssgiEnabled:false,bloomEnabled:false});
    this.disposeMeter=meter.apply(ctx.renderer,ctx.scene,ctx.camera).dispose;
  }
  return (frame,dt)=>{
   const coins=frame.state.getState().coins;
   const merged=frame.scene.children.filter(o=>o.userData.autoBatch===2);
   if(merged.length!==1 || !stable.visible || !moving.visible)throw new Error("missing automatic merge");
   moving.position.x=2;
   cover.update();
   if(frame.sceneLoad.progress!==1 || frame.startup.progress!==coins || frame.canvasLayer.opaque!==(coins===0))throw new Error("wrong launch handoff");
   const move=frame.input.vector("move");
   if(move.x!==1 || move.y!==0 || frame.input.justPressed("jump")!==(coins===0))throw new Error("bad actions");
   frame.state.set({coins:coins+1});
   if(frame.state.getState().coins!==coins+1 || Play.initialState.coins!==0)throw new Error("bad state");
   if(frame.state.getPublishedState().coins!==coins)throw new Error("early state publication");
   game.ui.send("pause");
   if(!game.paused || !frame.state.getPublishedState().paused)throw new Error("missed pause");
   game.ui.send("resume");
   if(game.paused || frame.state.getPublishedState().paused)throw new Error("missed resume");
   if(coins===0)frame.goto("boot");
   else emitPlaytestEvent({entity:"player",name:"landed"});
   console.log("coins "+frame.state.getState().coins+" dt "+Math.round(dt*60));
  };
 }
}
`,
      );
      const runner = fileURLToPath(new URL("../spikes/scriptc/run.mjs", import.meta.url));
      const log = execFileSync(
        process.execPath,
        [runner, "--player", join(out, "src/game.ts"), "--canvas", "--frames", "2"],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            TN_PLAYER_CLOCK: "frame-step",
            SPIKE_OUT: out,
            TN_PLAYER_KEYS: "KeyD,Space",
            TN_PLAYER_ASSETS: out,
          },
        },
      );
      const inspect = fileURLToPath(new URL("../scripts/inspect-js-free.mjs", import.meta.url));
      expect(
        execFileSync(process.execPath, [inspect, "--binary", join(out, "player/bin/game")], {
          encoding: "utf8",
        }),
      ).toContain("JS_FREE_OK");
      expect(log).toMatch(/TN_AUTO_BATCH:.*"event":"restored".*"given":1/);
      expect(log).toMatch(
        /coins 1 dt 1[\s\S]*before draw 0[\s\S]*frame 1 pixels [1-9]\d*[\s\S]*coins 2 dt 1[\s\S]*event player landed[\s\S]*before draw 1[\s\S]*frame 2 pixels [1-9]\d*/,
      );
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  180000,
);

it.runIf(process.env.SCRIPTW_SRC && process.env.TN_ENGINE_LIBS)(
  "runs a single scene with its own state and no physics plugin",
  () => {
    const out = makeTempDirSync("scriptw-no-physics-");
    try {
      mkdirSync(join(out, "src/scenes"), { recursive: true });
      const game = join(out, "src/game.ts");
      writeFileSync(
        game,
        `
import {debugFlag,defineGame,replay} from "@threenative/core";
import {UI_READY_INTENT} from "@threenative/core/ui-layer";
if(UI_READY_INTENT!=="tn:ready")throw new Error("UI protocol");
import {playtest} from "@threenative/core/playtest";
import {Start, type GameState, actions} from "./scenes/Start.js";
if(!debugFlag("stress")||!debugFlag("freeCam")||debugFlag("plainShadow")||debugFlag("noLods")||debugFlag("missingFlag976"))throw new Error("native debug flags");
const game=defineGame<GameState>({
  camera:{projection:"perspective",fov:57,near:0.6,far:95000},
  input:{...actions,look:{pointerRelative:true,captureOnClick:false},zoom:{scroll:true},confirm:{keys:["Enter"]},click:{mouseButtons:[0],strictMouseButtons:true},pad:{buttons:[0]},padOne:{buttons:[1]}},plugins:[replay(),playtest()],
  scenes:{start:Start},start:"start",seed:42,step:1/60,autoBatch:false
});
export default game;
`,
      );
      writeFileSync(
        join(out, "src/progress.ts"),
        `
export interface IProgress {readonly ready:boolean; advance():void;}
interface IStore {set(patch:Partial<{status:string}>):void;}
export function publish(state:IStore,progress:IProgress):void{
 progress.advance();
 state.set({status:progress.ready?"started":"wrong"});
}
`,
      );
      writeFileSync(
        join(out, "src/scenes/Start.ts"),
        `
import {publish,type IProgress} from "../progress.js";
import type {InputMap} from "@threenative/core";
import {createBackend} from "@threenative/backend";
import {mergeGeometries,mergeVertices} from "three/addons/utils/BufferGeometryUtils.js";
import {WorldEnvironment,alwaysRender,type IRandom,createRandom,markStatic,unmarkStatic,refreshStaticTransforms} from "@threenative/core";
import {RoundedBoxGeometry} from "three/addons/geometries/RoundedBoxGeometry.js";
import {DecalGeometry} from "three/addons/geometries/DecalGeometry.js";
import {AnimationPlayer,SkeletalMesh3D,attachToBone,skeletonBones,GroundSnap,normaliseToMetres,Scene,type ICtx,type IAssetLoader,airDensity,lodPixelScale} from "@threenative/core";
import * as T from "three";
import {AdmissionBudget,Heightfield} from "@threenative/core/world";
import {CastPool,SpellWorld,createFireball} from "@threenative/core/spells";
import {PassNode,type WebGPURenderer} from "three/webgpu";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
function makeBox(lib:typeof T,size:number){return new lib.Mesh(new lib.BoxGeometry(size,size,size),new lib.MeshBasicMaterial());}
interface IPlanting { trees:Float64Array; }
async function plant(memo:IAssetLoader["memo"]|undefined, offset:number):Promise<number> {
 if(!memo)throw new Error("missing asset builder");
 const planting:IPlanting=await memo("planting",()=>({trees:new Float64Array([offset,3])}));
 return planting.trees[0] ?? -1;
}
export class Progress implements IProgress {
 ready=false;
 advance():void{this.ready=true;}
}
export type GameState={status:string};
export const actions:Record<string,{keys:string[]}>={go:{keys:["KeyG"]}};
export class Start extends Scene<GameState,undefined>{
 static override readonly initialState:GameState={status:"boot"};
 private started=false;
 private pressed=false;
 override exit(ctx:ICtx<GameState,undefined>):void{
  if(!this.started)throw new Error("scene exited before startup callbacks");
  super.exit(ctx);
 }
 override async load(ctx:ICtx<GameState,undefined>):Promise<void>{
  const backend=createBackend();
  const saved=await backend.db.get("save");
  const legacy=globalThis.localStorage.getItem("save");
  console.log("stored "+JSON.stringify(saved??null)+" "+(legacy??"none"));
  globalThis.localStorage.setItem("save","old café");
  await backend.db.set("save",{level:3});
  const asset=await ctx.assets.model<GLTF>("mannequin.glb");
  let bones=0;
  asset.scene.traverse((node)=>{
    if(node instanceof T.SkinnedMesh) {
      for(const material of Array.isArray(node.material)?node.material:[node.material])
        if(material.type==="MeshStandardMaterial"&&!(material instanceof T.MeshStandardMaterial))throw new Error("lost native GLB material type");
      bones=node.skeleton.bones.length;
      if(node.skeleton.bones[0].parent===null)throw new Error("detached bone");
    }
  });
  console.log("mannequin "+bones+" "+asset.animations.length+" "+asset.animations[0].name);
  const scaled=new T.MeshStandardMaterial({normalScale:new T.Vector2(0.25,-0.5)});
  scaled.normalScale.x=0.75;
  if(scaled.normalScale.x!==0.75||scaled.normalScale.y!==-0.5)throw new Error("normal scale");
  scaled.dispose();
  const actor=new SkeletalMesh3D({source:asset.scene,clips:asset.animations,requiredClips:["Idle_Loop","Jog_Fwd_Loop"]});
  const original=asset.scene.getObjectByName("Head");
  const head=actor.root.getObjectByName("Head");
  if(!head||!original||original===head)throw new Error("missing independent rig");
  const sourceX=original.quaternion.x;
  actor.play("Jog_Fwd_Loop");
  const startX=head.quaternion.x;
  actor.update(0.1);
  if(actor.advancedFrames!==1||original.quaternion.x!==sourceX||head.quaternion.x===startX)throw new Error("clone pose");
  actor.play("Idle_Loop",{fade:0.1});
  actor.update(0.2);
  console.log("played "+actor.current+" "+actor.advancedFrames);
  actor.dispose();
  const rig=new T.Group();
  const foot=new T.Group();
  foot.name="foot";
  rig.add(foot);
  const strideRoot=new T.Group();
  strideRoot.add(rig);
  const walk=new T.AnimationClip("walk",1,[new T.VectorKeyframeTrack("foot.position",[0,1],[0,0,0,1,0,0])]);
  const idle=new T.AnimationClip("idle",1,[new T.VectorKeyframeTrack("foot.position",[0,1],[0,0,0,0,0,0])]);
  const gait=new T.AnimationClip("gait",1,[new T.VectorKeyframeTrack("foot.position",[0,0.5,1],[0,-1,0,1,0,0,0,-1,0])]);
  const weighted=new AnimationPlayer({root:rig,strideRoot,clips:[walk,idle,gait]});
  weighted.playWeighted([{clip:"walk",weight:4},{clip:"idle",weight:1}]);
  weighted.update(0.1);
  strideRoot.position.x=0.2;
  weighted.update(0.1);
  const stride=weighted.stride;
  if(!stride.synced||stride.clipGroundSpeed!==1||stride.rate!==2||weighted.current!=="walk")throw new Error("weighted stride");
  // Core advances at the previous stride rate. The first stationary sample sets the 0.15 floor.
  if(Math.abs(foot.position.x-(0.1+0.1*0.15)*0.8)>0.00001)throw new Error("weighted pose "+foot.position.x);
  weighted.play("gait");
  strideRoot.position.x=0.4;
  weighted.update(0.1);
  if(!weighted.stride.inPlace||Math.abs(weighted.stride.clipGroundSpeed-2)>0.00001)throw new Error("planted foot");
  weighted.dispose();
  const sky=await ctx.assets.memo("sky",()=>({pixels:new Uint8Array([42]),light:new Float32Array([0.5])}));
  if(sky.pixels[0]!==42||sky.light[0]!==0.5)throw new Error("sky pixels");
  const batch=await ctx.assets.memo("async",async()=>({data:new Uint16Array([65535])}));
  if(batch.data[0]!==65535)throw new Error("async build");
  if(await plant(ctx.assets.memo,7)!==7||await plant(ctx.assets.memo,9)!==9)throw new Error("stale native memo");
  let rejected=false;
  try{await ctx.assets.memo("",()=>({pixels:new Uint8Array([1])}));}catch{rejected=true;}
  if(!rejected)throw new Error("empty memo key");
 }
 override enter(ctx:ICtx<GameState,undefined>):void{
  let now=0;
  const budget=new AdmissionBudget(2,()=>now);
  if(!budget.admit(()=>{now+=3;}) || budget.admit(()=>{now++;}) || budget.spentMs!==3)throw new Error("admission");
  const field=Heightfield.fromSampler({columns:3,rows:2,width:2,depth:1,origin:{x:1,z:0.5},sampleHeight:(x,z)=>x+2*z});
  const terrain=field.toGeometry();
  if(field.heightAt(0.5,0.5)!==1.5 || field.normalAt(1,0.5).y<0.4 || terrain.getIndex()?.count!==12 || terrain.getAttribute("position").getY(5)!==4)throw new Error("terrain");
  terrain.dispose();
  ctx.entities.add("probe",{x:42});
  let reads=0;
  ctx.entities.add("sample",{tags:["sample"],debug:()=>({reads:++reads})});
  const entities=ctx.entities.snapshot();
  if(!Object.keys(entities).includes("probe") || entities.probe?.x!==42)throw new Error("snapshot");
  if(entities.sample?.reads!==1||entities.sample.tags?.[0]!=="sample")throw new Error("debug snapshot");
  ctx.entities.remove("sample");
  ctx.entities.remove("probe");
  if(Object.keys(ctx.entities.snapshot()).includes("probe"))throw new Error("removed probe");
  const input:InputMap=ctx.input;
  if(input!==ctx.input||ctx.random()!==${createRandom(42)()})throw new Error("typed game inputs");
  if(ctx.startup.compileSettled)throw new Error("premature compile");
  void ctx.startup.whenReady().then(()=>{this.started=true;});
  const wall=new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicMaterial());
  wall.updateMatrixWorld(true);
  const decal=new DecalGeometry(wall,new T.Vector3(0.25,0,0),new T.Euler(),new T.Vector3(1,1,1));
  const positions=decal.getAttribute("position");
  const uv=decal.getAttribute("uv");
  if(positions.count<3||positions.count%3!==0||uv.count!==positions.count||decal.getAttribute("normal").count!==positions.count)
    throw new Error("decal vertex count");
  for(let i=0;i<positions.count;i++){
    if(Math.abs(positions.getX(i)-0.25)>0.500001||Math.abs(positions.getY(i))>0.500001||Math.abs(uv.getX(i)-0.5)>0.500001)
      throw new Error("decal projector bounds");
  }
  decal.dispose();
  const rounded=new RoundedBoxGeometry(1,1,1,2,0.1);
  if(!rounded.hasAttribute("position"))throw new Error("rounded box");
  const draw:IRandom=createRandom(42);
  if(draw.range(1,3)!==${createRandom(42).range(1, 3)}||draw.pick([7])!==7)throw new Error("random helpers");
  const combined=mergeGeometries([rounded,rounded],true);
  if(combined.getAttribute("position").count!==2*rounded.getAttribute("position").count)throw new Error("merge count");
  combined.dispose();
  const cube=new T.BoxGeometry(1,1,1);
  cube.deleteAttribute("normal");cube.deleteAttribute("uv");
  const vertex=new T.Vector3().fromBufferAttribute(cube.getAttribute("position"),0);
  if(Math.abs(vertex.x)!==0.5||Math.abs(vertex.y)!==0.5||Math.abs(vertex.z)!==0.5)throw new Error("buffer coordinates");
  const welded=mergeVertices(cube);
  if(welded.getAttribute("position").count!==8||welded.index?.count!==36)throw new Error("vertex weld");
  welded.dispose();cube.dispose();
  const frozen=new T.Group();
  markStatic(frozen);frozen.position.x=3;refreshStaticTransforms();
  if(frozen.matrixAutoUpdate||frozen.matrixWorld.elements[12]!==3)throw new Error("static changed");
  unmarkStatic(frozen);if(!frozen.matrixAutoUpdate)throw new Error("static thaw");
  rounded.dispose();
  if(!(ctx.camera instanceof T.PerspectiveCamera))throw new Error("perspective");
  ctx.camera.aspect=4;
  ctx.viewport.resize();
  if(ctx.camera.aspect!==ctx.viewport.size.width/ctx.viewport.size.height)throw new Error("resize");
  if(ctx.camera.fov!==57||ctx.camera.near!==0.6||ctx.camera.far!==95000)throw new Error("camera");
  if(ctx.input.raw.pointer.captured||ctx.renderer.temporalUpscale()||ctx.renderer.surface().resolutionScale!==1)throw new Error("surface");
  if(ctx.renderer.surface().drawingBufferWidth!==128||ctx.renderer.surface().drawingBufferHeight!==128)throw new Error("surface size");
  alwaysRender(ctx.scene);
  if(!ctx.scene.userData.alwaysRender)throw new Error("missing draw marker");
  alwaysRender(ctx.scene,false);
  if(ctx.scene.userData.alwaysRender)throw new Error("sticky draw marker");
  const ortho=new T.OrthographicCamera(-1,1,2,-2,0.1,10);
  const pass=new PassNode(PassNode.COLOR,new T.Scene(),ortho,{depthBuffer:false});
  pass.setResolutionScale(0.25);
  const world=new WorldEnvironment({renderChainTier:"low",autoExposureEnabled:false,bloomEnabled:false,vignetteAmount:0,
    authoredStageNames:["finish"],authoredStages:()=>[{name:"finish",after:"gradualBackground",build:()=>pass.getTextureNode()}]});
  const post=world.apply(ctx.renderer,ctx.scene,ctx.camera);
  if(!post.stages.includes("finish"))throw new Error("missing final graph");
  ctx.renderer.draw(ctx.scene,ctx.camera,()=>1);
  if(pass.renderTarget.width!==32||pass.renderTarget.height!==32)throw new Error("offscreen resolution");
  post.dispose();
  pass.dispose();
  if(!ortho.isOrthographicCamera||ortho.isPerspectiveCamera||!ctx.camera.isPerspectiveCamera||ctx.camera.isOrthographicCamera)throw new Error("camera type");
  const original=ctx.camera;
  ctx.camera=ortho;
  ctx.viewport.resize();
  if(ortho.left!==-2*ctx.viewport.size.aspect||ortho.right!==2*ctx.viewport.size.aspect||ortho.top!==2||ortho.bottom!==-2)throw new Error("orthogonal resize");
  ortho.position.set(3,4,5);
  ortho.updateMatrixWorld();
  const projected=new T.Vector3(3.25,4.5,4).project(ortho);
  if(Math.abs(projected.x-0.25/ortho.right)>0.00001||Math.abs(projected.y-0.25)>0.00001)throw new Error("project camera");
  projected.unproject(ortho);
  if(!(projected.distanceTo(new T.Vector3(3.25,4.5,4))<0.00001))throw new Error("unproject camera");
  ctx.camera=original;
  const light=new T.PointLight();
  if(!light.isPointLight||ortho.isPointLight)throw new Error("light type");
  const walk=new T.Scene();
  const hidden=new T.Group();
  hidden.visible=false;
  hidden.add(new T.PointLight());
  walk.add(hidden,light);
  const seen:T.Object3D[]=[];
  walk.traverseVisible(node=>seen.push(node));
  if(seen.length!==2||seen[0]!==walk||seen[1]!==light)throw new Error("visible traversal");
  ortho.zoom=2;
  if(lodPixelScale(ortho,128,1)!==64||Math.abs(lodPixelScale(ctx.camera,128,2)-32/Math.tan(57*Math.PI/360))>0.001)throw new Error("lod");
  ctx.camera.position.z=4;
  const raw:T.WebGLRenderer=ctx.renderer.raw;
  raw.setPixelRatio(1);
  if((ctx.renderer.raw as WebGPURenderer).getMaxAnisotropy()!==16)throw new Error("adapter");
  ctx.add(makeBox(T,1));
  const canvas=document.createElement("canvas");
  canvas.width=8; canvas.height=8;
  const c=canvas.getContext("2d");
  if(!c)throw new Error("canvas");
  const linear=c.createLinearGradient(0,0,8,0);
  linear.addColorStop(0,"#ff0000");linear.addColorStop(1,"#0000ff");
  c.fillStyle=linear;c.fillRect(0,0,8,8);
  const row=c.getImageData(0,0,8,1).data;
  if(row[0]<220||row[30]<220)throw new Error("linear gradient");
  const radial=c.createRadialGradient(4,4,0,4,4,4);
  radial.addColorStop(0,"#ffffff");radial.addColorStop(1,"#000000");
  c.fillStyle=radial;c.fillRect(0,0,8,8);
  if(c.getImageData(4,4,1,1).data[0]<190||c.getImageData(0,0,1,1).data[0]>5)throw new Error("radial gradient");
  const image=c.createImageData(1,1);image.data[1]=300;image.data[3]=255;
  c.putImageData(image,1,1);
  const read=c.getImageData(1,1,1,1).data;
  if(read[0]!==0||read[1]!==255||read[3]!==255)throw new Error("pixel upload");
  // Midway's rear-station placards wear their paint with destination-out; an unknown name is ignored.
  c.fillStyle="#ff0000";c.fillRect(0,0,2,2);
  c.globalCompositeOperation="destination-out";c.globalCompositeOperation="bogus";
  c.fillStyle="#000000";c.fillRect(0,0,1,1);
  const erased=c.getImageData(0,0,1,1).data[3],kept=c.getImageData(1,1,1,1).data[3];
  if(c.globalCompositeOperation!=="destination-out"||erased!==0||kept!==255)throw new Error("composite "+erased+" "+kept);
  c.globalCompositeOperation="source-over";
  // Midway's rear-station placards pass maxWidth. The V8 host draws the first three arguments.
  c.font="8px sans-serif";c.fillStyle="#ffffff";
  c.fillText("W",0,7,2);c.strokeText("W",0,7,2);c.fillText("W",0,7,undefined);
  const box=makeBox(T,1);
  const group=new T.Group();group.add(box);group.updateMatrixWorld(true);
  group.userData.mesh=box;group.userData.parts=[box];
  const parts=group.userData.parts;
  if(!Array.isArray(parts)||parts[0]!==box||group.userData.mesh!==box)throw new Error("userData identity");
  if(airDensity(0)!==1.225||airDensity(1000)>=airDensity(0))throw new Error("density");
  const ray=new T.Raycaster(new T.Vector3(0,0,4),new T.Vector3(0,0,-1));
  const hits=ray.intersectObject(group,true);
  if(ray.intersectObject(group,false).length!==0||hits.length===0||hits[0].distance!==3.5||hits[0].point.z!==0.5)throw new Error("ray hit");
  const distant=makeBox(T,1);
  distant.position.z=-4;distant.updateMatrixWorld(true);
  ray.set(new T.Vector3(0.1,0.2,4),new T.Vector3(0,0,-1));
  const roadHits=ray.intersectObjects([distant,box],false);
  if(roadHits.length!==2||roadHits[0].distance!==3.5||roadHits[0].point.z!==0.5||roadHits[0].face?.normal.z!==1||roadHits[1].distance!==7.5)throw new Error("sorted mesh normals");
  if(ray.intersectObjects([group],false).length||ray.intersectObjects([group],true).length!==1||ray.intersectObjects([],false).length)throw new Error("recursive mesh rays");
  const targets:T.Mesh[]=[];
  for(let i=0;i<12;i++)targets.push(box);
  if(ray.intersectObjects(targets,false).length!==12)throw new Error("mesh ray capacity");
  if(roadHits[0].object!==box||roadHits[1].object!==distant)throw new Error("ray target");
  const surface=ctx.viewport.size;
  ctx.camera.updateMatrixWorld();
  box.position.set(24/surface.width-1,1-16/surface.height,0).unproject(ctx.camera);
  ctx.pointer.on(group,"pointerPressed",(event)=>{
    if(event.object!==box||event.pointerId!==1||event.buttons!==1)throw new Error("pointer target");
    this.pressed=true;
  });
  const clip=new T.AnimationClip("test",1,[new T.NumberKeyframeTrack(".x",[0,1],[0,1]),new T.VectorKeyframeTrack(".position",[0],[0,1,2]),new T.QuaternionKeyframeTrack(".quaternion",[0],[0,0,0,1])]);
  const tracks=clip.tracks;
  if(tracks.length!==3||!(tracks[0] instanceof T.NumberKeyframeTrack)||!(tracks[1] instanceof T.VectorKeyframeTrack)||!(tracks[2] instanceof T.QuaternionKeyframeTrack))throw new Error("track types");
  tracks[0].name=".y";
  if(tracks[0]!==clip.tracks[0]||clip.tracks[0].name!==".y")throw new Error("track alias");
  const bone=new T.Bone();
  const model=new T.Mesh(new T.BoxGeometry(1,2,1),new T.MeshBasicMaterial());
  const factor=normaliseToMetres(model,{axis:"height",metres:4});
  model.position.y=4;
  const snap=new GroundSnap(model,{enabled:false});
  snap.apply(model,0,0.25);
  console.log("measured "+factor+" "+snap.clearance+" "+model.position.y);
  snap.enabled=true;
  snap.maxRate=2;
  snap.apply(model,0,0.25);
  console.log("rate "+snap.clearance+" "+model.position.y);
  snap.apply(model,5,0.25);
  console.log("ground "+snap.clearance+" "+model.position.y+" "+snap.audit());
  bone.name="joint";
  model.add(bone);
  const marker=new T.Group();
  attachToBone(model,"joint",marker);
  const rig=new T.Skeleton([bone]);
  console.log("rig "+skeletonBones(model).join(",")+" "+marker.scale.x+" "+(rig.bones[0]===bone));
  const skin=new T.SkinnedMesh(box.geometry,new T.MeshBasicMaterial());
  const instances=new T.InstancedMesh(box.geometry,new T.MeshBasicMaterial(),1);
  const volume=new T.Data3DTexture(new Uint8Array([1,2,3,4,5,6,7,8]),1,1,2);
  if(volume.unpackAlignment!==1)throw new Error("default volume alignment");
  const versionBeforeUpload=volume.version;
  volume.unpackAlignment=1;
  volume.needsUpdate=true;
  console.log("volume "+(volume.version-versionBeforeUpload)+" "+volume.uploadedPixels().join(","));
  let rejected=false;
  try{volume.unpackAlignment=8;volume.needsUpdate=true;}catch{rejected=true;}
  if(!rejected)throw new Error("padded volume accepted");
  volume.dispose();
  const tex=new T.Texture();
  if(!bone.isBone||!skin.isSkinnedMesh||!instances.isInstancedMesh||!tex.isTexture||box.isBone||box.isSkinnedMesh||box.isInstancedMesh)throw new Error("wrong type tag");
  tex.dispose();
  const spells=new SpellWorld({scene:ctx.scene,add:(object)=>void ctx.add(object),groundAt:()=>0,castSlots:2,camera:ctx.camera});
  const pool=new CastPool(spells);
  spells.focus.set(0,1,0);
  const cast=pool.cast(createFireball(spells),new T.Vector3(2,1,0));
  console.log("spell "+cast.phase+" "+pool.count);
  for(let i=0;i<60;i++){pool.update(1/60);spells.update(1/60);}
  console.log("spell "+cast.phase+" "+cast.pos.x+" "+spells.lights.active+" "+((spells.reaction?.sample("heat",2,0)??0)>0));
  if(ctx.state.getState().status!=="boot")throw new Error("initial state");
  const progress=new Progress();
  publish(ctx.state,progress);
  if(!progress.ready)throw new Error("lost progress receiver");
  ctx.state.set((previous)=>({status:previous.status==="started"?"ready":"wrong"}));
 }
 override update(ctx:ICtx<GameState,undefined>,dt:number):void{
  if(!ctx.input.justPressed("go")||!ctx.input.justPressed("confirm"))throw new Error("keys");
  if(!ctx.input.justPressed("click")||ctx.input.pressed("pad")||!ctx.input.justPressed("padOne"))throw new Error("button routing");
  if(!ctx.input.raw.pointer.down||ctx.input.raw.pointer.buttons!==1||ctx.input.raw.pointerEdges.get(1)?.[0]?.type!=="down"||ctx.input.raw.pointers.get(1)?.pointerType!=="mouse")throw new Error("mouse down");
  const edge=ctx.input.raw.pointerEdges.get(1)?.[0];
  if(ctx.input.raw.pointer.captured||ctx.fps!==0||ctx.input.vector("look").x!==7||ctx.input.vector("look").y!==-4||ctx.input.axis("zoom")!==1)throw new Error("uncaptured first sample");
  if(!this.pressed)throw new Error("missing child press");
  if(edge?.id!==1||edge.buttons!==1||ctx.alpha!==1||ctx.frameTime!==ctx.time*1000)throw new Error("pointer frame");
  ctx.input.captureMouse();
  if(!ctx.input.raw.pointer.captured)throw new Error("mouse capture");
  ctx.input.releaseMouse();
  if(ctx.input.raw.pointer.captured||!ctx.input.raw.pointer.down)throw new Error("mouse release");
  console.log("no physics "+ctx.state.getState().status+" "+Math.round(dt*60));
 }
}
`,
      );
      const runner = fileURLToPath(new URL("../spikes/scriptc/run.mjs", import.meta.url));
      const env = {
        ...process.env,
        TN_PLAYER_CLOCK: "frame-step",
        XDG_DATA_HOME: join(out, "data"),
        SPIKE_OUT: out,
        TN_PLAYER_ASSETS: resolve("examples/abyss-framework/assets"),
        TN_DEBUG_STRESS: "1",
        TN_DEBUG_FREE_CAM: "yes",
        TN_DEBUG_PLAIN_SHADOW: "false",
        TN_DEBUG_NO_LODS: "0",
        TN_PLAYER_KEYS:
          "KeyG,Enter,Mouse0,Gamepad1,MouseX=12,MouseY=8,MouseDX=7,MouseDY=-4,Scroll=1.2",
      };
      const log = execFileSync(process.execPath, [runner, "--player", game, "--canvas"], {
        encoding: "utf8",
        env,
      });
      expect(log).toContain("stored null none");
      const restored = execFileSync(join(out, "player/bin/game"), [], { encoding: "utf8", env });
      expect(restored).toContain('stored {"level":3} old café');
      const recording = parseReplayRecording(
        JSON.parse(log.match(/^TN_REPLAY (.+)$/m)?.[1] ?? "null"),
      );
      expect(recording).toMatchObject({
        seed: 42,
        randomState: 42,
        ticks: 1,
        input: [{ keys: ["Enter", "KeyG"], pointer: [12, 8, 1, 128, 128], tick: 0 }],
        runtime: { agent: "scriptw-linux", rapier: null, step: 1 / 60 },
      });
      expect(log).toContain("spell charge 1");
      expect(log).toContain("spell impact 2 true true");
      expect(log).toContain("volume 1 1,2,3,4,5,6,7,8");
      expect(log).toContain("mannequin 65 7 Idle_Loop");
      expect(log).toContain("played Idle_Loop 1");
      expect(log).toContain("measured 2 2 4");
      expect(log).toContain("rate 1.5 3.5");
      expect(log).toContain("ground 0 7 0");
      expect(log).toContain("rig joint 0.5 true");
      expect(log).toContain("no physics ready 1");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  180000,
);

it.runIf(process.env.SCRIPTW_SRC && process.env.TN_ENGINE_LIBS)(
  "reads back pinned and wind-driven cloth alongside a water mirror and two ocean cascades",
  () => {
    const out = makeTempDirSync("scriptw-cloth-");
    try {
      mkdirSync(join(out, "src/scenes"), { recursive: true });
      const game = join(out, "src/game.ts");
      writeFileSync(
        game,
        `
import {defineGame} from "@threenative/core";
import {playtest} from "@threenative/core/playtest";
import {Start,type GameState} from "./scenes/Start.js";
const game=defineGame<GameState>({camera:{projection:"perspective",fov:60},input:{go:{keys:["KeyG"]}},plugins:[playtest()],scenes:{start:Start},start:"start",seed:0,step:1/60,autoBatch:false});
export default game;
`,
      );
      writeFileSync(
        join(out, "src/scenes/Start.ts"),
        `
import {type ICtx,type SceneFrame,Scene, WaterSurface3D, SoftBody3D,SpectralOcean} from "@threenative/core";
import {PlaneGeometry,Mesh,AmbientLight,MeshBasicMaterial,BoxGeometry} from "three";
import {MeshStandardNodeMaterial} from "three/webgpu";
export type GameState={status:string};
export class Start extends Scene<GameState,undefined>{
 static override readonly initialState={status:"boot"};
 override enter(ctx:ICtx<GameState,undefined>):SceneFrame | undefined {
  ctx.camera.position.set(0,3,4);ctx.camera.lookAt(0,0,0);ctx.add(new AmbientLight(0xffffff,2));
  const buoy=new Mesh(new BoxGeometry(1,1,1),new MeshBasicMaterial({color:0xff0000}));buoy.position.set(-1,2,0);buoy.layers.enable(2);ctx.add(buoy);
  let afterFramework=false;
  let finish=():void=>{};
  const work=new Promise<void>(resolve=>{finish=resolve;});
  ctx.startup.hold("sea",work);
  void ctx.startup.whenFrameworkReady().then(()=>{afterFramework=true;});
  ctx.beforeRender(()=>{ if(afterFramework)finish(); });
  const surface=new WaterSurface3D({level:0,maxThickness:50,reflection:{resolutionScale:0.5,layers:4}});
  surface.setLevel(1);
  const camera=surface.reflectionCameraFor(ctx.camera);
  if(!surface.target||surface.target.position.y!==1||!camera||camera.layers.mask!==4)throw new Error("mirror setup");
  const clothMaterial=new MeshStandardNodeMaterial();
  clothMaterial.colorNode=surface.reflectionAt();
  const ocean=ctx.add(new SpectralOcean({resolution:8,cascades:[{patchSize:32},{patchSize:8}],windSpeed:10,windDirection:0.25,gravity:9.81,amplitude:0.001,directionality:2,choppiness:1,smallWaveCutoff:0.1,seed:42,readbackResolution:4,readbackEveryFrames:1}));
  const fabric=ctx.add(new SoftBody3D(new Mesh(new PlaneGeometry(1,1),clothMaterial),{gravity:[0,0,0],wind:[0,0,12],pinned:[0,1],stiffness:36,damping:1.8,readbackEveryFrames:1}));
  let steps=0;
  return ()=>{
   ocean.advance(steps*0.5);
   if(++steps===5){
    if(!afterFramework||ctx.startup.phase!=="ready")throw new Error("startup did not wait");
    const wave=ocean.sampleHeight(0,0);
    if(!wave||ocean.steps!==4||!Number.isFinite(wave.height)||Math.abs(wave.height-0.09056)>0.001||Math.abs(wave.verticalVelocity+0.35114)>0.001)throw new Error("ocean sample");
    const sample=fabric.sample;
    if(!sample||sample.data.length!==12||sample.data[2]!==0||sample.data[8]<=0||fabric.springCount!==5)throw new Error("cloth sample");
    console.log("cloth position "+sample.data[8]+" frame "+fabric.steps);
   }
  };
 }
}
`,
      );
      const runner = fileURLToPath(new URL("../spikes/scriptc/run.mjs", import.meta.url));
      const log = execFileSync(
        process.execPath,
        [runner, "--player", game, "--canvas", "--frames", "5"],
        {
          encoding: "utf8",
          env: { ...process.env, TN_PLAYER_CLOCK: "frame-step", SPIKE_OUT: out },
        },
      );
      expect(log).toMatch(/cloth position [\d.]+ frame 4/);
      expect(log).toContain("frame 5 pixels");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  180000,
);

it.runIf(process.env.SCRIPTW_SRC && process.env.TN_ENGINE_LIBS)(
  "runs custom plugin hooks and scheduled pose changes on a measured skeleton clone",
  () => {
    const out = makeTempDirSync("scriptw-hooks-");
    try {
      const game = join(out, "src/game.ts");
      mkdirSync(join(out, "src/scenes"), { recursive: true });
      writeFileSync(
        game,
        `
import {defineGame,replay,type ICtx,type IGamePluginRuntime} from "@threenative/core";
import {playtest} from "@threenative/core/playtest";
import {Start,type GameState} from "./scenes/Start.js";
const setupPlugin={
 setup(ctx:ICtx<GameState>,runtime?:IGamePluginRuntime){
  ctx.state.set({count:42});
  return runtime?.observations.contribute({capabilities:["fixture"],sample:()=>({})});
 }
};
const queue:{entity:string;name:string}[]=[];
const observer={update(){queue.push({entity:"avatar",name:"move"});console.log("PLUGIN_STEP")},dispose(){console.log("PLUGIN_DISPOSE")}};
const game=defineGame<GameState>({input:{right:{keys:["ArrowRight"]}},stateFlushMs:60000,plugins:[observer,replay(),setupPlugin,playtest({events:()=>queue.splice(0)})],scenes:{start:Start},start:"start",seed:42,step:1/60,autoBatch:false});
export default game;
`,
      );
      writeFileSync(
        join(out, "src/scenes/Start.ts"),
        `
import {clone} from "three/examples/jsm/utils/SkeletonUtils.js";
import {type ICtx,Scene,measureThreePose,boneContact,SkeletalMesh3D} from "@threenative/core";
import {Group,Bone,BoxGeometry,Mesh,MeshBasicMaterial} from "three";
export type GameState={count:number,status:string};
export class Start extends Scene<GameState>{
 static override readonly initialState:GameState={count:0,status:"boot"};
 override enter(ctx:ICtx<GameState>):void{
  if(ctx.state.getState().count!==42)throw new Error("plugin setup");
  const model=new Group();
  const joint=new Bone();joint.name="joint";joint.position.x=2;
  const cube=new Mesh(new BoxGeometry(2,2,2),new MeshBasicMaterial({color:0xffffff}));
  model.add(joint);model.add(cube);
  const distance=boneContact(model,"joint",cube).distance;
  const copy=clone(model); if(copy.children.length!==2)throw new Error("skeleton clone");
  const actor=new SkeletalMesh3D({source:model,size:{axis:"height",metres:3}});
  const height=measureThreePose(actor.root).bounds?.size[1];
  if(distance!==1||height!==3)throw new Error("pose "+distance+" height "+height);
  console.log("POSE_OK");
  void ctx.tween(actor.root.position,{y:.25},.03);
  void ctx.tween(actor.root.rotation,{x:.5},.03);
  ctx.after(.03,()=>{if(actor.root.position.y!==.25||actor.root.rotation.x!==.5)throw new Error("tween timing");console.log("TIMERS_OK")});
  ctx.add(actor.root);ctx.camera.position.set(0,0,6);
  ctx.entities.add("avatar",{mesh:actor.root});
  ctx.state.set({status:"ready"});
 }
 override update(ctx:ICtx<GameState>):void{
  if(ctx.input.pressed("right"))ctx.state.set({count:ctx.state.getState().count+1});
  if(ctx.input.justReleased("right"))ctx.state.flush();
 }
}
`,
      );
      const runner = fileURLToPath(new URL("../spikes/scriptc/run.mjs", import.meta.url));
      const log = execFileSync(
        process.execPath,
        [runner, "--player", game, "--canvas", "--frames", "2"],
        {
          encoding: "utf8",
          env: { ...process.env, TN_PLAYER_CLOCK: "frame-step", SPIKE_OUT: out },
        },
      );
      expect(log).toContain("POSE_OK");
      expect(log).toContain("TIMERS_OK");
      expect(log.match(/PLUGIN_STEP/g)).toHaveLength(2);
      expect(log).toContain("PLUGIN_DISPOSE");
      expect(log).toContain("frame 2 pixels ");
      // Tick 2 changes state. Only the explicit flush on release at tick 3
      // should publish it. Reading a checkpoint must not force a flush.
      const binary = join(out, "player/bin/game");
      const env = {
        ...process.env,
        TN_PLAYER_CLOCK: "frame-step",
        TN_PLAYER_FRAMES: "3",
        TN_PLAYER_KEYS: ";ArrowRight;",
        TN_PLAYER_CHECKPOINTS: "1,2,3",
      };
      const replay = execFileSync(binary, [], { encoding: "utf8", env });
      expect(replay).toContain("frame 3 pixels ");
      expect(
        Array.from(replay.matchAll(/^TN_PLAYER_CHECKPOINT (.+)$/gm), (m) => JSON.parse(m[1] ?? "")),
      ).toEqual([
        { frame: 1, state: { count: 42, status: "ready" } },
        { frame: 2, state: { count: 42, status: "ready" } },
        { frame: 3, state: { count: 43, status: "ready" } },
      ]);
      const sampled = execFileSync(binary, [], {
        encoding: "utf8",
        env: { ...env, TN_PLAYER_SAMPLE_RESOURCES: "1" },
      });
      expect(
        Array.from(
          sampled.matchAll(/^TN_PLAYER_CHECKPOINT (.+)$/gm),
          (m) => JSON.parse(m[1] ?? "null").state.count,
        ),
      ).toEqual([42, 43, 43]);
      const warm = execFileSync(binary, [], {
        encoding: "utf8",
        env: {
          ...env,
          TN_PLAYER_WARMUP: "2",
          TN_PLAYER_FRAMES: "5",
          TN_PLAYER_CHECKPOINTS: "3,4,5",
        },
      });
      expect(warm.match(/PLUGIN_STEP/g)).toHaveLength(3);
      expect(warm).toContain("frame 5 pixels ");
      expect(
        Array.from(warm.matchAll(/^TN_PLAYER_CHECKPOINT (.+)$/gm), (m) => JSON.parse(m[1] ?? "")),
      ).toEqual([
        { frame: 3, state: { count: 42, status: "ready" } },
        { frame: 4, state: { count: 42, status: "ready" } },
        { frame: 5, state: { count: 43, status: "ready" } },
      ]);
      const recording = parseReplayRecording(
        JSON.parse(warm.match(/^TN_REPLAY (.+)$/m)?.[1] ?? "null"),
      );
      expect(recording.ticks).toBe(3);
      expect(recording.input.map(({ keys, tick }) => [tick, keys])).toContainEqual([
        1,
        ["ArrowRight"],
      ]);
      const scene = JSON.parse(warm.match(/^TN_PLAYER_SCENE_CHECKPOINT (.+)$/m)?.[1] ?? "null");
      expect(scene).toMatchObject({ frame: 3, scene: "start", camera: { position: [0, 0, 6] } });
      expect(scene.events).toEqual([{ entity: "avatar", name: "move" }]);
      expect(scene.nodes).toBeGreaterThan(1);
      expect(scene.poses.avatar.position[1]).toBeGreaterThan(0);
      expect(scene.poses.avatar.scale).toHaveLength(3);
      expect(scene.poses.avatar.visible).toBe(true);
      expect(scene.poses.avatar.bounds.width).toBeGreaterThan(0);
      const waited = execFileSync(binary, [], {
        encoding: "utf8",
        env: {
          ...env,
          TN_PLAYER_FRAMES: "5",
          TN_PLAYER_WARMUP: "2",
          TN_PLAYER_CHECKPOINTS: "5",
          TN_PLAYER_WAIT_STATE: "status:ready:5000",
        },
      });
      expect(
        JSON.parse(waited.match(/^TN_PLAYER_SCENE_CHECKPOINT (.+)$/m)?.[1] ?? "null").events,
      ).toEqual(Array(4).fill({ entity: "avatar", name: "move" }));
      expect(JSON.parse(waited.match(/^TN_PLAYER_WAIT_READY (.+)$/m)?.[1] ?? "null")).toMatchObject(
        { waited: 1, state: { status: "ready" } },
      );
      expect(waited.match(/PLUGIN_STEP/g)).toHaveLength(4);
      expect(JSON.parse(waited.match(/^TN_PLAYER_CHECKPOINT (.+)$/m)?.[1] ?? "null")).toMatchObject(
        { frame: 5, state: { count: 43 } },
      );
      for (const invalid of [
        { TN_PLAYER_WARMUP: "3" },
        { TN_PLAYER_FRAMES: "0" },
        { TN_PLAYER_CHECKPOINTS: "3,2" },
        { TN_PLAYER_CHECKPOINTS: "4" },
      ]) {
        expect(() =>
          execFileSync(binary, [], { env: { ...env, ...invalid }, stdio: "pipe" }),
        ).toThrow(/TN_PLAYER_(FRAMES|CHECKPOINTS|WARMUP)/);
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  240000,
);
