// The page that a HUD test really ran on. TN_UI_WPE=1 asks for the fast page (WPE WebKit), TN_UI_WPE=0 for the
// WebKitGTK page, and TN_UI_PAGE_ENGINE names the one that the player must choose by itself. The player falls back when
// a library is missing, so a test that does not look passes on the other page.
import assert from "node:assert/strict";

export function assertPage(log) {
  const wanted = process.env.TN_UI_PAGE_ENGINE ?? { 0: "webkitgtk", 1: "wpe" }[process.env.TN_UI_WPE];
  const engine = /TN_UI_PAGE:\{"engine":"(\w+)"/u.exec(log)?.[1];
  assert(engine, `the player does not say which page it runs:\n${log.slice(-1500)}`);
  if (wanted) assert.equal(engine, wanted, `another page than ${wanted} ran:\n${log.slice(-1500)}`);
  console.log(`page: ${engine}`);
}
