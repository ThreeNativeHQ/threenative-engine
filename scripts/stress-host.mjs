// PRD-977. Linux host observations stay outside the page and the renderer.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import { join } from "node:path";

const read = (path) => readFileSync(path, "utf8").trim();
const number = (path) => Number.parseInt(read(path), 10);
const gt = "/sys/class/drm/card0/gt/gt0";
export const rc6 = join(gt, "rc6_residency_ms");
export const intelHost = existsSync(rc6) && !existsSync("/dev/nvidia0");

function readStat(pid) {
  try {
    return read(`/proc/${pid}/stat`);
  } catch (error) {
    if (["ENOENT", "ESRCH"].includes(error.code)) return undefined;
    throw error;
  }
}

function processes(group) {
  const own = new Set();
  const others = new Map();
  const competitors = [];
  for (const pid of readdirSync("/proc").filter((name) => /^\d+$/u.test(name))) {
    const stat = readStat(pid);
    if (!stat) continue;
    const name = stat.slice(stat.indexOf("(") + 1, stat.lastIndexOf(")"));
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    if (fields[0] === "Z") continue;
    if (Number(fields[2]) === group) own.add(pid);
    else {
      others.set(pid, Number(fields[11]) + Number(fields[12]));
      if (["oha", "tn-native-engin", "stress-ng", "glmark2", "vkmark"].includes(name))
        competitors.push(name);
    }
  }
  if (group !== undefined && !own.size) throw new Error("measurement browser exited");
  return { own, others, competitors };
}

function addClient(clients, path) {
  let info;
  try {
    info = read(path);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  const id = info.match(/^drm-client-id:\s+(\d+)/mu)?.[1];
  const ns = info.match(/^drm-engine-render:\s+(\d+) ns/mu)?.[1];
  if (id && ns) clients.set(id, Number(ns));
}

// Count each DRM client once, even when its descriptor is shared across processes.
function intelClients(others) {
  const clients = new Map();
  // Reading every fdinfo on the laptop itself caused package throttling.
  const gpuPids = execFileSync("fuser", ["/dev/dri/renderD128", "/dev/dri/card0"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 3000,
  });
  for (const pid of new Set(gpuPids.trim().split(/\s+/u))) {
    if (!others.has(pid)) continue;
    const dir = `/proc/${pid}/fd`;
    try {
      for (const fd of readdirSync(dir)) {
        if (readlinkSync(join(dir, fd)).startsWith("/dev/dri/"))
          addClient(clients, `/proc/${pid}/fdinfo/${fd}`);
      }
    } catch (error) {
      if (!["EACCES", "ENOENT", "ESRCH"].includes(error.code)) throw error;
    }
  }
  if (!clients.size) throw new Error("no Intel DRM render counters");
  return clients;
}

function delta(after, before) {
  let total = 0;
  for (const [id, value] of after) total += Math.max(0, value - (before.get(id) ?? value));
  return total;
}

function intel(sample, previous, seconds) {
  const cpuC = number("/sys/class/thermal/thermal_zone20/temp") / 1000;
  const clients = intelClients(sample.others);
  const reasons = ["thermal", "prochot", "vr_thermalert"].map((key) =>
    number(join(gt, `throttle_reason_${key}`)),
  );
  return {
    clients,
    values: {
      cpuC,
      thermalEvents: number("/sys/devices/system/cpu/cpu0/thermal_throttle/package_throttle_count"),
      gpuThrottled: reasons.some((value) => value !== 0),
      gpuPercent: previous ? delta(clients, previous.clients) / seconds / 1e7 : 0,
    },
  };
}

function nvidia(own) {
  const query = (...args) =>
    execFileSync("nvidia-smi", args, { encoding: "utf8", timeout: 5000 }).trim();
  const reasons = query(
    "--query-gpu=clocks_event_reasons.hw_thermal_slowdown,clocks_event_reasons.sw_thermal_slowdown",
    "--format=csv,noheader",
  ).split(", ");
  const rows = query("pmon", "-c", "1", "-s", "u")
    .split("\n")
    .filter((line) => /^\s*\d/u.test(line));
  if (!rows.length) throw new Error("missing NVIDIA process utilization");
  let gpuPercent = 0;
  for (const line of rows) {
    const [, pid, , sm] = line.trim().split(/\s+/u);
    if (!own.has(pid) && sm !== "-") gpuPercent += Number(sm);
  }
  const sensor = readdirSync("/sys/class/hwmon").find(
    (name) => read(`/sys/class/hwmon/${name}/name`) === "k10temp",
  );
  return {
    values: {
      cpuC: number(`/sys/class/hwmon/${sensor}/temp1_input`) / 1000,
      gpuThrottled: reasons.length !== 2 || reasons.some((value) => value !== "Not Active"),
      gpuPercent,
    },
  };
}

export function hostSampler(group) {
  let previous;
  const hz = Number(execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }));
  return () => {
    const sample = processes(group);
    const time = performance.now();
    const seconds = previous ? (time - previous.time) / 1000 : 0;
    const { clients, values } = intelHost ? intel(sample, previous, seconds) : nvidia(sample.own);
    const cpuCores = previous ? delta(sample.others, previous.others) / seconds / hz : 0;
    previous = { time, others: sample.others, clients };
    return { ...values, cpuCores, competitors: sample.competitors };
  };
}

export function checkHostSamples(samples) {
  if (!(samples?.length >= 2)) throw new Error("missing host telemetry");
  for (const sample of samples) {
    checkHostSample(sample, samples[0].thermalEvents);
  }
}

function checkHostSample(sample, initialEvents) {
  if (sample.error) throw new Error(sample.error);
  const { cpuC, cpuCores, gpuPercent, gpuThrottled, thermalEvents, competitors } = sample;
  if (
    ![cpuC, cpuCores, gpuPercent].every(Number.isFinite) ||
    cpuC <= 0 ||
    cpuCores < 0 ||
    gpuPercent < 0
  )
    throw new Error("invalid host telemetry");
  if (
    cpuC >= (intelHost ? 97 : 90) ||
    gpuThrottled !== false ||
    thermalEvents !== initialEvents ||
    (intelHost && !Number.isInteger(thermalEvents))
  )
    throw new Error(`thermal limit: ${JSON.stringify(sample)}`);
  if (competitors?.length !== 0 || cpuCores >= 2 || gpuPercent >= 10)
    throw new Error(`competing workload: ${JSON.stringify(sample)}`);
}

// No browser exists during the quiet hold. Check all processes, including the
// first observation, and compare subsequent throttle and usage deltas.
export function quietHostCheck() {
  const sample = hostSampler();
  let previous;
  return () => {
    const current = sample();
    const initial = previous?.thermalEvents ?? current.thermalEvents;
    previous = current;
    checkHostSample(current, initial);
  };
}
