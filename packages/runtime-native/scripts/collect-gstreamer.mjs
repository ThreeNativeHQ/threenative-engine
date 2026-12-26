#!/usr/bin/env node
// Collects the GStreamer plugins a Linux desktop package carries for its page's video and audio into
// `<out>/gstreamer-1.0/`, with the licences. Every one is LGPL-2.1-or-later (libvpx is BSD) and none
// holds a patented codec: H.264 and AAC stay with the system. Run it where the release builds: a
// plugin loads on its own GStreamer minor version or a newer one, never an older one.
//   node scripts/collect-gstreamer.mjs <out> [plugin directory]
//   node scripts/collect-gstreamer.mjs <out> --ubuntu   takes them from Ubuntu's archive, installs nothing
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as zlib from "node:zlib";

/** MP4, WebM, Ogg and MP3 in; VP8/VP9, Vorbis, Opus and MP3 decoded; the graphs WebKit builds; a sink. */
export const GSTREAMER_PLUGINS = Object.freeze([
  "audiofx", "audioparsers", "autodetect", "deinterlace", "id3demux", "interleave", "isomp4",
  "matroska", "mpg123", "ogg", "opus", "pulseaudio", "videofilter", "vorbis", "vpx",
]);
// The libraries whose name changes between distributions, so the system's cannot be counted on.
const LIBRARIES = /lib(?:vpx|mpg123)\.so\.\d+/u;
// The package's folder comes before the system's, so under its own name an older copy would replace the
// system's library and stop the system's plugins that need the newer one, such as H.264 (gst-libav).
const ownName = (library) => library.replace(/^lib/u, "tn_");
/** An ELF file that names `library` with the package's own name. The name keeps its length, so no offset moves. */
function renamed(contents, library, file) {
  const text = contents.toString("latin1").replaceAll(`\0${library}\0`, `\0${ownName(library)}\0`);
  // A linker may keep the name as the end of a longer one. Then the file would load the system's library again.
  if (text.includes(`${library}\0`)) throw new Error(`TN_GSTREAMER_RENAME_FAILED: ${file} still names ${library}`);
  return Buffer.from(text, "latin1");
}
// The Debian packages those files come from, for the notices.
const PACKAGES = ["gstreamer1.0-plugins-base", "gstreamer1.0-plugins-good", "libvpx", "libmpg123"];

// The same Ubuntu release that builds the published archive. The snapshot service keeps each file.
export const UBUNTU_PACKAGES = Object.freeze({
  "pool/main/g/gst-plugins-base1.0/gstreamer1.0-plugins-base_1.24.2-1ubuntu0.7_amd64.deb": "d0246839f55cf4e0e0fe83065507ab86eb3ccea48f03b45a22266e08e426be80",
  "pool/main/g/gst-plugins-good1.0/gstreamer1.0-plugins-good_1.24.2-1ubuntu1.8_amd64.deb": "dd20dbc6143df81b4d335fb7247e2b82f03bf6ef49d5c61cd111d784ee450fd3",
  "pool/main/libv/libvpx/libvpx9_1.14.0-1ubuntu2.3_amd64.deb": "a8555944c01f7308f3436b6f109328ebe680969e72066eab0a1f4c82a95e1740",
  "pool/main/m/mpg123/libmpg123-0t64_1.32.5-1ubuntu1.1_amd64.deb": "bbe32128e3358f141f9f58ef6e76a7bef3e07d09165203665d30fdc27372b418",
  // The text of LGPL-2.1.
  "pool/main/b/base-files/base-files_13ubuntu10.5_amd64.deb": "87e8c41e62f61625fb78a982d0bc0a70f40ef8375bc313b154914d1b3759c823",
});
const UBUNTU_ARCHIVE = "https://snapshot.ubuntu.com/ubuntu/20261201T000000Z/";

/** The file tree of a Debian package: an `ar` archive whose `data.tar.zst` holds the files. */
function unpackDebian(contents, root) {
  for (let at = 8; at < contents.length;) {
    const name = contents.toString("latin1", at, at + 16).trim().replace(/\/$/u, "");
    const size = Number(contents.toString("latin1", at + 48, at + 58));
    if (name === "data.tar.zst") {
      execFileSync("tar", ["-xf", "-", "-C", root], { input: zlib.zstdDecompressSync(contents.subarray(at + 60, at + 60 + size)) });
      return;
    }
    at += 60 + size + (size % 2);
  }
  throw new Error("TN_GSTREAMER_PACKAGE_INVALID: no data.tar.zst");
}

/** Collects the plugins from Ubuntu's archive, each file verified by its checksum: for a system without them. */
export async function downloadGstreamer(output, { request = fetch, packages = UBUNTU_PACKAGES } = {}) {
  const root = mkdtempSync(join(tmpdir(), "tn-gstreamer-ubuntu-"));
  try {
    await Promise.all(Object.entries(packages).map(async ([file, checksum]) => {
      const response = await request(UBUNTU_ARCHIVE + file, { signal: AbortSignal.timeout(120_000) });
      if (!response.ok) throw new Error(`TN_GSTREAMER_DOWNLOAD_FAILED: ${response.status} ${file}`);
      const contents = Buffer.from(await response.arrayBuffer());
      if (createHash("sha256").update(contents).digest("hex") !== checksum)
        throw new Error(`TN_GSTREAMER_CHECKSUM_MISMATCH: ${file}`);
      unpackDebian(contents, root);
    }));
    return collectGstreamer(output, join(root, "usr/lib/x86_64-linux-gnu/gstreamer-1.0"), root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export function collectGstreamer(output, source, root = "/") {
  const from = source
    ?? execFileSync("pkg-config", ["--variable=pluginsdir", "gstreamer-1.0"], { encoding: "utf8" }).trim();
  // Packages that are unpacked beside the system bring their own libraries and notices.
  const unpacked = root !== "/";
  const env = unpacked ? { ...process.env, LD_LIBRARY_PATH: join(root, "usr/lib/x86_64-linux-gnu") } : process.env;
  const out = join(resolve(output), "gstreamer-1.0");
  mkdirSync(out, { recursive: true });
  for (const name of GSTREAMER_PLUGINS) {
    const file = join(from, `libgst${name}.so`);
    if (!existsSync(file)) throw new Error(`TN_GSTREAMER_PLUGIN_ABSENT: ${file}`);
    let plugin = readFileSync(file);
    for (const line of execFileSync("ldd", [file], { encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"] }).split("\n")) {
      const [, library, path] = /^\s*(\S+) => (\/\S+)/u.exec(line) ?? [];
      if (!library || !LIBRARIES.test(library)) continue;
      plugin = renamed(plugin, library, basename(file));
      writeFileSync(join(out, ownName(library)), renamed(readFileSync(path), library, library));
    }
    writeFileSync(join(out, basename(file)), plugin);
  }
  const notices = [
    "The GStreamer plugins here are LGPL-2.1-or-later and load as separate files: replace any of them.",
    "The only change: the files name libvpx and libmpg123 as tn_vpx and tn_mpg123, so that they do not replace the system's.",
    "libvpx is BSD-3-Clause and libmpg123 is LGPL-2.1. Source: the source packages of the versions below, from the distribution that built them.",
  ];
  const documents = join(root, "usr/share/doc");
  for (const name of PACKAGES) {
    let found = name;
    if (unpacked) {
      const file = Object.keys(UBUNTU_PACKAGES).map((path) => basename(path, "_amd64.deb")).find((entry) => entry.startsWith(name));
      notices.push(`Ubuntu ${file.replace("_", " ")}`);
      found = file.split("_")[0];
    } else try {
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
  const lgpl = join(root, "usr/share/common-licenses/LGPL-2.1");
  if (existsSync(lgpl)) notices.push(`\n===== LGPL-2.1 =====\n${readFileSync(lgpl, "utf8")}`);
  writeFileSync(join(out, "NOTICE.txt"), `${notices.join("\n")}\n`);
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [output, source] = process.argv.slice(2);
  if (!output) throw new Error("Usage: collect-gstreamer.mjs <out> [plugin directory | --ubuntu]");
  console.log(source === "--ubuntu" ? await downloadGstreamer(output) : collectGstreamer(output, source));
}
