// Linux diagnostic package. The native CSS host gets only the active styles,
// while the authored HUD and game share the Scriptw executable.
import { gameName } from "./telemetry.mjs";
import {execFileSync} from "node:child_process";
import {cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join,relative,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import ts from "typescript";
import {tsImport} from "tsx/esm/api";

function linkEntries(source, destination) {
  for (const name of readdirSync(source)) {
    if (!name.startsWith(".")) symlinkSync(join(source,name),join(destination,name));
  }
}

async function gameConfig(root) {
  const {loadConfig}=await tsImport("../../../create-threenative/src/config.ts",import.meta.url);
  // loadConfig generates an ESM file beside the config. Keep the original
  // scaffold read-only while preserving its relative imports.
  const mirror=mkdtempSync(join(tmpdir(),"tn-scriptw-config-"));
  try {
    linkEntries(root,mirror);
    return await loadConfig(mirror);
  } finally {
    rmSync(mirror,{recursive:true,force:true});
  }
}

export async function packageHud(sourceGame) {
  const root=resolve(sourceGame,"../..");
  const config=await gameConfig(root);
  if(config.ui.renderer==="native"){
    // A configured native game can still have a separate UI. Do not omit it.
    if(existsSync(join(root,"src/ui"))){
      if(!existsSync(join(root,"src/ui/GameUi.tsx"))||!existsSync(join(root,"src/ui/Hud.tsx")))
        throw new Error("TN_HUD_UNSUPPORTED separate native UI");
      const {stageHud}=await import("./hud.mjs");
      // V8 loads no web view for a native renderer, so its UI never announces ready.
      const fn=(out,game)=>({...stageHud(out,game,true),web:false});
      fn.web=false;
      return fn;
    }
    return undefined;
  }
  // A game without a separate UI tree (Omaha's page shell) has no HUD to stage.
  if(!existsSync(join(root,"src/ui"))&&!existsSync(join(root,"src/ui-css")))return undefined;
  const {stageHud}=await import("./hud.mjs");
  const fn=(out,game)=>({...stageHud(out,game,existsSync(join(root,"src/ui/GameUi.tsx"))||existsSync(join(root,"src/ui-css/GameUi.tsx"))),web:true});
  fn.web=true;
  return fn;
}

// The V8 desktop package reads the cook's output (meshopt, quantized, flattened), never the
// authored files, so a measured skinned box differs between the two. Stage the same cooked
// bytes under their source names. The scaffold stays read-only.
export async function stageCookedAssets(root,cook,target){
  if(!existsSync(join(root,"assets")))return;
  mkdirSync(cook);
  for(const name of ["assets","public","threenative.config.ts"])
    if(existsSync(join(root,name)))cpSync(join(root,name),join(cook,name),{recursive:true});
  const {cookNativeEngineAssets}=await import("../../scripts/bundle-native-engine.mjs");
  await cookNativeEngineAssets({project:cook,outfile:join(cook,"bundle","game.js")});
  const output=join(cook,"public");
  const {entries}=JSON.parse(readFileSync(join(output,"assets.manifest.json"),"utf8"));
  const stage=(from,to)=>{
    if(relative(target,to).startsWith(".."))throw new Error(`TN_SCRIPTW_ASSET_ESCAPES: ${from}`);
    mkdirSync(dirname(to),{recursive:true});
    cpSync(join(output,from),to);
  };
  for(const [name,entry] of Object.entries(entries)){
    stage(entry.output,join(target,name));
    // A model names its shared images relative to its cooked file; keep that path beside its source name.
    for(const image of entry.sharedImages??[])
      stage(image.output,join(target,dirname(name),relative(dirname(entry.output),image.output)));
  }
}

async function stageAndVerifyHud(root, work, uiOutDir, hud) {
  const {buildUi,extractUiStylesheets}=await tsImport("../../../create-threenative/src/build.ts",import.meta.url);
  for(const dir of ["assets","public"])if(existsSync(join(root,dir)))symlinkSync(join(root,dir),join(work,dir));
  for(const path of ["src","index.html","vite.config.ts","threenative.config.ts","tailwind.config.ts","package.json"])
    if(path!=="tailwind.config.ts"||existsSync(join(root,path)))cpSync(join(root,path),join(work,path),{recursive:true});
  // This workspace example installs the kits' UI and Vite dependencies.
  // Keep Vite's .vite-temp in scratch even for installed projects.
  const installed=join(root,"node_modules");
  const workspace=fileURLToPath(new URL("../../../../examples/abyss-framework/node_modules",import.meta.url));
  const modules=join(work,"node_modules");
  mkdirSync(modules);
  linkEntries(existsSync(installed) ? installed : workspace,modules);
  const sheet=join(work,"src/style.css");
  // Tailwind scans comments too. Give it a comment-free copy of the UI
  // without changing the code Vite builds or the incoming project.
  const dir=join(work,"src/ui");
  if(existsSync(dir)){
    const printer=ts.createPrinter({removeComments:true});
    const candidates=readdirSync(dir,{recursive:true}).filter(name=>/\.tsx?$/u.test(name)).map(name=>{
      const file=join(dir,name);
      return printer.printFile(ts.createSourceFile(file,readFileSync(file,"utf8"),ts.ScriptTarget.Latest));
    });
    writeFileSync(join(work,"src/ui-classes.txt"),candidates.join("\n"));
    const style=readFileSync(sheet,"utf8")
      // Templates already write `source(none)`; either spelling gets the comment-free class list.
      .replace(/@import "tailwindcss"(?: source\(none\))?;/u,'@import "tailwindcss" source(none);\n@source "./ui-classes.txt";')
      .replace('@source "./";',"");
    // A game with a native-css UI source ships the rules Blitz needs beside it (no transform, no
    // popup select). They join the temporary copy of the sheet, so the web build is untouched.
    const layout=join(work,"src/ui-css/layout.css");
    writeFileSync(sheet,existsSync(layout)?style+"\n"+readFileSync(layout,"utf8"):style);
    if(hud.overlay){
      // PRD-1003: the web-overlay route ships the game's own built web UI, as the V8 package does.
      cpSync(await buildUi(work,{ui:{renderer:"web"}}),uiOutDir,{recursive:true});
    }else{
      const ui=await buildUi(work,{ui:{renderer:"native-css"}});
      const styles=join(work,"ui-css");
      await extractUiStylesheets(ui,styles,work,"scriptw");
      cpSync(styles,uiOutDir,{recursive:true});
    }
    // Tailwind with no source still builds: zero utilities, and the HUD draws as bare text.
    const used=new Set(candidates.join("\n").match(/className=\{?["'`][^"'`]+/gu)?.flatMap(m=>m.replace(/^className=\{?["'`]/u,"").split(/\s+/u)).filter(c=>/^[a-z][a-z0-9-]*$/u.test(c)) ?? []);
    const css=readdirSync(uiOutDir,{recursive:true}).filter(f=>String(f).endsWith(".css")).map(f=>readFileSync(join(uiOutDir,String(f)),"utf8")).join("\n");
    if(used.size>0 && ![...used].some(c=>css.includes(`.${c}`)))
      throw new Error(`TN_SCRIPTW_UI_UNSTYLED: the built HUD stylesheet has none of its ${used.size} classes (${[...used].slice(0,3).join(" ")})`);
    return;
  }
  if(hud.overlay){
    cpSync(await buildUi(work,{ui:{renderer:"web"}}),uiOutDir,{recursive:true});
  }else{
    const ui=await buildUi(work,{ui:{renderer:"native-css"}});
    const styles=join(work,"ui-css");
    await extractUiStylesheets(ui,styles,work,"scriptw");
    cpSync(styles,uiOutDir,{recursive:true});
  }
}

export async function validateHudBuild(out, sourceGame, hud) {
  if (!hud) return;
  const root=resolve(sourceGame,"../..");
  const work=mkdtempSync(join(out,"hud-check-"));
  try {
    await stageAndVerifyHud(root, work, join(work, "ui-out"), hud);
  } finally {
    rmSync(work,{recursive:true,force:true});
  }
}

export async function packagePlayer(out, sourceGame, binary, hud) {
  const root=resolve(sourceGame,"../..");
  const work=mkdtempSync(join(out,"styles-"));
  const target=join(out,"linux");
  try {
    mkdirSync(target);
    if(hud) await stageAndVerifyHud(root,work,join(target,"ui"),hud);
    // The native cook decodes textures without the browser's Basis JS/Wasm loader. The player's
    // loaders fall back to public/ under TN_PLAYER_ASSETS, as the web serves it from the root.
    const assets=join(root,"public");
    // A package is self-contained: a symlink into the project ships as the file it names.
    if (existsSync(assets)) cpSync(assets,join(target,"assets","public"),{
      recursive:true,dereference:true,filter:path=>!/^basis\/basis_transcoder\.(js|wasm)$/.test(relative(assets,path)),
    });
    await stageCookedAssets(root,join(work,"cook"),join(target,"assets"));
    const player=join(target,"tn-scriptw-player");
    cpSync(binary,player);
    const inspect=fileURLToPath(new URL("../../scripts/inspect-js-free.mjs",import.meta.url));
    if(hud?.overlay)console.log("TN_SCRIPTW_WEB_UI: game logic is Scriptw-native; the HUD runs in WebKit, so this package is not JS-free (Gate E skipped)");
    else execFileSync(process.execPath,[inspect,"--binary",player,"--resources",target],{stdio:"inherit"});
    const launcher=join(target,"play");
    writeFileSync(launcher,`#!/bin/sh
set -eu
dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
export TN_SCRIPTW_WINDOW="${"${TN_SCRIPTW_WINDOW:-1920x1080}"}"
${hud ? 'export TN_SCRIPTW_UI="$dir/ui"' : "unset TN_SCRIPTW_UI"}
export TN_PLAYER_ASSETS="$dir/assets"
export TN_GAME='${gameName(sourceGame).replace(/[^\w@./-]/g,"")}'
# As the V8 launcher: fullscreen unless \`display.fullscreen: false\`; --fullscreen and --windowed win.
: "\${TN_PLAYER_FULLSCREEN:=${(await gameConfig(root)).display?.fullscreen===false?0:1}}"
for arg in "$@"; do case $arg in --fullscreen) TN_PLAYER_FULLSCREEN=1;; --windowed) TN_PLAYER_FULLSCREEN=0;; esac; done
export TN_PLAYER_FULLSCREEN
exec "$dir/tn-scriptw-player"
`,{mode:0o755});
    return launcher;
  } finally {
    rmSync(work,{recursive:true,force:true});
  }
}
