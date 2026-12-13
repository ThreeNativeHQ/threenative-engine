// Windows alternate ABBA and BAAB. Compare means within each window before
// taking medians so that an unusually slow window cannot dominate the pair.
function percentile(values,p){
  if(!values.length||!values.every(x=>Number.isFinite(x)&&x>=0))
    throw new Error("TN_TIMING_SAMPLES");
  return values.toSorted((a,b)=>a-b)[Math.ceil(values.length*p)-1];
}
const median=xs=>xs.toSorted((a,b)=>a-b)[1];

export function windowChange(values,index){
  if(values.length!==4||!values.every(x=>Number.isFinite(x)&&x>=0))
    throw new Error("TN_TIMING_WINDOW");
  const outside=(values[0]+values[3])/2;
  const inside=(values[1]+values[2])/2;
  const [a,b]=index%2?[inside,outside]:[outside,inside];
  const delta=b-a;
  return {a,b,delta,percent:a===0?(b===0?0:null):100*delta/a};
}

export function assessMetric(baseline,paired,higherIsBetter=false){
  if(baseline.length!==3||paired.length!==3)throw new Error("TN_TIMING_WINDOWS");
  const controls=baseline.map(windowChange);
  const windows=paired.map(windowChange);
  const delta=median(windows.map(w=>w.delta));
  if([...controls,...windows].some(w=>w.percent===null))
    return {controls,windows,delta,verdict:"inconclusive",percent:null,noise:null};
  const noise=Math.max(...controls.map(w=>Math.abs(w.percent)));
  const percent=median(windows.map(w=>w.percent));
  const direction=higherIsBetter?-1:1;
  const verdict=Math.abs(percent)<=noise?"tie":
    windows.every(w=>direction*w.percent<0)?"win":windows.every(w=>direction*w.percent>0)?"regression":"inconclusive";
  return {controls,windows,delta,percent,noise,verdict};
}

export function timingSummary(samples,gpuSamples=samples){
  const intervals=samples.map(s=>s.frameMs);
  const elapsed=intervals.reduce((a,b)=>a+b,0);
  if(!Number.isFinite(elapsed)||elapsed<30000||intervals.some(ms=>ms<=0))
    throw new Error("TN_TIMING_DURATION");
  // Match the 300-frame budget windows. One startup timestamp cannot
  // qualify a run whose event queue stopped draining.
  for(let i=0;i+300<=gpuSamples.length;i+=300)
    if(!gpuSamples.slice(i,i+300).some(s=>s.gpuTiming?.fresh===true))
      throw new Error("TN_TIMING_GPU_WINDOW");
  const gpu=gpuSamples.filter(s=>s.gpuTiming?.fresh===true).map(s=>s.gpuTiming.elapsedMs);
  return {frames:samples.length,fps:samples.length*1000/elapsed,
    p50:percentile(intervals,.50),p95:percentile(intervals,.95),p99:percentile(intervals,.99),
    cpu:percentile(samples.map(s=>s.cpuFrameCpuMs),.50),gpu:percentile(gpu,.50),gpuSamples:gpu.length,
    hitches:intervals.filter(ms=>ms>33.3).length};
}

// Use complete replays, restarting the same inspected package if necessary.
// Keep startup and warmup samples separate from the measured interval.
export async function timedPlayer({dir,sha256,plan,env={},log,seconds=30,onStart,onExit}){
  const {replayPlayer}=await import("./replay-player.mjs");
  const {writeFileSync}=await import("node:fs");
  const runs=[];
  let frames=0;
  let elapsed=0;
  if(!Number.isFinite(seconds)||seconds<30||plan.scenario.warmupFrames<60||plan.wait)
    throw new Error("TN_TIMING_SCENARIO");
  writeFileSync(log,"",{flag:"wx"});
  let windows=0;
  while(elapsed<seconds*1000||windows<2){
    let output="";
    let coldMs;
    let start;
    const result=await replayPlayer({dir,sha256,plan,timed:true,
      env:{...env,TN_PLAYER_METRICS:"1",TN_PLAYER_GPU_TIMING:env.TN_PLAYER_GPU_TIMING==="1"?"1":undefined,TN_RENDER_THREAD:"0",TN_GPU_THREAD:"0",TN_PLAYER_VSYNC:"0"},
      onStart(pid){start=performance.now();onStart?.(pid);},onExit,
      onOutput(chunk){
        output+=chunk;
        if(coldMs===undefined&&output.includes("TN_SCRIPTW_PRESENT "))coldMs=performance.now()-start;
      }
    });
    writeFileSync(log,output,{flag:"a"});
    const budgets=output.split("\n").filter(s=>s.startsWith("TN_FRAME_BUDGET:")).map(s=>JSON.parse(s.slice("TN_FRAME_BUDGET:".length)));
    const steady=budgets.slice(1).filter(b=>b.surface?.compiling!==true);
    if(!steady.length)throw new Error("TN_TIMING_BUDGETS");
    windows+=steady.length;
    const metrics=output.split("\n").filter(s=>s.startsWith("TN_PLAYER_FRAME:")).map(s=>JSON.parse(s.slice("TN_PLAYER_FRAME:".length)));
    if(metrics.length!==plan.frames||metrics.some((m,i)=>m.frame!==i+1||!(m.frameMs>0)||!Number.isFinite(m.frameMs)))
      throw new Error("TN_TIMING_MISSING_FRAME");
    const warmup=plan.scenario.warmupFrames;
    const samples=metrics.slice(warmup);
    const milliseconds=samples.reduce((sum,m)=>sum+m.frameMs,0);
    if(!milliseconds||!coldMs)throw new Error("TN_TIMING_EMPTY");
    runs.push({samples,warmup,milliseconds,coldMs,checkpoints:result.checkpoints});
    frames+=samples.length;
    elapsed+=milliseconds;
  }
  return {runs,frames,seconds:elapsed/1000};
}

const required=["p50","p95","p99","cpu","gpu","steadyRss","peakRss"];
export const workloads=["platformer","shooter","collectathon","stress-lab-real","stress-lab-max"];
export function assessWorkload(baseline,paired){
  const series=(set,key)=>set.map(row=>row.map(run=>run[key]));
  const metrics={};
  for(const key of [...required,"fps","coldMs","hitches","bytes"])
    metrics[key]=assessMetric(series(baseline,key),series(paired,key),key==="fps");
  const worstP95=Math.max(...paired.flat().map(row=>row.p95));
  return {metrics,worstP95,win:metrics.p50.verdict==="win",
    regressions:required.filter(key=>metrics[key].percent>metrics[key].noise)};
}
export function recommendation(results,parity){
  if(!workloads.every(k=>Object.hasOwn(results,k)))throw new Error("TN_TIMING_CASES");
  if(!parity||!results["stress-lab-real"].win||!workloads.slice(0,3).some(k=>results[k].win)||
    workloads.some(k=>results[k].regressions.length))return "keep V8";
  return "recommend Scriptw on Linux";
}
