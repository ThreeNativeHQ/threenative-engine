// The WPE WebKit that a Linux desktop package carries in `wpe/` beside its `ui/`, so that the web HUD is the fast one
// on a system without WPE WebKit. `scripts/wpe/build.sh` makes the archive once for each WebKit version.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const WPE_WEBKIT = Object.freeze({
  version: "2.54.5-1",
  url: "https://github.com/ThreeNativeHQ/threenative-engine/releases/download/wpe-webkit-2.54.5-1/threenative-wpe-webkit-2.54.5-1-linux-x64.tar.gz",
  sha256: "",
});

/**
 * The directory to copy as `wpe/`: `THREENATIVE_WPE_WEBKIT`, an engine checkout's `build/wpe`, or the pinned archive,
 * downloaded once into the user's cache. An archive with another checksum is refused. `THREENATIVE_WPE_WEBKIT=none`
 * leaves it out of the package.
 */
export async function carriedWebkit({ request = fetch, webkit = WPE_WEBKIT, cache = join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "threenative") } = {}) {
  if (process.env.THREENATIVE_WPE_WEBKIT) return process.env.THREENATIVE_WPE_WEBKIT;
  const built = fileURLToPath(new URL("../build/wpe", import.meta.url));
  if (existsSync(built)) return built;
  if (process.arch !== "x64") throw new Error(`No WPE WebKit is built for Linux ${process.arch}.`);
  const kept = join(cache, `wpe-webkit-${webkit.version}-${webkit.sha256.slice(0, 12)}`);
  if (existsSync(kept)) return join(kept, "wpe");
  const response = await request(webkit.url, { signal: AbortSignal.timeout(600_000) });
  if (!response.ok) throw new Error(`TN_WPE_DOWNLOAD_FAILED: ${response.status} ${webkit.url}`);
  const contents = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(contents).digest("hex") !== webkit.sha256) throw new Error(`TN_WPE_CHECKSUM_MISMATCH: ${webkit.url}`);
  mkdirSync(cache, { recursive: true });
  // Unpacked beside its final name and then renamed, so a build that is stopped leaves no half copy under it.
  const staging = mkdtempSync(join(cache, "wpe-webkit-"));
  try {
    execFileSync("tar", ["-xzf", "-", "-C", staging], { input: contents });
    if (!existsSync(join(staging, "wpe/lib/libWPEWebKit-2.0.so.1"))) throw new Error(`TN_WPE_ARCHIVE_INVALID: ${webkit.url}`);
    if (!existsSync(kept)) renameSync(staging, kept);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return join(kept, "wpe");
}
