// PRD-976. Keep diagnostic builds separate from the inspected windowed packages.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { openSync, writeFileSync, closeSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tsImport } from "tsx/esm/api";

const original =
  "action-rpg adventure arena-fighter board-party car-combat collectathon farming flight kart metroidvania military-shooter minimal open-world planet-platformer platform-fighter platformer portal-puzzle puzzle racing rail-shooter rain rhythm roguelike rpg rts runner sailing shooter snow squad-commander starter stealth survival-crafting survival-horror tomb-explorer tower-defense turn-based-tactics".split(
    " ",
  );
export function desktopCases(names) {
  const all = [...names, "stress-lab"].sort();
  if (new Set(all).size !== all.length) throw new Error("duplicate desktop case");
  for (const name of original) if (!all.includes(name)) throw new Error(`missing kit ${name}`);
  return all;
}

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}
export function hash(root) {
  const digest = createHash("sha256");
  function visit(relative) {
    const path = join(root, relative);
    if (statSync(path).isDirectory()) {
      for (const name of readdirSync(path).sort()) {
        if (["node_modules", ".git", "dist-native"].includes(name)) continue;
        visit(join(relative, name));
      }
    } else
      digest
        .update(`${relative}\0`)
        .update(createHash("sha256").update(readFileSync(path)).digest());
  }
  visit("");
  return digest.digest("hex");
}

export function desktopMode(args) {
  const [action, target, suite, selection] = args;
  if(args.length===4&&["--baseline","--assess"].includes(action)&&target==="desktop"&&suite==="--suite"&&selection==="timed")return action.slice(2);
  if (args.length !== 4 || !["--build", "--inspect","--replay"].includes(action) ||
      target !== "desktop" || suite !== "--suite" || selection !== "all")
    throw new Error("Expected --build, --inspect or --replay desktop --suite all");
  return action==="--replay"?"replay":action === "--inspect" ? "release" : "desktop";
}

export function compileFailure(lines, code) {
  return lines.find((line) => /^(?:\w*Error:|[A-Z]+\d+:)|: error:/.test(line)) ??
    lines.find((line) => /^TN_/.test(line)) ?? `compiler exit ${code}`;
}

async function compile(dir, entry, release) {
  const log = join(dir, "compile.log");
  const fd = openSync(log, "wx");
  let code;
  try {
    const child = spawn(
      process.execPath,
      [
        fileURLToPath(new URL("./run.mjs", import.meta.url)),
        "--player",
        entry,
        "--canvas",
        release ? "--package" : "--compile-only",
      ],
      { stdio: ["ignore", fd, fd], env: { ...process.env, SPIKE_OUT: dir } },
    );
    code = await new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });
  } finally {
    closeSync(fd);
  }
  if (code !== 0) {
    const lines = readFileSync(log, "utf8").split("\n");
    throw new Error(compileFailure(lines, code));
  }
  const binary = join(dir, release ? "linux/tn-scriptw-player" : "player/bin/game");
  const digest = createHash("sha256").update(readFileSync(binary)).digest("hex");
  if (release) {
    const launcher = join(dir,"linux/play");
    const output = readFileSync(log,"utf8").split("\n");
    if (!(statSync(launcher).mode & 0o111) ||
        !output.some(line=>line.startsWith("JS_FREE_OK "+binary+" sha256="+digest+" ")))
      throw new Error("Missing executable launcher or inspection for "+binary);
  }
  return digest;
}

// Pin the lab's own tree: a commit to another sandbox game moves HEAD and changes nothing here.
export function labRevision(lab, pin = "f2a76a0e6f49bd99aa8eb88199e62068542cb09d") {
  const prefix = git(lab, "rev-parse", "--show-prefix");
  if (
    git(lab, "rev-parse", `HEAD:${prefix}`) !== git(lab, "rev-parse", `${pin}:${prefix}`) ||
    git(lab, "status", "--porcelain", "--", ".")
  )
    throw new Error(`expected clean Stress Lab ${pin.slice(0, 7)}`);
  return pin;
}

export async function buildDesktop(out, src, mode="desktop",locked=false) {
  const release=mode==="release";
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  const primary = dirname(git(root, "rev-parse", "--path-format=absolute", "--git-common-dir"));
  const lab = resolve(primary, "../threenative-sandbox/stress-lab");
  const { createProject, discoverTemplateNames } = await tsImport(
    "../../../create-threenative/src/index.ts",
    import.meta.url,
  );
  const names = desktopCases(discoverTemplateNames());
  if (process.platform !== "linux" || process.arch !== "x64") throw new Error("Linux x64 required");
  const compiler = git(src, "rev-parse", "HEAD");
  if (compiler !== "1372cc95b1bf4e4d555b7d060f61cadad8500360" || git(src, "status", "--porcelain"))
    throw new Error("expected clean Scriptw 1372cc9");
  mkdirSync(out, { recursive: true });
  const suite = resolve(out,mode);

  const pin = {
    names, compiler, engine: git(root, "rev-parse", "HEAD"),
    backend: "llvm", canvas: true, numbered: true, conditions: ["wasmgc"],
    spike: hash(dirname(fileURLToPath(import.meta.url))),
  };
  console.log(JSON.stringify({...pin,mode}));
  if(mode==="baseline"||mode==="assess"){
    labRevision(lab);
    const {benchmark}=await import("./benchmark.mjs");
    return benchmark({out,suite,mode,pin,lab,locked});
  }
  mkdirSync(suite);
  if(mode==="replay"){
    const { replayDesktop }=await import("./replay-desktop.mjs");
    labRevision(lab);
    return replayDesktop({out,suite,pin,lab});
  }
  const records=[];
  let failures = 0;
  const queue = [...names];
  async function worker() {
    while (queue.length) {
      const name = queue.shift();
      const row = { name };
      try {
        const dir = join(suite, name);
        mkdirSync(dir);
        const target = name === "stress-lab" ? lab : join(dir, name);
        if (target === lab) row.revision = labRevision(lab);
        else await createProject({ target, template: name, install: false });
        row.source = hash(target);
        row.entry = createHash("sha256")
          .update(readFileSync(join(target, "src/game.ts")))
          .digest("hex");
        row.binary = await compile(dir, join(target, "src/game.ts"),release);
        if(release) row.resources = hash(join(dir,"linux"));
      } catch (error) {
        row.failure = error.message.split("\n")[0];
        failures++;
      }
      records.push(row);
      console.log(JSON.stringify(row));
    }
  }
  await Promise.all([worker(), worker()]);
  if(release&&!failures)writeFileSync(join(suite,"packages.json"),JSON.stringify({pin,records}),{flag:"wx"});
  console.log(release
    ? `Inspected ${names.length - failures}/${names.length} Linux packages`
    : `Linked ${names.length - failures}/${names.length} diagnostic players`);
  return failures === 0;
}
