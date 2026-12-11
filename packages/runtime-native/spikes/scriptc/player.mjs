import {writeFileSync} from "node:fs";
import {relative,resolve,join} from "node:path";
import {fileURLToPath} from "node:url";
import {buildHost} from "./host.mjs";
import {buildPhysics,physicsEntry} from "./physics.mjs";
import {buildRenderer} from "./render.mjs";

export function playerEntry(out,game,ffi,frames){
 const packages=fileURLToPath(new URL("../../../",import.meta.url));
 const core=join(packages,"runtime-native/spikes/scriptc/lifecycle.ts");
 const addons=join(packages,"three-native/src/addons");
 const paths={
  "@threenative/core":[core],
  "@threenative/core/playtest":[core],
  "@threenative/physics":[physicsEntry(out)],
  "three/addons/utils/BufferGeometryUtils.js":[join(addons,"buffer-geometry-utils.ts")],
  "three/addons/geometries/DecalGeometry.js":[join(addons,"decal-geometry.ts")],
  "three/addons/tsl/display/TRAANode.js":[join(out,"gen/support.ts")],
 };
 for(const lib of [buildHost(out),buildPhysics(out),buildRenderer(out)]){
  ffi.ffi_format=lib.ffi_format??ffi.ffi_format;
  ffi.functions.push(...lib.functions);
  ffi.libraries.splice(1,0,...lib.libraries);
  ffi.system_libraries=[...new Set([...ffi.system_libraries,...lib.system_libraries])];
 }
 const entry=join(out,"player.ts");
 if(!Number.isSafeInteger(frames)||frames<=0)throw new Error("Expected positive frame count");
 writeFileSync(entry,`
import game from ${JSON.stringify(`./${relative(out,resolve(game)).replace(/\.ts$/, ".js")}`)};
import {runGame} from "@threenative/core";
declare function playerRender(scene:number,camera:number):number;
runGame(game,${frames},(scene,camera)=>playerRender(scene.handle.id,camera.handle.id));
`);
 return {entry,paths};
}
