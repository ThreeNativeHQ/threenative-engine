/**
 * The `threenative-playtest` executable. `validate` answers from the scenario parser alone, before
 * Playwright loads (about 400 ms of a cold start); every other command runs the full CLI.
 */
const argv = process.argv.slice(2);
if (argv[0] === "validate" && !argv.includes("--help")) {
  const { validateCommand } = await import("./validate.js");
  process.exitCode = await validateCommand(argv.slice(1));
} else {
  // A computed specifier keeps the bundler from inlining the full CLI and its Playwright import.
  const full = "./cli.js";
  const { flushStdout, main } = (await import(full)) as typeof import("./cli.js");
  const code = await main(argv);
  // Same exit discipline as cli.js run directly: drain the report, then exit over any stuck handle.
  await flushStdout();
  process.exit(code);
}
