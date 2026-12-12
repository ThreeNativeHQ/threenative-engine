import {execFileSync} from "node:child_process";
import {existsSync,mkdtempSync,realpathSync,readFileSync,writeFileSync,readdirSync,statSync,mkdirSync,rmSync} from "node:fs";
import {join,dirname,resolve} from "node:path";
import {cpus,freemem} from "node:os";
import {isDeepStrictEqual} from "node:util";
import {abba,runLocked,takeSlot,waitQuiet,withLoadSamples} from "../../../../scripts/stress-fair.mjs";
import {LOAD_VOID} from "../../../../scripts/stress-loop.mjs";
import {hash} from "./desktop.mjs";
import {loadReplay} from "./replay.mjs";
import {loadStressReplay} from "./replay-stress.mjs";
import {coldLaunch} from "./cold.mjs";
import {timedV8} from "./timed-v8.mjs";
import {workloads,timedPlayer,assessWorkload,timingSummary,recommendation} from "./timing.mjs";
import {packageRecords} from "./replay-desktop.mjs";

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
    if(!report.pass||report.hostLoad?.absolutes!=="valid"||!report.presentMode?.includes("immediate"))
      throw new Error("TN_TIMING_PERF "+log);
    series.push(result.runs.flatMap(r=>r.samples));
  }
  return {arm,bytes:scriptw?sizes.scriptw:sizes.v8,...timingSummary(series[0],series[1]),...rss.result(),coldMs:cold.ms};
}

export async function benchmark({out,suite,mode,pin,lab,locked}){
  if(!locked)runLocked(process.argv.slice(2),{lockWait:1200},[process.argv[1]]);
  if(!process.env.DISPLAY||run("ps",["-eo","args="]).split("\n").some(line=>/^(?:\S*\/)?Xvfb\s/.test(line)&&line.split(/\s+/).includes(process.env.DISPLAY)))
    throw new Error("TN_TIMING_PHYSICAL_DISPLAY");
  const gpu=run("nvidia-smi",["--query-gpu=name,driver_version","--format=csv,noheader"]);
  if(!/RTX 2080\b/.test(gpu))throw new Error("TN_TIMING_GPU "+gpu);
  const release=resolve(out,"release");
  const records=packageRecords(read(join(release,"packages.json")),pin);
  const controls=read(resolve(out,"replay/controls.json"));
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
    const identity={pin,machine,resources,scriptw:record.binary};
    if(hash(project)!==record.source||hash(dir)!==record.resources||hash(dirname(launcher))!==resources)
      throw new Error("TN_TIMING_STALE "+id);
    const plan=preset?await loadStressReplay(project,root,preset):await loadReplay(project,id);
    const sizes={v8:strippedBytes(dirname(launcher),join(dirname(launcher),"tn-native-engine-player-v8"),join(root,"v8.strip")),
      scriptw:strippedBytes(dir,join(dir,"tn-scriptw-player"),join(root,"player.strip"))};
    const rows=[];
    for(let index=0;index<3;index++){
      const path=join(root,index+".json");
      if(existsSync(path)){
        const prior=read(path);
        if(!isDeepStrictEqual(identity,prior.identity)||!isDeepStrictEqual(prior.sizes,sizes)||
          !isDeepStrictEqual(prior.value.map(r=>r.arm),order(index,baseline))||
          !prior.load.length||prior.load.some(n=>!Number.isFinite(n)||n>LOAD_VOID))throw new Error("TN_TIMING_WINDOW "+path);
        rows.push(prior.value);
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
        if(load.some(n=>!Number.isFinite(n)||n>LOAD_VOID))throw new Error("TN_TIMING_LOAD "+id);
        save(path,{identity,load,value,sizes});
        console.log(JSON.stringify({id,index,load,value,sizes}));
        rows.push(value);
      }finally{releaseSlot();}
    }
    if(!baseline){
      const noise=rows.map((_,index)=>{
        const base=read(resolve(out,"baseline",id,index+".json"));
        if(!isDeepStrictEqual(base.identity,identity))throw new Error("TN_TIMING_BASELINE "+id);
        return base.value;
      });
      results[id]=assessWorkload(noise,rows);
    }
  }
  if(!baseline)console.log(JSON.stringify({results,decision:recommendation(results,controls.parity)}));
  return true;
}
