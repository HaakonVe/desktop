/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Going to or from "opacity: 0" restyles everything inside an element, so the
// sidebar should only leave it once, when a new window fades in.
add_task(async function test_sidebar_stays_transparent_until_the_fade() {
  await SpecialPowers.pushPrefEnv({ set: [["zen.watermark.enabled", true]] });

  const win = OpenBrowserWindow();
  await BrowserTestUtils.waitForEvent(win, "load");
  const root = win.document.documentElement;
  ok(
    root.hasAttribute("zen-before-loaded"),
    "The window should still be loading"
  );

  await BrowserTestUtils.waitForMutationCondition(
    root,
    { attributes: true, attributeFilter: ["zen-before-loaded"] },
    () => !root.hasAttribute("zen-before-loaded")
  );
  is(
    win.getComputedStyle(win.gNavToolbox).opacity,
    "0",
    "The sidebar should still be transparent when the fade starts"
  );

  await TestUtils.waitForCondition(
    () => !win.gNavToolbox.style.opacity,
    "Waiting for the fade to finish"
  );
  is(
    win.getComputedStyle(win.gNavToolbox).opacity,
    "1",
    "The sidebar should be visible after the fade"
  );

  await BrowserTestUtils.closeWindow(win);
  await SpecialPowers.popPrefEnv();
});
