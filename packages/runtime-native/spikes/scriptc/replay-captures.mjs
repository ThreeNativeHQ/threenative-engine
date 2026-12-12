// Untimed checkpoints only. Keep both full-resolution HUD composites and
// put labels above their copies so no game pixel is obscured for the judge.
import { execFileSync } from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {PNG} from "pngjs";
import {assertDesktopCaptureNotBlank} from "@threenative/playtest/capture";

export function captureFrames(plan,dir,arm) {
  return plan.checkpoints.map(({frame})=>({frame,path:join(dir,`${arm}-${frame}.png`)}));
}

// DeviceRunner captures a step after the sample and before releasing its keys.
// The leading screenshot is at the end of render-only warmup.
export function captureV8Steps(plan,scenario) {
  const used=new Set(["before","after"]);
  return plan.checkpoints.map(({frame,step,kind})=>{
    if(kind==="warmup"){
      scenario.artifacts={...scenario.artifacts,screenshots:"before-after"};
      return "before.png";
    }
    const source=scenario.steps[step];
    if(!source)throw new Error(`TN_REPLAY_CAPTURE_STEP ${frame}`);
    source.screenshot??=`tn-frame-${frame}`;
    const name=source.screenshot.replace(/[^A-Za-z0-9._-]+/g,"-");
    if(!name||used.has(name))throw new Error(`TN_REPLAY_CAPTURE_LABEL ${frame}`);
    used.add(name);
    return `${name}.png`;
  });
}

export function checkImages(plan,frames) {
  if(!frames.length||frames.length!==plan.checkpoints.length)throw new Error("TN_REPLAY_CAPTURE_COUNT");
  const {width,height}=plan.scenario.viewport;
  const hashes=frames.map(({frame,path},i)=>{
    if(frame!==plan.checkpoints[i].frame)throw new Error("TN_REPLAY_CAPTURE_FRAME");
    const png=readFileSync(path);
    const stats=assertDesktopCaptureNotBlank(png,path);
    if(stats.width!==width||stats.height!==height)throw new Error(`TN_REPLAY_CAPTURE_SIZE ${path}`);
    return createHash("sha256").update(PNG.sync.read(png).data).digest("hex");
  });
  if(hashes.length>1&&new Set(hashes).size<2)throw new Error("TN_REPLAY_CAPTURE_UNCHANGED");
  return hashes;
}

export function labelPairs(plan,dir) {
  const before=captureFrames(plan,dir,"v8");
  const after=captureFrames(plan,dir,"scriptw");
  checkImages(plan,before);
  checkImages(plan,after);
  const arm=(path,title)=>["(",path,"-gravity","North","-background","#101010","-splice","0x72",
    "-fill","white","-font","DejaVu-Sans-Bold","-pointsize","40","-annotate","+0+10",title,")"];
  for(const [index,{frame,path}] of before.entries()){
    execFileSync("magick",[...arm(path,"BEFORE   V8"),...arm(after[index].path,"AFTER   Scriptw"),
      "+append",join(dir,`pair-${frame}.png`)],{timeout:30000});
  }
}
