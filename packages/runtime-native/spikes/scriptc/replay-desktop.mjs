import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { dirname,join,resolve } from "node:path";
import { hash } from "./desktop.mjs";
import { loadReplay } from "./replay.mjs";
import { replayPlayer } from "./replay-player.mjs";
import { replayV8 } from "./replay-v8.mjs";
import { activePasses,compareCheckpoints } from "./comparison.mjs";

export function packageRecords(manifest,pin){
  if(!isDeepStrictEqual(manifest.pin,pin)||!Array.isArray(manifest.records)||
    !isDeepStrictEqual(manifest.records.map(r=>r.name).sort(),pin.names))
    throw new Error("TN_REPLAY_STALE_SUITE");
  return new Map(manifest.records.map(r=>[r.name,r]));
}

// Run sequentially so the two players don't compete for the same display or GPU.
export async function replayDesktop({out,suite,pin,lab}){
  const release=resolve(out,"release");
  const records=packageRecords(JSON.parse(readFileSync(join(release,"packages.json"),"utf8")),pin);
  const player=resolve(import.meta.dirname,"../../build/tn-engine-ui/tn-native-engine-player-v8");
  const players={};
  let passed=0;
  for(const name of pin.names){
    const stress=name==="stress-lab";
    const project=stress?lab:join(release,name,name);
    const dir=join(release,name,"linux");
    const record=records.get(name);
    for(const preset of stress?["real","max"]:[undefined]){
      const id=preset?name+"-"+preset:name;
      const row={id};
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
        row.assertions=control.report.pass;
        const v8=stress?labPlan.stressComparison(control.checkpoints,preset):control;
        const scriptw=stress?labPlan.stressComparison(native.checkpoints,preset):native;
        if(stress)row.measurements={v8:v8.measurements,scriptw:scriptw.measurements};
        const result=compareCheckpoints(v8.checkpoints,scriptw.checkpoints);
        row.differences=result.differences;
        row.changed=result.changed;
        const a=activePasses(control.passes);
        const b=activePasses(native.passes);
        if(!isDeepStrictEqual(a,b)){
          result.pass=false;
          row.differences.push({path:"render passes",v8:a.filter(x=>!b.includes(x)),scriptw:b.filter(x=>!a.includes(x))});
        }
        row.uncompared=result.uncompared.filter(field=>field!=="render passes");
        if(!result.pass||!result.changed||!row.assertions||row.uncompared.length)
          throw new Error("TN_REPLAY_INCOMPLETE_PARITY");
        passed++;
      }catch(error){row.failure=error.message;}
      console.log(JSON.stringify(row));
    }
  }
  console.log("Matched "+passed+"/"+(pin.names.length+1)+" desktop comparisons");
  const parity=passed===pin.names.length+1;
  writeFileSync(join(suite,"controls.json"),JSON.stringify({pin,players,parity}),{flag:"wx"});
  return parity;
}
