/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { ExtensionTestCommon } = ChromeUtils.importESModule(
  "resource://testing-common/ExtensionTestCommon.sys.mjs"
);

const { panel } = PopupNotifications;

function isSidebarHidden() {
  const titlebar = document.getElementById("titlebar");
  return getComputedStyle(titlebar).visibility === "hidden";
}

async function closePrompt() {
  const hidden = BrowserTestUtils.waitForEvent(panel, "popuphidden");
  panel.firstElementChild.secondaryButton.click();
  await hidden;
  await TestUtils.waitForCondition(
    isSidebarHidden,
    "The sidebar hides again after the prompt"
  );
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["zen.view.use-single-toolbar", true],
      ["extensions.install.requireSecureOrigin", false],
    ],
  });
  gZenCompactModeManager.preference = true;
  await TestUtils.waitForCondition(
    () =>
      gZenCompactModeManager.preference &&
      !document.documentElement.hasAttribute("zen-compact-animating"),
    "Compact mode is on"
  );
  registerCleanupFunction(async () => {
    gZenCompactModeManager.preference = false;
    await TestUtils.waitForCondition(
      () =>
        !gZenCompactModeManager.preference &&
        !document.documentElement.hasAttribute("zen-compact-animating"),
      "Compact mode is off again"
    );
  });
});

add_task(async function test_addon_prompt_opens_in_the_hidden_sidebar() {
  await BrowserTestUtils.withNewTab("https://example.com/", async browser => {
    const file = ExtensionTestCommon.generateXPI({
      manifest: {
        browser_specific_settings: { gecko: { id: "prompt@tests.zen" } },
      },
    });
    registerCleanupFunction(() => file.remove(false));
    const install = await AddonManager.getInstallForFile(
      file,
      "application/x-xpinstall"
    );
    await TestUtils.waitForCondition(isSidebarHidden, "The sidebar is hidden");

    const shown = BrowserTestUtils.waitForEvent(panel, "popupshown");
    AddonManager.installAddonFromWebpage(
      "application/x-xpinstall",
      browser,
      browser.contentPrincipal,
      install
    );
    await shown;
    ok(!isSidebarHidden(), "The sidebar opens with the prompt");
    await Promise.all(gNavToolbox.getAnimations().map(a => a.finished));
    const anchor = panel.anchorNode;
    is(
      anchor.id,
      gUnifiedExtensions.getPopupAnchorID(browser, window),
      "The prompt belongs to the add-on button"
    );
    Assert.less(
      Math.abs(
        panel.getBoundingClientRect().left - anchor.getBoundingClientRect().left
      ),
      20,
      "The prompt opens at the button"
    );
    await closePrompt();
  });
});

add_task(async function test_prompt_in_a_background_window() {
  await BrowserTestUtils.withNewTab("https://example.com/", async browser => {
    await TestUtils.waitForCondition(isSidebarHidden, "The sidebar is hidden");
    const otherWindow = await BrowserTestUtils.openNewBrowserWindow({
      private: true,
    });

    const added = TestUtils.topicObserved("PopupNotifications-backgroundShow");
    await SpecialPowers.spawn(browser, [], () => {
      content.navigator.geolocation.getCurrentPosition(
        () => {},
        () => {}
      );
    });
    await added;
    is(panel.state, "closed", "The prompt waits until the window is in front");
    ok(isSidebarHidden(), "The sidebar stays hidden");

    const shown = BrowserTestUtils.waitForEvent(panel, "popupshown");
    await BrowserTestUtils.closeWindow(otherWindow);
    await SimpleTest.promiseFocus(window);
    await shown;
    ok(!isSidebarHidden(), "The sidebar opens with the prompt");
    await closePrompt();
  });
});
