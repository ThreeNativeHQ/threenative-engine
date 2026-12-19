// PRD-976: run one playtest scenario against a Scriptw player in lockstep. The fixed replay plan
// (replay.mjs) is keys only. A scenario that clicks the UI or waits on state needs the V8 runner's
// loop, so the player (TN_PLAYER_DRIVER=1) takes one command line per frame:
//   T <held keys, comma separated>   run one frame
//   P <0 press | 1 move | 2 release> <x> <y>   pointer event at a point in 0..1 of the window
//   S                                print TN_PLAYER_STATE {frame,state}
//   Q                                leave the frame loop
// A `click` step presses and releases the left button at a viewport pixel; a wait step's
// `untilResource` ends it on the tick its predicate holds (packages/playtest/src/runner/steps.ts).
// Step semantics follow packages/playtest/src/runner/deviceRunner.ts.
import { inspect } from "../../scripts/inspect-js-free.mjs";
import { sample } from "./replay-player.mjs";
import { realpathSync } from "node:fs";
import { spawn } from "node:child_process";
import { playtestStepHoldTicks, playtestStepWaitTicks } from "@threenative/playtest";

export function readPath(value, path) {
  return path.split(".").reduce((current, part) => (current === null || typeof current !== "object" ? undefined : current[part]), value);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// The wait predicate of a waitForResource step: equals, gte, lte, all against one resolved value.
export function waitHolds(value, wait) {
  if (value === undefined) return false;
  if (Object.hasOwn(wait, "equals") && !same(value, wait.equals)) return false;
  if (wait.gte !== undefined && !(typeof value === "number" && value >= wait.gte)) return false;
  if (wait.lte !== undefined && !(typeof value === "number" && value <= wait.lte)) return false;
  return true;
}

const keysOf = (press) => (press === undefined ? [] : typeof press === "string" ? [press] : press);

/**
 * Walk the scenario against a bridge: { tick(keys), pointer(kind, x, y), state() }.
 * Returns the state sampled at every labelled step and the one before the first step.
 */
export async function driveScenario(scenario, bridge, { timeoutScale = 1 } = {}) {
  const held = new Set();
  let pointerButtons = 0;
  let pointerHeld = false;
  let px = 0;
  let py = 0;
  const labels = new Map();
  const before = await bridge.state();
  const tick = () => bridge.tick([...held]);
  for (const [index, step] of scenario.steps.entries()) {
    if (step.kind !== undefined && !["wait", "input", "click"].includes(step.kind))
      throw new Error(`TN_LOCKSTEP_STEP step ${index} kind ${step.kind}`);
    if (step.waitForResource !== undefined) {
      const { id, path } = step.waitForResource;
      const deadline = Date.now() + (step.timeoutMs ?? 60000) * timeoutScale;
      for (let polls = 0; ; polls++) {
        const state = await bridge.state();
        if (waitHolds(readPath(state, path), step.waitForResource)) break;
        if (Date.now() > deadline) throw new Error(`TN_LOCKSTEP_WAIT_TIMEOUT step ${index} ${id}.${path} last=${JSON.stringify(readPath(state, path))}`);
        await tick();
      }
    } else if (step.kind === "click") {
      const { width, height } = scenario.viewport ?? { width: 1280, height: 720 };
      const [x, y] = [step.at.x / width, step.at.y / height];
      await bridge.pointer(0, x, y, 1);
      await tick();
      await bridge.pointer(2, x, y, 0);
      for (let frame = 1; frame < Math.max(1, step.waitTicks ?? 0); frame++) await tick();
    } else if (step.untilResource !== undefined) {
      const until = step.untilResource;
      for (let frame = 0; frame < playtestStepWaitTicks(step); frame++) {
        if (waitHolds(readPath(await bridge.state(), until.path), until)) break;
        await tick();
      }
    } else {
      if (step.pointerPosition !== undefined) {
        const previous = pointerButtons;
        pointerButtons = step.pointerPosition.buttons ?? pointerButtons;
        pointerHeld = pointerButtons !== 0;
        px = step.pointerPosition.x;
        py = step.pointerPosition.y;
        const kind = pointerButtons !== 0 && previous === 0 ? 0 : pointerButtons === 0 && previous !== 0 ? 2 : 1;
        await bridge.pointer(kind, px, py, pointerButtons);
      }
      for (const key of keysOf(step.press)) held.add(key);
      const frames = Math.max(1, playtestStepHoldTicks(step,0) + playtestStepWaitTicks(step));
      for (let frame = 0; frame < frames; frame++) await tick();
    }
    if (step.label !== undefined || step.screenshot) {
      const state = await bridge.state();
      if (step.label !== undefined) labels.set(step.label, state);
      if (step.screenshot) await bridge.screenshot?.(step.screenshot);
    }
    if (step.release) for (const key of keysOf(step.press)) held.delete(key);
    if (pointerHeld && step.release) {
      pointerButtons = 0;
      pointerHeld = false;
      await bridge.pointer(2, px, py, 0);
    }
  }
  return { before, labels, after: await bridge.state() };
}

// A line the browser would show as a console error or a runtime diagnostic.
const FAULT = /TypeError|ReferenceError|RangeError|Uncaught|panic|\bTN_[A-Z0-9_]*(FAILED|ERROR)\b|TN_SCRIPTW_(RENDER|OVERLAY):/;

// The assertion forms the player's log and state can answer. Any other kind is an error, unless the
// caller names it in `skip`: then it is reported as skipped, never passed silently.
export const AUDIO = Symbol("audio");

export function evaluateResources(scenario, run, { skip = [] } = {}) {
  const results = [];
  const {world,audio=[],resources=[],signals=[],diagnostics,...unsupported}=scenario.assert??{};
  for (const kind of Object.keys(unsupported)) {
    if (!skip.includes(kind)) throw new Error(`TN_LOCKSTEP_ASSERT ${kind}`);
    results.push({ id: kind, pass: true, skipped: true });
  }
  if(world){
    if(Object.keys(world).join()!=="seed"||run.seed===undefined)throw new Error("TN_LOCKSTEP_SEED");
    results.push({id:"world.seed",pass:world.seed===run.seed,got:run.seed});
  }
  for(const {cue,minPlays,maxPlays,minGapMs,...rest} of audio){
    if(!cue||Object.keys(rest).length||![minPlays,maxPlays,minGapMs].some(Number.isFinite))throw new Error("TN_LOCKSTEP_AUDIO");
    const times=run.audio.filter(event=>event.cue===cue).map(event=>event.ms);
    const pass=times.length>=(minPlays??0)&&times.length<=(maxPlays??Number.POSITIVE_INFINITY)&&
      times.every((ms,i)=>Number.isFinite(ms)&&(!i||ms-times[i-1]>=(minGapMs??0)));
    results.push({id:cue,pass,got:times});
  }
  for (const assertion of resources) {
    if(!["state","audio"].includes(assertion.id)||!assertion.path||Object.keys(assertion).some(key=>!["id","path","changed","equals","atSteps"].includes(key))){
      results.push({id:assertion.path,pass:false});continue;
    }
    const resource = (state) => readPath(assertion.id === "audio" ? state[AUDIO] : state, assertion.path);
    const checks = [];
    for (const at of assertion.atSteps ?? []) {
      const sample = run.labels.get(at.label);
      const bounded = Object.hasOwn(at, "equals") || at.gte !== undefined || at.lte !== undefined;
      checks.push({ id: `${assertion.path}@${at.label}`, pass: bounded && sample !== undefined && waitHolds(resource(sample), at), got: sample === undefined ? "no sample" : resource(sample) });
    }
    if (assertion.changed !== undefined) {
      const first = resource(run.before);
      const last = resource(run.after);
      checks.push({ id: `${assertion.path} changed`, pass: first!==undefined && last!==undefined && assertion.changed === !same(first, last), got: [first, last] });
    }
    if (Object.hasOwn(assertion, "equals")) checks.push({ id: `${assertion.path} equals`, pass: same(resource(run.after), assertion.equals), got: resource(run.after) });
    if (!checks.length) checks.push({ id: `${assertion.path} unsupported`, pass: false, got: Object.keys(assertion) });
    results.push(...checks);
  }
  const log = run.log ?? [];
  for (const { entity, name, maxCount = Number.POSITIVE_INFINITY, minCount = maxCount === Number.POSITIVE_INFINITY ? 1 : 0 } of signals) {
    const count = log.filter((line) => line === `event ${entity} ${name}`).length;
    results.push({ id: `signal ${entity}.${name}`, pass: count >= minCount && count <= maxCount, got: count });
  }
  if (diagnostics !== undefined) {
    const faults = diagnostics.noConsoleErrors || diagnostics.noRuntimeDiagnostics ? log.filter((line) => FAULT.test(line)) : [];
    const ready = !diagnostics.runtimeReady || log.some((line) => line.startsWith("TN_SCRIPTW_PRESENT "));
    results.push({ id: "diagnostics", pass: !faults.length && ready, got: ready ? faults.slice(0, 5) : "never presented" });
  }
  if(!results.length) throw new Error("TN_LOCKSTEP_ASSERT");
  return results;
}

/** Spawn the packaged player in lockstep and give driveScenario a bridge to it. */
export async function runLockstep({ dir, scenario, env = {}, screenshot, beforeQuit, skip = [], jsFree = true }) {
  const binary=realpathSync(dir+"/tn-scriptw-player");
  if(jsFree&&!inspect({binary,resources:dir}).jsFree)throw new Error("TN_REPLAY_PACKAGE");
  const child = spawn(dir+"/play", [], {
    env: { ...process.env, ...env, TN_PLAYER_FRAMES:"2147483647", TN_PLAYER_DRIVER: "1", TN_PLAYER_CLOCK: scenario.awaitStartup===false?"frame-step":"fixed-step", TN_PLAYER_WARMUP:scenario.warmupFrames?String(scenario.warmupFrames):undefined, TN_PLAYER_SAMPLE_RESOURCES: "1", TN_UI_REDUCED_MOTION: "0", TN_SCRIPTW_WINDOW: `${scenario.viewport.width}x${scenario.viewport.height}` },
    timeout:1800000,killSignal:"SIGKILL",stdio: ["pipe", "pipe", "pipe"],
  });
  let buffer = "";
  const lines = [];
  let wake;
  let exited = false;
  let stderr = "";
  const log = [];
  let seed;
  let samples=0;
  let error;
  const abort=e=>{error??=e; child.kill("SIGKILL");wake?.();};
  child.on("error",abort);
  child.stdin.on("error",abort);
  const timer=setInterval(()=>{
    // A WebKit HUD maps JavaScriptCore by design; only a JS-free package is held to no JS runtime.
    try{if(jsFree?sample(child.pid,binary):realpathSync("/proc/"+child.pid+"/exe")===binary)samples++;}
    catch(e){if(e.code!=="ENOENT"&&e.code!=="ESRCH")abort(e);}
  },100);
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    buffer += chunk;
    for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      if (line.startsWith("TN_PLAYER_STATE ")) lines.push(line.slice("TN_PLAYER_STATE ".length));
      else log.push(line);
      wake?.();
    }
  });
  const faults = [];
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-4000);
    for (const line of chunk.split("\n")) if (FAULT.test(line)) faults.push(line);
  });
  const closed=new Promise(resolve=>child.once("close",code=>{exited=code??-1;wake?.();resolve();}));
  const send = (line) => new Promise((resolve, reject) => {
    if (exited !== false) reject(new Error(`TN_LOCKSTEP_EXIT ${exited} ${stderr}`));
    else child.stdin.write(`${line}\n`, (error) => (error ? reject(error) : resolve()));
  });
  const bridge = {
    screenshot: name=>screenshot?.(child.pid,name),
    tick: (keys) => send(`T ${keys.join(",")}`),
    pointer: (kind, x, y, buttons) => send(buttons === undefined ? `P ${kind} ${x} ${y}` : `P ${kind} ${x} ${y} ${buttons}`),
    async state() {
      await send("S");
      while (!lines.length) {
        if (exited !== false) throw new Error(`TN_LOCKSTEP_EXIT ${exited} ${stderr}`);
        await new Promise((resolve) => { wake = resolve; });
      }
      const row=JSON.parse(lines.shift());
      if(row.state===undefined)throw new Error("TN_LOCKSTEP_STATE");
      seed=row.seed;
      // The web \`audio\` resource: plays per cue so far. Cue lines precede this row on stdout.
      const cues={};
      const buses=new Map();
      for(const line of log){
        const [kind,name,mode]=line.split(" ");
        if(kind==="TN_AUDIO_CUE")cues[name]=(cues[name]??0)+1;
        else if(kind==="TN_AUDIO_BUS")mode==="gone"?buses.delete(name):buses.set(name,mode);
      }
      const silent=buses.size>0&&[...buses.values()].every(mode=>mode==="paused");
      return {...row.state,[AUDIO]:{cues,silent}};
    },
  };
  try {
    const run = await driveScenario(scenario, bridge);
    await beforeQuit?.();
    await send("Q");
    await closed;
    if(error)throw error;
    if(exited!==0||!samples||stderr.includes("TN_NATIVE_MERGE_FAILED")||log.some(line=>line.includes("TN_NATIVE_MERGE_FAILED")))throw new Error(`TN_LOCKSTEP_EXIT ${exited} ${stderr}`);
    const audio=log.filter(line=>line.startsWith("TN_AUDIO_CUE ")).map(line=>{
      const [,cue,ms]=line.split(" ");
      return {cue,ms:Number(ms)};
    });
    return { ...run, log, samples, stderr: () => stderr, results: evaluateResources(scenario,{...run,seed,audio,log:[...log,...faults]},{skip}) };
  } catch(e){
    throw error??new Error(e.message+" "+log.filter(line=>line.startsWith("TN_PLAYER_POINTER")).join(" ")+" "+stderr,{cause:e});
  } finally {
    clearInterval(timer);
    child.stdin.end();
    if (exited === false) child.kill("SIGKILL");
  }
}
