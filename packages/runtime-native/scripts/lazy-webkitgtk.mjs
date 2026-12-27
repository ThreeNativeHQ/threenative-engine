// WebKitGTK and libsoup are not on every Linux system (KDE has neither), and a program that links them does not start
// there. So the player defines each of their functions that the UI overlay calls as a jump through a table, and
// `native/ui-overlay/src/lazy.rs` fills the table when a page needs it.
//
//   node scripts/lazy-webkitgtk.mjs <libthreenative_ui_overlay.a> <out.c>
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const [library, output] = process.argv.slice(2);
if (!library || !output) throw new Error("Usage: lazy-webkitgtk.mjs <libthreenative_ui_overlay.a> <out.c>");
const listed = execFileSync("nm", ["-u", library], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] });
const names = [...new Set(listed.match(/\b(?:webkit|jsc|soup)_\w+$/gm))].sort();
if (names.length === 0) throw new Error(`${library} calls no function of WebKitGTK: is it the Linux UI overlay?`);

const asm = (lines) => `__asm__(${lines.map((line) => `\n  ${JSON.stringify(`${line}\n`)}`).join("")});\n`;
const jumps = (jump) => asm([".text", ...names.flatMap((name, at) => [`.globl ${name}`, `.type ${name}, %function`, `${name}:`, ...jump(8 * at)])]);
writeFileSync(
  output,
  `/* Made by scripts/lazy-webkitgtk.mjs. */
const char* const tn_ui_lazy_names[] = {${names.map((name) => `"${name}"`).join(", ")}, 0};
void* tn_ui_lazy_slots[${names.length}];
#if defined(__x86_64__)
${jumps((at) => ["endbr64", `jmp *tn_ui_lazy_slots+${at}(%rip)`])}#elif defined(__aarch64__)
${jumps((at) => ["bti c", `adrp x16, tn_ui_lazy_slots+${at}`, `ldr x16, [x16, :lo12:tn_ui_lazy_slots+${at}]`, "br x16"])}#else
#error "The UI overlay's jumps exist for x86-64 and arm64."
#endif
`,
);
