/**
 * The compiler option naming the CPU level of a player. Scriptw's own default is the 2003 x86-64 baseline, which has no
 * rounding instruction: each `Math.floor` becomes a library call that spills every live float (4x slower than V8, which
 * reads the CPU at run time). x86-64-v2 adds it, and Windows 11 needs the same level. `context.c` refuses an older CPU.
 */
export const targetCpu = (arch = process.arch) =>
  arch === "x64" ? { targetCpu: "x86-64-v2" } : {};
