// Static desktop scene specialization: production post settings retain their
// authored refusals. A request to enable any unbound stage fails explicitly.
export function stagePost(file, sourceText, adaptiveTier) {
  let code=sourceText;
  if(file.fileName.endsWith("/render/postprocessing.ts") && code.includes("authoredStages: () => detail,")){
    return code.replace(/const detail = temporalDetailRequested\(renderer, settings\) \? temporalDetailStages\(\) : \[\];[\s\S]*?const applied = world.apply/, `if(settings.temporalAA || settings.authoredStageNames?.includes("traa"))
      throw new Error("TN_NATIVE_POST_UNSUPPORTED temporalDetail");
    const world = new WorldEnvironment(settings);
    const applied = world.apply`);
  }
  if(file.fileName.endsWith("/render/grade.ts") && code.includes("function refusal(")){
    const members=file.statements.filter(s=>["IGradeSettings","refusal"].includes(s.name?.text) || s.declarationList?.declarations[0].name.text==="GRADE_REASONS");
    return 'import type {QualityTier} from "./quality.js";\n'+members.map(s=>s.getText().replace("function refusal(", "export function refusal(")).join("\n");
  }
  if(file.fileName.endsWith("/render/volumetricFog.ts") && code.includes("const STARTER_MIST:")){
    const preset=file.statements.find(s=>s.declarationList?.declarations[0].name.text==="STARTER_MIST");
    const block=code.match(/if \(!supplied.enabled .*? return undefined;/)?.[0];
    if(!block||!preset)throw new Error("TN_SCRIPTW_FOG_PROFILE");
    return file.statements.find(s=>s.moduleSpecifier?.text==="three").getText()+"\nexport const STARTER_MIST="+preset.declarationList.declarations[0].initializer.getText()+`;
export function createVolumetricFog(scene:Scene,camera:PerspectiveCamera,supplied:{enabled:boolean;renderer:string}): undefined{
  ${block}
  throw new Error("TN_NATIVE_POST_UNSUPPORTED volumetricFog");
}`;
  }
  if(file.fileName.endsWith("/render/postprocessing.ts") && code.includes("temporalAAStages") && code.includes("LUTCubeLoader")){
    return code
      .replace(/import \{ LUTCubeLoader .*?;\n/,"")
      .replace(/import \{ type IGradeTable.*?;\n/,'import {refusal} from "./grade.js";\n')
      .replace(/import \{ type TemporalAAProvider[\s\S]*?from ".\/volumetricFog.js";/,"")
      .replace(/let cachedTable:.*?;/,"")
      .replace("readonly tier: QualityTier;","tier(): QualityTier;")
      .replace("get tier(): QualityTier","tier(): QualityTier")
      .replaceAll("policy.tier","policy.tier()")
      .replace("fog?: () => FogMedium | undefined;","fog?: () => undefined;")
      .replace(/reflectionTrace\?: NonNullable.*?;/,"")
      .replace(/let medium:[\s\S]*?(?=const initialSource|let observation:)/,"")
      .replace(/medium\?\.dispose\(\);\s*medium = environment\.fog\?\.\(\);\s*const composed = medium;/,"environment.fog?.();")
      .replace(/const detail = temporalDetailRequested[\s\S]*?disposeGraph = applied.dispose;/,`const grade=gradePreset(policy.tier());
    const dropped:{name:string;reason:string}[]=[];
    for(const name of ["grade","grain"] as const){
      const reason=refusal(name,grade,false);
      if(reason===true || reason==="lut:pending")throw new Error("TN_NATIVE_POST_UNSUPPORTED "+name);
      dropped.push({name,reason});
    }
    const world=new WorldEnvironment(settings);
    const applied=world.apply(renderer,scene,camera,{godraysLight:environment.godraysLight});
    applied.dropped.push(...dropped);
    disposeGraph = applied.dispose;`)
      .replace("engineTemporal = applied.temporalReport;","")
      .replace(/const tableLoader = [\s\S]*?const source =/,"const source =")
      .replace(/const report = temporal [\s\S]*?temporal: report };/,"return observation;")
      .replace(/medium\?\.dispose\(\);[\s\S]*?temporal = undefined;/,"");
  }
  if(file.fileName.endsWith("/render/adaptiveQuality.ts")) return code.replace("get tier()", "tier()");
  if(adaptiveTier && (file.fileName.endsWith("/scenes/Play.ts") || file.fileName.endsWith("/scenes/Stress.ts")))
    code=code.replaceAll("this.#post?.tier","this.#post?.tier()").replaceAll("this.#post.tier","this.#post.tier()").replaceAll("post?.tier ??","post?.tier() ??");
  // A light's shadow target belongs to the native renderer, keyed by the live
  // light, and is released there. Disable casting before the wrapper is dropped.
  if(file.fileName.endsWith("/render/lighting.ts") && code.includes("key.removeFromParent()"))
    code=code.replace("key.dispose();","key.castShadow=false;")
        .replace("<T extends Node = never>","").replace("VirtualShadowNode?: VirtualShadowClass<T>,","_virtualShadowNode?: object,").replace("shadows?: T;","")
        .replace(/let shadows: T \| undefined;[\s\S]*?scene.add\(key\);/,'if(shadowExtents!==undefined)throw new Error("TN_NATIVE_POST_UNSUPPORTED VirtualShadowNode"); scene.add(key);')
        .replace("    shadows,","").replace("      shadows?.dispose();","");
  if(code.includes("object.meshMaterial.map") || code.includes("object.material/*tn-mesh-slot*/.map"))
    code=code.replace(/if \(object instanceof TnMeshBase && object\.(?:meshMaterial|material\/\*tn-mesh-slot\*\/)\.map\) texturedMaps \+= 1;/g,
      "if (object instanceof TnMeshBase) { const mm = object.material/*tn-mesh-slot*/; if (!Array.isArray(mm) && mm.map) texturedMaps += 1; }");
  if(file.fileName.endsWith("/entities/UnrealProp.ts") && code.includes("as unknown as Record<string, unknown>)[slot]")) {
    const start=code.indexOf('for (const slot of ["map"');
    const end=code.indexOf("\n        }",start);
    if(start>=0 && end>start) code=code.slice(0,start)+`for (const texture of [material.map, material.normalMap, material.roughnessMap, material.metalnessMap, material.aoMap]) {
          if (texture !== null && texture !== undefined) maps.add(texture);
        }`+code.slice(end+"\n        }".length);
  }
  if(file.fileName.endsWith("/scenes/Play.ts") && code.includes("seededLevelX"))code=code.replace("ctx.raycast({ direction, far, origin, targets: lensBlockers })","ctx.raycastMany({ direction, far, origin, targets: lensBlockers })").replaceAll("ctx.random.state","ctx.randomState()").replaceAll("localStorage.","nativeStorage.").replace(/^/,code.includes("localStorage.")?"import {localStorage as nativeStorage} from \"@threenative/backend\";\n":"");
  return code;
}
