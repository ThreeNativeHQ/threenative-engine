import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { provideDisplay } from "../../playtest/src/runner/captureEnvironment.js";

if (process.platform !== "linux") {
  throw new Error("TN_UI_INPUT_HOST_REQUIRED: this check exercises the Linux WebKitGTK backend.");
}

// Own the display: the fixture installs two keyboard layouts and must not change the user's.
const display = await provideDisplay({
  env: { ...process.env, DISPLAY: undefined, TN_PLAYTEST_HOST_DISPLAY: "0" },
});
const cwd = fileURLToPath(new URL("..", import.meta.url));
async function run(command: string, args: string[], prints = ""): Promise<void> {
  const child = spawn(command, args, {
    cwd,
    env: display.env,
    stdio: ["inherit", "pipe", "inherit"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
    process.stdout.write(chunk);
  });
  const timeout = setTimeout(() => child.kill("SIGKILL"), 60_000);
  try {
    await new Promise<void>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => {
        if (code !== 0) reject(new Error(`${command} exited ${code}`));
        else if (!output.includes(prints))
          reject(new Error(`no "${prints}" from ${args.join(" ")}`));
        else resolve();
      });
    });
  } finally {
    clearTimeout(timeout);
  }
}

// WPE WebKit is optional for a player, so its page is checked only where the system has it.
const wpe = spawnSync("ldconfig", ["-p"], { encoding: "utf8" }).stdout?.includes(
  "libWPEWebKit-2.0.so.1",
);
if (!wpe) console.log("TN_UI_WPE_NOT_CHECKED: WPE WebKit 2.54 is not installed here.");

try {
  await run("setxkbmap", ["-layout", "us,fr", "-option", ""]);
  // One process each: GTK runs on one thread for the life of a process.
  // Cargo is content with a name that matches no test.
  for (const test of [
    "ordinary_controls_use_native_focus_and_editing",
    "a_page_frame_is_read_as_soon_as_webkit_commits_it",
    "a_page_that_keeps_talking_does_not_hold_the_exit",
    "a_page_is_drawn_only_after_gtk_gave_it_its_size",
    ...(wpe
      ? [
          "a_page_whose_pictures_cannot_be_shared_is_shown_and_does_not_grow",
          "a_css_animation_draws_no_more_than_the_page_clock",
          "a_css_animation_and_a_moving_hud_share_one_picture",
          "a_state_of_the_game_is_in_the_pages_next_picture_at_once",
          "text_is_as_wide_in_both_pages",
          "a_system_without_the_sandbox_keeps_the_webkitgtk_page",
        ]
      : []),
  ])
    await run(
      "cargo",
      [
        "test",
        "--manifest-path",
        "native/ui-overlay/Cargo.toml",
        test,
        "--",
        "--ignored",
        "--nocapture",
      ],
      "test result: ok. 1 passed",
    );
} finally {
  await display.release();
}
