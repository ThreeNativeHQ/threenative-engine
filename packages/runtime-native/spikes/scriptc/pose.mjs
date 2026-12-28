import {rigSource} from "./rig.mjs";
// Keep the core pose envelope and correction math. Own the envelope on the snap
// instead of using a process-wide WeakMap of wrappers in the native player.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export function stagePose(out, source) {
  const pose = source("pose-measure");
  const names = [
    "ThreePoseVector","ThreePoseQuaternion","IThreePoseBounds","IThreePoseMeasurement","IMeasureThreePoseOptions","vector","measureThreePose",
    "IBoneSphere",
    "IStaticSphere",
    "IPosedBoundsResult",
    "IPosedBoundsEnvelope",
    "IRawBounds",
    "collectMeshes",
    "staticSphereRadius",
    "rawBounds",
    "createEnvelope",
    "emptyResult",
    "addSkinnedMesh",
    "dominantSkinIndex",
  ];
  const helpers = names
    .map((name) => pose.find((s) => s.name?.text === name).getText())
    .join("\n")
    .replace("type ThreePoseVector = readonly", "type ThreePoseVector =")
    .replace('IPosedBoundsEnvelope["selection"]', '"default" | "explicit"')
    .replaceAll('ReturnType<Mesh["geometry"]["getAttribute"]>', "BufferAttribute")
    .replace(
      "const skinned = asSkinnedMesh(mesh);",
      'if (!(mesh instanceof SkinnedMesh) || !mesh.geometry.hasAttribute("skinIndex") || !mesh.geometry.hasAttribute("skinWeight")) return undefined;',
    )
    .replaceAll(/\bskinned\b/gu, "mesh");
  const boneMethods = ["IBoneContactReport","boneContact","bonesIn", "requireBone", "preserveScale", "skeletonBones", "attachToBone"];
  const skeleton = source("skeleton")
    .filter((s) => boneMethods.includes(s.name?.text))
    .map((s) => s.getText())
    .join("\n")
    .replace("if (isBone(object))", "if (object instanceof Bone)");
  const scale = source("scale")
    .slice(1)
    .map((s) => s.getText())
    .join("\n")
    .replace("(child as { isSkinnedMesh?: boolean })", "child")
    .replace("(child as { isBone?: boolean })", "child")
    // PRD-1003: native meshes have no overridable getVertexPosition, and `in` narrows a bound Mesh to never.
    .replace(
      /if \(fallback \|\| !\("geometry" in child\)\) return;\s*if \(\s*!\(child instanceof Mesh\) \|\|\s*child\.getVertexPosition !== Mesh\.prototype\.getVertexPosition \|\|\s*"isInstancedMesh" in child \|\|\s*"isBatchedMesh" in child \|\|/u,
      'if (fallback) return;\n    // Scriptw: Object3D carries isInstancedMesh (so `in` is always true), and a negative instanceof\n    // on Mesh narrows it to MeshBase, so the instanced cases are tested before the Mesh narrowing.\n    if (child.isInstancedMesh || child instanceof BatchedMesh) { fallback = true; return; }\n    if (!(child instanceof Mesh)) { if ("geometry" in child) fallback = true; return; }\n    if (',
    );
  if (scale.includes("Mesh.prototype.getVertexPosition")) throw new Error("TN_SCRIPTW_POSE_STAGE: scale.ts rigid-bounds guard changed");
  const snap = source("grounding")
    .filter((s) => !s.getText().startsWith("import "))
    .map((s) => s.getText())
    .join("\n")
    // ScriptW has per-model grounding. Use the core fallback after validating the whole batch.
    .replace(/const clearances = groundSnapApplyAllNative\([\s\S]*?\n {4}\}\);/u,
      "for (const { snap, group, surfaceY, dt } of requests) snap.apply(group, surfaceY, dt);")
    .replace(
      /const nativeClearance =[\s\S]*?const lowest = posedBounds\(this.model, this.meshes\).min\[1\];/u,
      "const nativeClearance = this.applyNative(group, surfaceY, dt);\n    if (nativeClearance !== undefined) {\n      this.clearance = nativeClearance;\n      return;\n    }\n    const lowest = this.minimum();",
    )
    .replace("posedBounds(this.model, this.meshes).min[1]", "this.minimum()")
    .replace(
      /audit\(\): number \| null \{[\s\S]*?\n {2}\}/u,
      `
 private envelope: IPosedBoundsEnvelope | undefined;
 private nativeBiasY: number | undefined;
 private applyNative(group: Object3D, surfaceY: number, dt: number): number | null | undefined {
   if (this.meshes !== undefined && this.meshes.length === 0) return undefined;
   flushAnimationTicks();
   if (this.nativeBiasY === undefined) {
     const built = this.model.__tnSphereBoundsBuild(this.meshes ?? null);
     if (Number.isFinite(built)) {
       this.nativeBiasY = built;
     } else {
       const envelope = this.envelope ?? createEnvelope(this.model, this.meshes ?? collectMeshes(this.model), this.meshes === undefined ? "default" : "explicit");
       this.envelope = envelope;
       const objects: Object3D[] = [];
       const radii: number[] = [];
       for (const s of envelope.bones) { objects.push(s.bone); radii.push(s.radius); }
       for (const s of envelope.statics) { objects.push(s.object); radii.push(s.radius); }
       if (objects.length === 0) return undefined;
       this.model.__tnSphereBoundsAttach(objects, radii);
       this.nativeBiasY = envelope.biasY;
     }
   }
   const clearance = this.model.__tnGroundSnapApply(
     group,
     surfaceY,
     dt,
     this.maxRate === undefined ? -1 : this.maxRate,
     this.enabled,
     this.nativeBiasY,
   );
   return Number.isFinite(clearance) ? clearance : null;
 }
 private minimum():number {
   flushAnimationTicks();
   this.model.updateWorldMatrix(true,true);
   const envelope = this.envelope ?? createEnvelope(this.model,this.meshes ?? collectMeshes(this.model),this.meshes===undefined?"default":"explicit");
   this.envelope=envelope;
   rawBounds(envelope,envelope.raw);
   return envelope.raw.minY+envelope.biasY;
 }
 audit():number|null {
   const estimate=this.minimum();
   if(!Number.isFinite(estimate))return null;
   return estimate-preciseMinimumY(this.meshes ?? [this.model]);
 }`,
    );
  writeFileSync(
    join(out, "pose.ts"),
    `
 import {Quaternion,BatchedMesh,Bone,Box3,BufferAttribute,Matrix4,Mesh,Object3D,SkinnedMesh,Vector3} from "three";
 function copyMatrixWorld(_object:Object3D,_target:Matrix4):boolean{return false}
 function asMesh(object:Object3D):Mesh|undefined {return object instanceof Mesh?object:undefined}
 function syncSkinBindings(root:Object3D):void{
 root.traverse((mesh)=>{if(mesh instanceof SkinnedMesh && mesh.bindMode==="attached")mesh.updateMatrixWorld(true)});
 }
 function preciseMinimumY(meshes:readonly Object3D[],skinnedMinimum=Number.POSITIVE_INFINITY):number {
   const box=new Box3();
   for(const mesh of meshes) {syncSkinBindings(mesh);box.expandByObject(mesh,true)}
   const y=Math.min(box.min.y,skinnedMinimum);
   if(!Number.isFinite(y))throw new Error("posedBounds could not measure any mesh geometry.");
   return y;
 }
 ${skeleton}
 ${helpers}
 ${scale}
 ${snap}
 ${rigSource(source)}
 `,
  );
}
