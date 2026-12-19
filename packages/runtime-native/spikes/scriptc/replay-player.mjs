import { spawn } from "node:child_process";
import * as holes from "./telemetry.mjs";
import { PNG } from "pngjs";
import { tmpdir } from "node:os";
import { mkdtempSync,rmSync,readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findLibraryFindings, inspect } from "../../scripts/inspect-js-free.mjs";

export function checkProcess(maps,children) {
  const paths=maps.split("\n").map(line=>line.slice(line.indexOf("/"))).filter(path=>path.startsWith("/"));
  // Name the reason: a JS runtime, a child process and an unreadable map are different failures.
  const runtime=paths.find(path=>/\/(?:lib)?(?:node|cef|mozjs|electron|v8|webkit|javascriptcore|quickjs|hermes)(?:[-.0-9_]|$)/i.test(path));
  const reason=!paths.length?"no mapped files":children.trim()?"child "+children.trim():
    findLibraryFindings(paths).length?"library "+JSON.stringify(findLibraryFindings(paths)).slice(0,300):runtime?"runtime "+runtime:"";
  if (reason) throw new Error("TN_REPLAY_UNEXPECTED_RUNTIME "+reason);
}

export function sample(pid,binary) {
  const proc="/proc/"+pid;
  if(realpathSync(proc+"/exe")!==binary) return false;
  const tasks=proc+"/task";
  const children=readdirSync(tasks).map(tid=>{
    try{return readFileSync(join(tasks,tid,"children"),"utf8");}
    catch(e){ if(e.code!=="ENOENT")throw e;return ""; }
  }).join("");
  checkProcess(readFileSync(proc+"/maps","utf8"),children);
  return true;
}

export function readPlayerReplay(lines,plan){
  const rows=[];
  const presented="TN_SCRIPTW_PRESENT "+plan.env.TN_SCRIPTW_WINDOW;
  let started=false;
  let done=false;
  let state;
  const record=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
  const vector=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(Number.isFinite);
  for(const line of lines){
    if(line.startsWith("TN_NATIVE_MERGE_FAILED"))throw new Error(line);
    if(line===presented&&!started){started=true;continue;}
    if(!/^(?:TN_PLAYER_(?:SCENE_)?CHECKPOINT |frame \d+ presented$)/.test(line))continue;
    if(!started||done)throw new Error("TN_REPLAY_ORDER");
    if(line==="frame "+plan.frames+" presented"){done=true;continue;}
    const data=JSON.parse(line.slice(line.indexOf(" ")+1));
    if(data.frame!==plan.checkpoints[rows.length]?.frame)throw new Error("TN_REPLAY_FRAME");
    if(line.startsWith("TN_PLAYER_CHECKPOINT ")){
      if(state||!record(data.state))throw new Error("TN_REPLAY_STATE");
      state=data.state;
    }else{
      if(!state||typeof data.scene!=="string"||!data.scene||!Number.isInteger(data.nodes)||data.nodes<1||
        !vector(data.camera?.position,3)||!vector(data.camera?.rotation,4)||!record(data.entities)||!record(data.poses))
        throw new Error("TN_REPLAY_SCENE");
      rows.push({...data,state});
      state=undefined;
    }
  }
  if(!done||state||!rows.length||rows.length!==plan.checkpoints.length)throw new Error("TN_REPLAY_INCOMPLETE");
  return rows;
}

// One hold is still accepted for focused diagnostics. Every planned hold
// must be consumed in order and acknowledged before the window can advance.
export function captureQueue(plan,capture) {
  const frames=Array.isArray(capture)?capture:[capture];
  let previous=0;
  if(!frames.length)throw new Error("TN_REPLAY_CAPTURE_FRAME");
  for (const {frame} of frames) {
    if(frame<=previous||!plan.checkpoints.some(c=>c.frame===frame))
      throw new Error("TN_REPLAY_CAPTURE_FRAME");
    previous=frame;
  }
  let index=0;
  return {
    request:frames.map(c=>c.frame).join(","),
    take(frame) {
      if(frames[index]?.frame!==frame)throw new Error("TN_REPLAY_CAPTURE_FRAME");
      return frames[index++];
    },
    finish(){if(index!==frames.length) throw new Error("TN_REPLAY_MISSING_CAPTURE");}
  };
}

export function presentedPng({width,height},data){
  if(data.length!==width*height*4)throw new Error("TN_REPLAY_CAPTURE_SIZE");
  return PNG.sync.write({width,height,data});
}

export async function replayPlayer({dir,plan,env={},sha256,onStart,onExit,onOutput,capture,timed=false}) {
  const binary=realpathSync(join(dir,"tn-scriptw-player"));
  const report=inspect({binary,resources:dir});
  if(!report.jsFree||report.sha256!==sha256)throw new Error("TN_REPLAY_PACKAGE");
  if(capture&&onOutput)throw new Error("TN_REPLAY_CAPTURE_FRAME");
  const queue=capture?captureQueue(plan,capture):undefined;
  let offset=0;
  const raw=queue?mkdtempSync(join(tmpdir(),"tn-presented-")):undefined;
  const child=spawn(join(dir,"play"),[],{env:{...process.env,...env,...plan.env,TN_REPLAY_DRAIN_STORAGE:timed?undefined:"1",TN_UI_REDUCED_MOTION:"0",TN_SCRIPTW_CAPTURE_FRAME:queue?.request,TN_SCRIPTW_CAPTURE_DIR:raw},stdio:[capture?"pipe":"ignore","pipe","pipe"],timeout:1800000,killSignal:"SIGKILL"});
  onStart?.(child.pid);
  let output="";
  let error="";
  let samples=0;
  let failure;
  child.stdout.setEncoding("utf8").on("data",s=>{
    output+=s;
    onOutput?.(s);
    if(!queue)return;
    const match=/^TN_SCRIPTW_WINDOW_READY (.*)\n/m.exec(output.slice(offset));
    if(!match)return;
    offset+=match.index+match[0].length;
    try{
      const ready=/^([1-9]\d*) (\d+x\d+)$/.exec(match[1]);
      if(!ready||ready[2]!==plan.env.TN_SCRIPTW_WINDOW)throw new Error("TN_REPLAY_CAPTURE_WINDOW");
      const {path}=queue.take(Number(ready[1]));
      const png=presentedPng(plan.scenario.viewport,readFileSync(join(raw,ready[1])));
      writeFileSync(path,png,{flag:"wx"});
      child.stdin.write("\n");
    }catch(error){failure=error;child.kill("SIGKILL");}
  });
  if(queue)child.stdin.on("error",e=>{failure=e;child.kill("SIGKILL");});
  let stderr="";
  child.stderr.setEncoding("utf8").on("data",s=>{error=(error+s).slice(-2000);stderr=(stderr+s).slice(-65536);});
  const timer=setInterval(()=>{
    try{if(sample(child.pid,binary))samples++;}
    catch(e){
      if(e.code==="ENOENT"||e.code==="ESRCH")return;
      failure=e;
      child.kill("SIGKILL");
    }
  },100);
  try{
    const code=await new Promise((resolve,reject)=>{child.once("error",reject);child.once("close",resolve);});
    holes.reportOutput(stderr,{game:/^export TN_GAME='([^']*)'$/m.exec(readFileSync(join(dir,"play"),"utf8"))?.[1]??"unknown"});
    if(failure)throw failure;
    queue?.finish();
    if(code!==0||!samples)throw new Error(`TN_REPLAY_EXIT ${code} ${error}`);
    return {samples,sha256,output,passes:output.split("\n").filter(s=>s.startsWith("TN_GPU_PASSES:")),checkpoints:readPlayerReplay(output.split("\n"),plan)};
  }finally{clearInterval(timer);if(raw)rmSync(raw,{recursive:true,force:true});onExit?.(child.pid);}
}
