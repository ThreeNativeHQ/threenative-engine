// Linux diagnostic package. The native CSS host gets only the active styles,
// while the authored HUD and game share the Scriptw executable.
import {execFileSync} from "node:child_process";
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {tsImport} from "tsx/esm/api";

export async function packageHud(sourceGame) {
  const root=resolve(sourceGame,"../..");
  const {loadConfig}=await tsImport("../../../create-threenative/src/config.ts",import.meta.url);
  const config=await loadConfig(root);
  if(config.ui.renderer==="native"){
    // A configured native game can still have a separate UI. Do not omit it.
    if(existsSync(join(root,"src/ui"))) throw new Error("TN_HUD_UNSUPPORTED separate native UI");
    return undefined;
  }
  return (await import("./hud.mjs")).stageHud;
}

export async function packagePlayer(out, sourceGame, binary, hud) {
  const root=resolve(sourceGame,"../..");
  const work=mkdtempSync(join(out,"styles-"));
  const target=join(out,"linux");
  try {
    mkdirSync(target);
    if(hud){
      const {buildUi,extractUiStylesheets}=await tsImport("../../../create-threenative/src/build.ts",import.meta.url);
      for(const path of ["src","index.html","vite.config.ts","tailwind.config.ts","package.json"])
        cpSync(join(root,path),join(work,path),{recursive:true});
      symlinkSync(join(root,"node_modules"),join(work,"node_modules"),"dir");
      const sheet=join(work,"src/style.css");
      // Game and renderer comments can contain Tailwind tokens such as 'table'.
      const style=readFileSync(sheet,"utf8")
        .replace('@import "tailwindcss";','@import "tailwindcss" source(none);')
        .replace('@source "./";','@source "./ui";');
      writeFileSync(sheet,style);
      const ui=await buildUi(work,{ui:{renderer:"native-css"}});
      const styles=join(work,"ui-css");
      await extractUiStylesheets(ui,styles,work);
      cpSync(styles,join(target,"ui"),{recursive:true});
    }
    for (const dir of ["assets","public"]) {
      if (existsSync(join(root,dir))) cpSync(join(root,dir),join(target,dir),{recursive:true});
    }
    const player=join(target,"tn-scriptw-player");
    cpSync(binary,player);
    const inspect=fileURLToPath(new URL("../../scripts/inspect-js-free.mjs",import.meta.url));
    execFileSync(process.execPath,[inspect,"--binary",player,"--resources",target],{stdio:"inherit"});
    const launcher=join(target,"play");
    writeFileSync(launcher,`#!/bin/sh
set -eu
dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
export TN_SCRIPTW_WINDOW="${"${TN_SCRIPTW_WINDOW:-1920x1080}"}"
${hud ? 'export TN_SCRIPTW_UI="$dir/ui"' : "unset TN_SCRIPTW_UI"}
export TN_PLAYER_ASSETS="$dir/assets"
exec "$dir/tn-scriptw-player"
`,{mode:0o755});
    return launcher;
  } finally {
    rmSync(work,{recursive:true,force:true});
  }
}
