import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { dirname,join,resolve } from "node:path";
import { homedir } from "node:os";
import { captureFrames, checkRegions, labelPairs } from "./replay-captures.mjs";
import { hash } from "./desktop.mjs";
import { loadReplay } from "./replay.mjs";
import { replayPlayer } from "./replay-player.mjs";
import { replayV8 } from "./replay-v8.mjs";
import { activePasses,compareCheckpoints } from "./comparison.mjs";

// One file per outcome: the raw checkpoints and pass lines of 39 rows exceed V8's 512 MiB string
// limit as a single JSON text, while each row stays well inside it.
export function writeControls(suite,{pin,players,outcomes,parity}){
  mkdirSync(join(suite,"outcomes"));
  for(const outcome of outcomes)
    writeFileSync(join(suite,"outcomes",outcome.row.id+".json"),JSON.stringify(outcome),{flag:"wx"});
  writeFileSync(join(suite,"controls.json"),JSON.stringify({pin,players,outcomes:outcomes.map(o=>o.row.id),parity}),{flag:"wx"});
}

export function readControls(file){
  const controls=JSON.parse(readFileSync(file,"utf8"));
  if(!Array.isArray(controls.outcomes)||!controls.outcomes.every(id=>typeof id==="string"&&/^[a-z0-9-]+$/.test(id)))
    throw new Error("TN_REPLAY_CONTROLS");
  controls.outcomes=controls.outcomes.map(id=>{
    const outcome=JSON.parse(readFileSync(join(dirname(file),"outcomes",id+".json"),"utf8"));
    if(outcome.row?.id!==id)throw new Error("TN_REPLAY_CONTROLS "+id);
    return outcome;
  });
  return controls;
}

export function packageRecords(manifest,pin){
  if(!isDeepStrictEqual(manifest.pin,pin)||!Array.isArray(manifest.records)||
    !isDeepStrictEqual(manifest.records.map(r=>r.name).sort(),pin.names))
    throw new Error("TN_REPLAY_STALE_SUITE");
  return new Map(manifest.records.map(r=>[r.name,r]));
}

// Frame time on a shared host belongs to the timed comparison, not to replay parity.
const timing=new Set(["performance.maxFrameMsP95","performance.minFps","performance.maxFrameSpikeRatio"]);
export function gameplayAssertions(report){
  const rows=report?.assertionResults;
  if(!Array.isArray(rows)||!rows.some(r=>!timing.has(r.id)))throw new Error("TN_REPLAY_ASSERTIONS");
  return rows.every(r=>r.pass===true||timing.has(r.id));
}
// The visual judge reads the HUD pixels. V8 observes neither the scene name nor
// physics internals and event payloads, which the comparison reports as counts.
// "physics" and "events" stay uncompared only when neither arm publishes them: a game
// without a physics world or playtest events has nothing to compare.
const judged=new Set(["render passes","HUD pixels","physics body internals","event order and payload","scene.name","physics","events"]);
export const unjudged=fields=>fields.filter(field=>!judged.has(field));

// The judge gets two new processes per arm. No screenshot hold contributes
// to the pass trace, scenario timing assertions or benchmark.
export async function captureReplay({dir,project,out,plan,sha256,player,env,captures,control}){
  const untimed={...env,TN_PLAYER_METRICS:undefined,TN_PLAYER_GPU_TIMING:undefined,TN_GPU_PASSES:undefined};
  const differences=[];
  for(const run of [1,2]){
    const folder=join(captures,`run-${run}`);
    mkdirSync(folder);
    const native=await replayPlayer({dir,plan,sha256,env:untimed,capture:captureFrames(plan,folder,"scriptw")});
    const v8=await replayV8({project,out,plan,player,env:untimed,capture:{dir:folder,run,launcher:control.launcher}});
    if(v8.sha256!==control.sha256)throw new Error("TN_REPLAY_CAPTURE_BINARY");
    if(plan.scenario.assert?.visual?.length)for(const arm of ["v8","scriptw"]){
      const last=captureFrames(plan,folder,arm).at(-1);
      await checkRegions(plan.scenario.assert.visual,readFileSync(last.path));
    }
    labelPairs(plan,folder);
    for(const [arm,reference] of [["v8",v8],["baseline",control]]){
      const result=compareCheckpoints(reference.checkpoints,native.checkpoints);
      for(const diff of result.differences)
        if(/^(camera|poses)\./.test(diff.path))differences.push({...diff,run,arm});
    }
  }
  return differences;
}

// Run sequentially so the two players don't compete for the same display or GPU.
export async function replayDesktop({out,suite,pin,lab}){
  const release=resolve(out,"release");
  const records=packageRecords(JSON.parse(readFileSync(join(release,"packages.json"),"utf8")),pin);
  const player=resolve(import.meta.dirname,"../../build/tn-engine-ui/tn-native-engine-player-v8");
  const players={};
  const outcomes=[];
  const downloads=join(homedir(),"Downloads","PRD-976");
  mkdirSync(downloads,{recursive:true});
  const captureRoot=mkdtempSync(join(downloads,"replay-"));
  let passed=0;
  for(const name of pin.names){
    const stress=name==="stress-lab";
    const project=stress?lab:join(release,name,name);
    const dir=join(release,name,"linux");
    const record=records.get(name);
    for(const preset of stress?["real","max"]:[undefined]){
      const id=preset?name+"-"+preset:name;
      const row={id,source:record.source,resources:record.resources};
      const outcome={row};
      outcomes.push(outcome);
      try{
        if(hash(project)!==record.source||hash(dir)!==record.resources)throw new Error("TN_REPLAY_STALE_PACKAGE");
        const work=join(suite,id);
        const labPlan=stress?await import("./replay-stress.mjs"):undefined;
        const plan=stress?await labPlan.loadStressReplay(project,work,preset):await loadReplay(project,name);
        const env=Object.fromEntries(Object.entries(plan.env).filter(([k])=>k.startsWith("TN_DEBUG_")));
        Object.assign(env,{TN_PLAYER_METRICS:"1",TN_PLAYER_GPU_TIMING:"1",TN_GPU_PASSES:"1",TN_RENDER_THREAD:"0",TN_GPU_THREAD:"0"});
        const native=await replayPlayer({dir,plan,env,sha256:record.binary});
        row.samples=native.samples;
        row.scriptw=native.sha256;
        const control=await replayV8({project,out:work,plan,player,env});
        players[id]={launcher:control.launcher,resources:hash(dirname(control.launcher))};
        row.v8=control.sha256;
        row.assertions=gameplayAssertions(control.report);
        outcome.frames=plan.checkpoints.map(c=>c.frame);
        outcome.inputs={v8:control.checkpoints,scriptw:native.checkpoints,passes:[control.passes,native.passes],report:control.report};
        row.captures=join(captureRoot,id);
        mkdirSync(row.captures);
        row.captureDrift=await captureReplay({dir,project,out:work,plan,sha256:record.binary,player,env,captures:row.captures,control});
        row.captureHash=hash(row.captures);
        const v8=stress?labPlan.stressComparison(control.checkpoints,preset):control;
        const scriptw=stress?labPlan.stressComparison(native.checkpoints,preset):native;
        if(stress)row.measurements={v8:v8.measurements,scriptw:scriptw.measurements};
        const result=compareCheckpoints(v8.checkpoints,scriptw.checkpoints);
        row.differences=result.differences;
        row.meterReadings=result.measurements;
        row.changed=result.changed;
        const a=activePasses(control.passes);
        const b=activePasses(native.passes);
        if(!isDeepStrictEqual(a,b)){
          result.pass=false;
          row.differences.push({path:"render passes",v8:a.filter(x=>!b.includes(x)),scriptw:b.filter(x=>!a.includes(x))});
        }
        row.uncompared=unjudged(result.uncompared);
        if(row.captureDrift.length||!result.pass||!result.changed||!row.assertions||row.uncompared.length)
          throw new Error("TN_REPLAY_INCOMPLETE_PARITY");
        passed++;
      }catch(error){row.failure=error.message;}
      console.log(JSON.stringify(row));
    }
  }
  console.log(`Matched ${passed}/${pin.names.length+1} desktop comparisons`);
  const parity=passed===pin.names.length+1;
  writeControls(suite,{pin,players,outcomes,parity});
  return parity;
}
