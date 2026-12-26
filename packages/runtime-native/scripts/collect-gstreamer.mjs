#!/usr/bin/env node
// Collects the GStreamer plugins a Linux desktop package carries for its page's video and audio into
// `<out>/gstreamer-1.0/`, with the licences. Every one is LGPL-2.1-or-later (libvpx is BSD) and none
// holds a patented codec: H.264 and AAC stay with the system. Run it where the release builds: a
// plugin loads on its own GStreamer minor version or a newer one, never an older one.
//   node scripts/collect-gstreamer.mjs <out> [plugin directory]
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** MP4, WebM, Ogg and MP3 in; VP8/VP9, Vorbis, Opus and MP3 decoded; the graphs WebKit builds; a sink. */
export const GSTREAMER_PLUGINS = Object.freeze([
  "audiofx", "audioparsers", "autodetect", "deinterlace", "id3demux", "interleave", "isomp4",
  "matroska", "mpg123", "ogg", "opus", "pulseaudio", "videofilter", "vorbis", "vpx",
]);
// The libraries whose name changes between distributions, so the system's cannot be counted on.
const LIBRARIES = /lib(?:vpx|mpg123)\.so\.\d+/u;
// The Debian packages those files come from, for the notices.
const PACKAGES = ["gstreamer1.0-plugins-base", "gstreamer1.0-plugins-good", "libvpx", "libmpg123"];

export function collectGstreamer(output, source) {
  const from = source
    ?? execFileSync("pkg-config", ["--variable=pluginsdir", "gstreamer-1.0"], { encoding: "utf8" }).trim();
  const out = join(resolve(output), "gstreamer-1.0");
  mkdirSync(out, { recursive: true });
  for (const name of GSTREAMER_PLUGINS) {
    const file = join(from, `libgst${name}.so`);
    if (!existsSync(file)) throw new Error(`TN_GSTREAMER_PLUGIN_ABSENT: ${file}`);
    copyFileSync(file, join(out, basename(file)));
    for (const line of execFileSync("ldd", [file], { encoding: "utf8" }).split("\n")) {
      const [, library, path] = /^\s*(\S+) => (\/\S+)/u.exec(line) ?? [];
      if (library && LIBRARIES.test(library)) copyFileSync(realpathSync(path), join(out, library));
    }
  }
  const notices = [
    "The GStreamer plugins here are LGPL-2.1-or-later, unmodified, and load as separate files: replace any of them.",
    "libvpx is BSD-3-Clause and libmpg123 is LGPL-2.1. Source: the source packages of the versions below, from the distribution that built them.",
  ];
  const documents = "/usr/share/doc";
  for (const name of PACKAGES) {
    let found = name;
    try {
      const listed = execFileSync("dpkg-query", ["-W", "-f", "${Package} ${source:Package} ${Version}\\n", `${name}*`], { encoding: "utf8" });
      notices.push(listed.trim());
      // Ubuntu lists the uninstalled libmpg123-0 before libmpg123-0t64, which owns the notice.
      found = listed.split("\n").map((line) => line.split(" ")[0])
        .find((pkg) => pkg && existsSync(join(documents, pkg, "copyright"))) ?? name;
    } catch {
      notices.push(`${name}: version unknown (not a dpkg system)`);
    }
    const copyright = join(documents, found, "copyright");
    if (existsSync(copyright)) notices.push(`\n===== ${found} =====\n${readFileSync(copyright, "utf8")}`);
  }
  const lgpl = "/usr/share/common-licenses/LGPL-2.1";
  if (existsSync(lgpl)) notices.push(`\n===== LGPL-2.1 =====\n${readFileSync(lgpl, "utf8")}`);
  writeFileSync(join(out, "NOTICE.txt"), `${notices.join("\n")}\n`);
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [output, source] = process.argv.slice(2);
  if (!output) throw new Error("Usage: collect-gstreamer.mjs <out> [plugin directory]");
  console.log(collectGstreamer(output, source));
}
