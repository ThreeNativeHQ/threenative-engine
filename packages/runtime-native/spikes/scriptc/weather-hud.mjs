// Lower the weather study's multi-root UI from the same authored JSX. Keep the
// labels, slider ranges, readouts and options in the template. Only platform
// events, local hooks and timers need native counterparts.
import {readFileSync} from "node:fs";
import {join} from "node:path";
import ts from "typescript";

export function weatherHud(ui,hud){
  if(!hud.includes("function Hud({ send, say, panelOpen, setPanelOpen, state, toast, toastVisible }"))return;
  const read=name=>readFileSync(join(ui,name+".tsx"),"utf8");
  const menu=read("Menu");
  const overlay=read("LoadingOverlay");
  const bridge=read("GameUi");
  function need(text,pattern){
    const result=text.match(pattern)?.[1];
    if(!result)throw new Error("TN_HUD_UNSUPPORTED weather "+pattern);
    return result;
  }
  const control=need(menu,/const control = .*?=> \(\s*([\s\S]*?)\n {2}\);/);
  const source=ts.createSourceFile("Menu.tsx",menu,ts.ScriptTarget.Latest,true);
  let panel=menu.slice(menu.indexOf("<aside"),menu.indexOf("</aside>")+8);
  const channels=[];
  function expand(n){
    if(ts.isCallExpression(n)&&n.expression.getText()==="control"){
      const fields=Object.fromEntries(n.arguments[0].properties.map(p=>[p.name.getText(),p.initializer.getText()]));
      const channel=JSON.parse(fields.channel);
      if(!/^[a-z]+$/.test(channel))throw new Error("TN_HUD_UNSUPPORTED channel");
      channels.push(channel);
      const jsx=control.replaceAll("target[channel]","target."+channel)
        .replace(/onChange=\{.*?\n/,'onChange={weather'+channel+'}\n')
        .replaceAll("{id}","{"+fields.id+"}").replaceAll("{label}","{"+fields.label+"}")
        .replaceAll("{max}","{"+(fields.max??100)+"}").replace(" / max"," / "+(fields.max??100))
        .replace("{readout}","{"+fields.readout+"}");
      panel=panel.replace(n.parent.getText(),jsx);
    }
    ts.forEachChild(n,expand);
  }
  expand(source);
  const choices=[...menu.matchAll(/\{ value: "(\w+)", label: "([^"]+)" \}/g)];
  if(!choices.length||!channels.length)throw new Error("TN_HUD_UNSUPPORTED weather controls");
  panel=panel.replaceAll("customTarget.current","weatherCustom")
    .replace("choosePreset(name)",'send("setPreset", name)')
    .replace("onToggle={toggleAutoLightning}",'onToggle={()=>send("setAutoLightning",!state.autoLightning)}')
    .replace("setSafeMode(!state.safe)",'send("setSafe", !state.safe)')
    .replace(/onChange=\{\(event\) => send\("setQuality".*?\n/,'onChange={weatherQuality}\n')
    .replace(/\{QUALITY_LABELS\.map[\s\S]*?\)\)\}/,choices.map(([,value,label])=>'<option value="'+value+'">'+label+'</option>').join(""));
  const dialog=need(menu,/(<dialog\s[\s\S]*?<\/dialog>)/).replace(/onCancel=[\s\S]*?ref=\{dialogRef\}/,'open');
  const top=need(hud,/const soundOn = [^;]+;\s*return \(\s*<>([\s\S]*)<\/>/).replace("void captureScene(say)",'send("__capture")')
    .replace(/\{\s*void toggleFullscreen\(say\);\s*\}/,'send("__fullscreen")')
    .replace(/\{\s*if \(soundOn\) \{[\s\S]*?send\("setMuted", false\);\s*\}/,'send("__sound", soundOn)');
  const loading=need(overlay,/(<div aria-busy=[\s\S]*<\/div>)/);
  const stage=need(overlay,/(const stage = [\s\S]*?;)/);
  return {channels,narrow:Number(need(bridge,/const NARROW_PX = (\d+)/)),choices:choices.map(c=>c[1]),duration:Number(need(bridge,/const TOAST_MS = (\d+)/)),fade:Number(need(overlay,/const FADE_MS = (\d+)/)),
    source:need(menu,/(function Switch[\s\S]*?\n\})/)+
    '\nexport function Hud(){const state=useUiState();const send=useUiIntent();const [panelOpen,setPanelOpen]=useState(false);'+
    'const target=state.target;const ready=state.loading.ready;const progress=state.loading.progress;const soundOn=state.audioEnabled&&!state.muted;'+stage+
    'return <>{ready?<div style={{position:"absolute",inset:"0",pointerEvents:"none"}}>'+top+panel+'{state.helpOpen?'+dialog+':null}</div>:null}{weatherLoading?'+loading+':null}</>}'
  };
}

// Keep the native UI on the player's clock. Retain a value snapshot since the
// Scriptw bridge reuses its published state object.
export function weatherRuntime({duration,fade,narrow}){
  return `
let weatherCustom=false;
let toast="";
let toastEnd=0;
let nowMs=0;
let readyAt=-1;
let previousWeather:{paused:boolean;safe:boolean;sound:boolean;strikes:number}|undefined;
let lastP=false;
let lastF=false;
let choseQuality=false;
let reducedApplied=false;
function say(message:string):void{toast=message;toastEnd=nowMs+${duration};}
declare function playerHudCapture():number;
declare function playerHudCaptureBytes():number;
declare function playerHudFullscreen():number;
declare function playerHudReducedMotion():number;
declare function playerHudSetFullscreen(enabled:boolean):number;
declare function playerSurfaceSize():number;
declare function playerSurfaceHeight():number;
function capture():void{
  if(!playerHudCapture()){say("Scene image unavailable");return;}
  say("Scene image saved · "+playerSurfaceSize()+"x"+playerSurfaceHeight()+" · "+playerHudCaptureBytes()+" bytes");
}
function fullscreen():void{
  const on=playerHudSetFullscreen(!playerHudFullscreen());
  say(on<0?"Fullscreen is not available in this viewer":on?"Fullscreen on":"Fullscreen off");
}
export function weatherFrame(state:GameState,time:number,escape:boolean,p:boolean,f:boolean,send:(name:string,payload?:unknown)=>void):void{
  nowMs=time;
  if(p&&!lastP)capture();
  if(f&&!lastF)fullscreen();
  if(escape&&state.helpOpen)send("closeHelp");
  lastP=p;lastF=f;
  // GameUi.tsx sends the host's prefers-reduced-motion once state exists, and a reduced host boots calm.
  if(!reducedApplied){
    reducedApplied=true;
    const reduced=playerHudReducedMotion()!==0;
    send("setReducedMotion",reduced);
    if(reduced){send("setSafe",true);send("setAutoLightning",false);send("setCinematic",false);}
  }
  if(!choseQuality&&state.softwareRendering!==undefined){
    choseQuality=true;
    if(state.qualityExplicit!==true&&!state.softwareRendering)send("setQuality",playerSurfaceSize()<${narrow}?"performance":"high");
  }
  if(state.loading.ready&&readyAt<0)readyAt=time;
  const sound=state.audioEnabled&&!state.muted;
  const before=previousWeather;
  if(before!==undefined){
    if(state.safe!==before.safe)say(state.safe?"LIGHTNING DISABLED · photosensitivity mode":"Lightning flashes enabled");
    if(state.paused!==before.paused)say(state.paused?"SIMULATION PAUSED":"SIMULATION RESUMED");
    if(sound!==before.sound)say(sound?"Stereo rain, wind and distance-delayed thunder enabled":"Sound muted");
    if(state.strikes>before.strikes)say("LIGHTNING · "+(state.lastStrike.metres/1000).toFixed(2)+" km"+(sound?" · thunder in "+state.lastStrike.delay.toFixed(1)+" s":""));
  }
  previousWeather={paused:state.paused,safe:state.safe,sound,strikes:state.strikes};
}
export function weatherAction(action:HudAction,send:(name:string,payload?:unknown)=>void):void{
  if(action.name==="__capture"){capture();return;}
  if(action.name==="__fullscreen"){fullscreen();return;}
  if(action.name==="__sound"){
    if(action.payload!==true)send("setAudioEnabled",true);
    send("setMuted",action.payload===true);
    return;
  }
  if(action.name==="setPreset"){
    weatherCustom=false;panelOpen=false;
    say(String(action.payload).toUpperCase()+" · transitioning the atmosphere");
  }
  if(action.name==="setAutoLightning"&&previousWeather?.safe){
    say("Disable photosensitivity mode first to enable lightning.");return;
  }
  send(action.name,action.payload);
}
function stillLoading():boolean{return readyAt<0||nowMs-readyAt<${fade};}
`;
}
