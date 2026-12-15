import {createHash} from "node:crypto";
import {activePasses,compareCheckpoints} from "./comparison.mjs";
import {execFileSync} from "node:child_process";
import {existsSync,mkdtempSync,realpathSync,readFileSync,writeFileSync,readdirSync,statSync,mkdirSync,rmSync,renameSync} from "node:fs";
import {join,dirname,resolve} from "node:path";
import {cpus,freemem} from "node:os";
import {isDeepStrictEqual} from "node:util";
import {abba,runLocked,verifyLocks,takeSlot,waitQuiet,withLoadSamples} from "../../../../scripts/stress-fair.mjs";
import {LOAD_VOID,QUIET_LOAD} from "../../../../scripts/stress-loop.mjs";
import {hash} from "./desktop.mjs";
import {loadReplay} from "./replay.mjs";
import {loadStressReplay,stressComparison} from "./replay-stress.mjs";
import {coldLaunch} from "./cold.mjs";
import {timedV8} from "./timed-v8.mjs";
import {workloads,timedPlayer,assessWorkload,timingSummary,recommendation} from "./timing.mjs";
import {packageRecords,readControls} from "./replay-desktop.mjs";

const digest=p=>createHash("sha256").update(readFileSync(p)).digest("hex");
const read=p=>JSON.parse(readFileSync(p,"utf8"));
const save=(p,value)=>writeFileSync(p,JSON.stringify(value),{flag:"wx"});
const run=(cmd,args)=>execFileSync(cmd,args,{encoding:"utf8",maxBuffer:32*1024*1024}).trim();

export function verifyAdapter(output){
  const adapters=output.split("\n").filter(line=>line.startsWith("[WebGPU] Adapter: "));
  if(!adapters.length||!adapters.every(s=>/^\[WebGPU\] Adapter: (?:NVIDIA )?(?:GeForce )?RTX 2080$/u.test(s.trim())))
    throw new Error("TN_TIMING_ADAPTER "+adapters.join(", "));
}

export function processRss(pid){
  const seen=new Set([pid]);
  let kb=0;
  for(const id of seen){
    const proc="/proc/"+id;
    const rss=/^VmRSS:\s+(\d+) kB$/m.exec(readFileSync(proc+"/status","utf8"));
    if(!rss)throw new Error("TN_RSS_MISSING "+id);
    kb+=Number(rss[1]);
    for(const tid of readdirSync(proc+"/task")){
      const children=readFileSync(proc+"/task/"+tid+"/children","utf8").trim();
      if(children)for(const child of children.split(/\s+/))seen.add(Number(child));
    }
  }
  return kb*1024;
}

function memory(){
  const steady=[];
  let peakRss=0;
  let timer;
  let samples;
  let failure;
  return {
    onStart(pid){
      samples=[];
      timer=setInterval(()=>{
        try{
          const rss=processRss(pid);
          samples.push(rss);
          peakRss=Math.max(peakRss,rss);
        }catch(e){
          if(!["ENOENT","ESRCH"].includes(e.code)&&!e.message.startsWith("TN_RSS_MISSING"))failure=e;
        }
      },250);
    },
    onExit(){clearInterval(timer);if(samples.length<2)failure=new Error("TN_RSS_SAMPLES");
      steady.push(...samples.slice(Math.floor(samples.length/2)));},
    result(){
      if(failure)throw failure;
      if(!steady.length)throw new Error("TN_RSS_EMPTY");
      return {peakRss,steadyRss:steady.sort((a,b)=>a-b)[Math.floor(steady.length/2)]};
    }
  };
}

function strippedBytes(root,binary,temp){
  function size(dir){
    let total=0;
    for(const file of readdirSync(dir)){
      const path=join(dir,file);
      const st=statSync(path);
      total+=st.isDirectory()?size(path):st.size;
    }
    return total;
  }
  try{
    execFileSync("strip",["--strip-unneeded","-o",temp,binary]);
    return size(root)-statSync(binary).size+statSync(temp).size;
  }finally{rmSync(temp,{force:true});}
}

export function order(index,baseline){
  const arms=baseline?["v8-a","v8-b"]:["v8","scriptw"];
  return abba(index%2?arms.reverse():arms);
}

export function verifyJudge(frames,votes){
  if(!Array.isArray(votes)||!frames.length||votes.length!==2*frames.length)return false;
  return [1,2].every(run=>frames.every(frame=>votes.filter(v=>
    v?.run===run&&v.frame===frame&&["NEUTRAL","IMPROVEMENT"].includes(v.verdict)&&
    typeof v.reason==="string"&&v.reason.trim()).length===1));
}

// Recheck the actual observations. A visual review can settle HUD pixels
// only. Neither a summary flag nor a missing review can qualify a workload.
export function qualifiedReplay(controls,records,judge){
  if(!Array.isArray(controls.outcomes)||!judge?.reviewer?.trim()||!judge.cases)return false;
  const ids=controls.pin.names.flatMap(name=>name==="stress-lab"?["stress-lab-real","stress-lab-max"]:[name]);
  if(!ids.length||!isDeepStrictEqual(ids,controls.outcomes.map(o=>o.row.id)))return false;
  return controls.outcomes.every(({row,inputs,frames})=>{
    const {id}=row;
    const preset=id.startsWith("stress-lab-")?id.slice(11):undefined;
    const record=records.get(preset?"stress-lab":id);
    if(!record||!inputs||!frames?.length||!verifyJudge(frames,judge.cases[id])||
      row.scriptw!==record.binary||row.resources!==record.resources||row.source!==record.source||
      !Number.isSafeInteger(row.samples)||row.samples<1||!row.v8||!row.captureHash||
      (row.failure!==undefined&&row.failure!=="TN_REPLAY_INCOMPLETE_PARITY")||
      row.captureDrift?.length!==0||row.differences?.length!==0||row.changed!==true||
      row.uncompared?.some(field=>field!=="HUD pixels")||row.assertions!==true)return false;
    const {report,passes}=inputs;
    if(report?.target!=="desktop"||report.runtime!=="native"||report.pass!==true||
      !report.assertionResults?.length||report.assertionResults.some(a=>a.pass!==true))return false;
    const launcher=controls.players[id]?.launcher;
    if(!launcher||digest(join(dirname(launcher),"tn-native-engine-player-v8"))!==row.v8||
      hash(dirname(launcher))!==controls.players[id].resources||hash(row.captures)!==row.captureHash)return false;
    const checks=[inputs.v8,inputs.scriptw].map(rows=>preset?stressComparison(rows,preset).checkpoints:rows);
    if(!isDeepStrictEqual(frames,checks[0].map(r=>r.frame)))return false;
    const result=compareCheckpoints(...checks);
    return result.pass&&result.changed&&result.uncompared.every(k=>k==="HUD pixels"||k==="render passes")&&
      isDeepStrictEqual(activePasses(passes[0]),activePasses(passes[1]));
  });
}

function completeRun(row,identity,sizes){
  const ticks=identity.frames-identity.warmup;
  return identity.warmup>=60&&ticks>0&&
    ["p50","p95","p99","fps","cpu","gpu","coldMs","gpuMs"].every(k=>Number.isFinite(row[k])&&row[k]>0)&&
    ["bytes","frames","gpuFrames","gpuSamples","steadyRss","peakRss"].every(k=>Number.isSafeInteger(row[k])&&row[k]>0)&&
    row.p50<=row.p95&&row.p95<=row.p99&&row.peakRss>=row.steadyRss&&
    row.frames%ticks===0&&row.gpuFrames%ticks===0&&row.frames*1000/row.fps>=30000-1e-8&&row.gpuMs>=30000&&
    row.gpuSamples<=row.gpuFrames&&row.gpuSamples>=Math.floor(row.gpuFrames/300)&&
    Number.isSafeInteger(row.hitches)&&row.hitches>=0&&row.hitches<=row.frames&&
    row.bytes===(row.arm==="scriptw"?sizes.scriptw:sizes.v8);
}

export function verifyWindow(window,context){
  const {value,load,...saved}=window;
  const {identity,sizes,index,baseline}=context;
  if(!isDeepStrictEqual(saved,context)||!Array.isArray(load)||load.length<2||load[0]>=QUIET_LOAD||
    load.some(n=>!Number.isFinite(n)||n<0||n>LOAD_VOID)||!Array.isArray(value)||
    !isDeepStrictEqual(value.map(r=>r?.arm),order(index,baseline))||
    !value.every(row=>completeRun(row,identity,sizes)))throw new Error("TN_TIMING_WINDOW "+identity.id+" "+index);
  return value;
}

async function measure({dir,sha256,plan,control,root,arm,sizes}){
  const scriptw=arm==="scriptw";
  const launcher=scriptw?join(dir,"play"):control;
  const cold=await coldLaunch({launcher,plan,arm:scriptw?"scriptw":"v8",log:root+".cold"});
  const measureArm=scriptw?timedPlayer:timedV8;
  const rss=memory();
  const series=[];
  for(const gpu of [false,true]){
    const log=root+(gpu?".gpu":".cpu");
    const env={TN_PLAYER_GPU_TIMING:gpu?"1":"0"};
    const result=await measureArm({launcher,dir,sha256,plan,log,env,...(gpu?{}:rss)});
    verifyAdapter(readFileSync(log,"utf8"));
    const report=JSON.parse(run(process.execPath,[resolve(import.meta.dirname,"../../../playtest/dist/runner/cli.js"),"perf","--file",log]));
    if(report.pass!==true||report.hostLoad?.absolutes!=="valid"||report.presentMode!=="immediate (vsync=false)")
      throw new Error("TN_TIMING_PERF "+log);
    if(result.runs.some(r=>r.warmup<60||r.samples.length!==plan.frames-plan.scenario.warmupFrames))
      throw new Error("TN_TIMING_INCOMPLETE "+log);
    series.push(result.runs.flatMap(r=>r.samples));
  }
  return {arm,gpuFrames:series[1].length,gpuMs:series[1].reduce((sum,r)=>sum+r.frameMs,0),bytes:scriptw?sizes.scriptw:sizes.v8,...timingSummary(series[0],series[1]),...rss.result(),coldMs:cold.ms};
}

export async function benchmark({out,suite,mode,pin,lab,locked}){
  if(!locked)runLocked(process.argv.slice(2),{lockWait:1200},[process.argv[1]]);
  verifyLocks();
  if(!process.env.DISPLAY||run("ps",["-eo","args="]).split("\n").some(line=>/^(?:\S*\/)?Xvfb\s/.test(line)&&line.split(/\s+/).includes(process.env.DISPLAY)))
    throw new Error("TN_TIMING_PHYSICAL_DISPLAY");
  const gpu=run("nvidia-smi",["--query-gpu=name,driver_version","--format=csv,noheader"]);
  if(!/RTX 2080\b/.test(gpu))throw new Error("TN_TIMING_GPU "+gpu);
  const release=resolve(out,"release");
  const records=packageRecords(read(join(release,"packages.json")),pin);
  const controlFile=resolve(out,"replay/controls.json");
  const controls=readControls(controlFile);
  if(!isDeepStrictEqual(controls.pin,pin))throw new Error("TN_TIMING_STALE_CONTROL");
  const baseline=mode==="baseline";
  const results={};
  const machine={gpu,cpu:cpus()[0].model};
  console.log(JSON.stringify({...machine,freeBytes:freemem()}));
  for(const id of workloads){
    const preset=id.startsWith("stress-lab-")?id.slice(11):undefined;
    const name=preset?"stress-lab":id;
    const root=join(suite,id);
    mkdirSync(root,{recursive:true});
    const project=preset?lab:join(release,name,name);
    const record=records.get(name);
    const dir=join(release,name,"linux");
    const {launcher,resources}=controls.players[id];
    const expected=resolve(out,"replay",id,"control","dist-native");
    if(!realpathSync(launcher).startsWith(expected+"/"))throw new Error("TN_TIMING_LAUNCHER");
    const v8=digest(join(dirname(launcher),"tn-native-engine-player-v8"));
    if(v8!==digest(resolve(import.meta.dirname,"../../build/tn-engine-ui/tn-native-engine-player-v8"))||
      digest(join(dir,"tn-scriptw-player"))!==record.binary)throw new Error("TN_TIMING_BINARY "+id);
    if(hash(project)!==record.source||hash(dir)!==record.resources||hash(dirname(launcher))!==resources)
      throw new Error("TN_TIMING_STALE "+id);
    const plan=preset?await loadStressReplay(project,root,preset):await loadReplay(project,id);
    const sizes={v8:strippedBytes(dirname(launcher),join(dirname(launcher),"tn-native-engine-player-v8"),join(root,"v8.strip")),
      scriptw:strippedBytes(dir,join(dir,"tn-scriptw-player"),join(root,"player.strip"))};
    const identity={pin,machine,id,source:record.source,resources,v8,scriptw:record.binary,
      package:record.resources,frames:plan.frames,warmup:plan.scenario.warmupFrames,
      env:JSON.parse(JSON.stringify(plan.env))};
    const baseFiles=[0,1,2].map(i=>resolve(out,"baseline",id,i+".json"));
    const noise=baseline?[]:baseFiles.map((file,index)=>
      verifyWindow(read(file),{identity,sizes,index,baseline:true}));
    const provenance=baseline?{}:{baselineHashes:baseFiles.map(digest)};
    const rows=[];
    for(let index=0;index<3;index++){
      const context={identity,sizes,index,baseline,...provenance};
      const path=join(root,index+".json");
      if(existsSync(path)){
        rows.push(verifyWindow(read(path),context));
        continue;
      }
      const releaseSlot=await takeSlot(120,console.log);
      try{
        await waitQuiet({log:console.log});
        const attempt=mkdtempSync(join(root,"attempt-"));
        const {value,load}=await withLoadSamples(async()=>{
          const sequence=[];
          for(const arm of order(index,baseline)){
            const tag=index+"-"+sequence.length+"-"+arm;
            sequence.push(await measure({dir,sha256:record.binary,plan,control:launcher,root:join(attempt,tag),arm,sizes}));
          }
          return sequence;
        });
        const completed={...context,load,value};
        verifyWindow(completed,context);
        const temp=join(attempt,"window.json");
        save(temp,completed);
        renameSync(temp,path);
        console.log(JSON.stringify({id,index,load,value,sizes}));
        rows.push(value);
      }finally{releaseSlot();}
    }
    if(!baseline)results[id]=assessWorkload(noise,rows);
  }
  if(!baseline){
    const judgePath=resolve(out,"replay/judge.json");
    const judge=existsSync(judgePath)?read(judgePath):undefined;
    const parity=judge?.controlsSha256===digest(controlFile)&&qualifiedReplay(controls,records,judge);
    console.log(JSON.stringify({results,parity,decision:recommendation(results,parity)}));
  }
  return true;
}
