import {writeFileSync} from "node:fs";
import {join} from "node:path";
import ts from "typescript";

// Like three-native's reflector, provide a target and the one camera the native
// mirrored pass owns. Native draws that pass directly, with no JS render hooks.
export function stageWater(out,source) {
 const water=source("water-surface");
 const cls=water.find(s=>s.name?.text==="WaterSurface3D");
 const member=name=>cls.members.find(m=>m.name?.getText()===name).getText();
 const ctor=cls.members.find(ts.isConstructorDeclaration).getText();
 const validation=ctor.slice(0,ctor.indexOf("const node = reflector("));
 if(!validation.includes("const minSize"))throw new Error("Missing native WaterSurface3D setup");
 writeFileSync(join(out,"water.ts"),[
  'import {type Camera, Object3D, PerspectiveCamera, Quaternion, Vector3} from "three";',
  'import {cameraFar,cameraNear,clamp,float,linearDepth,reflectorNode,screenUV,select,vec2,viewportDepthTexture,viewportLinearDepth,viewportSharedTexture} from "three/tsl";',
  'import type {TslNode} from "three/webgpu";',
  ...water.filter(s=>["IWaterReflectionOptions","IWaterSurfaceOptions","UP","FORWARD","FACING_UP","finite"].includes(s.name?.text??s.declarationList?.declarations[0].name.text)).map(s=>s.getText()),
  `export class WaterSurface3D {
   ${["maxThickness","target","#level","#released","reflectionLayers","reflectionRefreshInterval","level","setLevel","released","#placeTarget","dispose"].map(member).join("\n").replace("target.matrixWorld.copy(target.matrix);", "target.matrixWorldAutoUpdate=true; target.updateMatrixWorld(true); target.matrixWorldAutoUpdate=false;")}
   #reflector:TslNode|undefined;
   #camera:PerspectiveCamera|undefined;
   ${validation}
   const camera=new PerspectiveCamera();
   if(reflection.layers!==undefined){
    if(!Number.isInteger(reflection.layers)||reflection.layers<0)throw new Error("WaterSurface3D.reflection.layers must be a non-negative integer mask.");
    camera.layers.mask=reflection.layers;
   }
   this.reflectionLayers=reflection.layers;
   this.reflectionRefreshInterval=refreshInterval;
   const target=new Object3D();
   target.matrixAutoUpdate=false;
   target.matrixWorldAutoUpdate=false;
   this.target=target;
   this.#placeTarget();
   this.#camera=camera;
   this.#reflector=reflectorNode(target,camera,resolutionScale,reflection.bounces===true,automatic,minSize,refreshInterval);
   if(automatic||refreshInterval>1)console.info("TN_WATER_REFLECTION_NATIVE interval "+refreshInterval+" minimum "+(automatic?minSize:0));
  }
  reflectionCameraFor(_camera:Camera):Camera|undefined{return this.#reflector===undefined?undefined:this.#camera;}
  ${["refractionAt","thicknessAt"].map(member).join("\n").replaceAll(/ as unknown as Node<"\w+">/g,"").replaceAll(/Node<"\w+">/g,"TslNode")}
  ${member("reflectionAt").replaceAll(/Node<"vec[23]">/g,"TslNode").replaceAll(" as unknown as TslNode","").replace("screenUV.flipX()","vec2(screenUV.x.oneMinus(),screenUV.y)")}
  }`
 ].join("\n"));
}
