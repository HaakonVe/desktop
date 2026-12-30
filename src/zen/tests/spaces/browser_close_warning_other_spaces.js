/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const tabs = [];

async function getWarningTitle(requestClose) {
  let title = null;
  const observer = subject => {
    title = subject.Dialog.args.title;
    subject.document.getElementById("commonDialog").cancelDialog();
  };
  Services.obs.addObserver(observer, "common-dialog-loaded");
  try {
    await requestClose();
  } finally {
    Services.obs.removeObserver(observer, "common-dialog-loaded");
  }
  return title;
}

function requestQuit() {
  const cancelQuit = Cc["@mozilla.org/supports-PRBool;1"].createInstance(
    Ci.nsISupportsPRBool
  );
  Services.obs.notifyObservers(cancelQuit, "quit-application-requested");
  return cancelQuit.data;
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.tabs.warnOnClose", true],
      ["browser.warnOnQuit", true],
      ["browser.warnOnQuitShortcut", false],
    ],
  });

  const firstSpace = gZenWorkspaces.activeWorkspace;
  const space = await gZenWorkspaces.createAndSaveWorkspace("Other");
  await gZenWorkspaces.changeWorkspace(space);
  for (let i = 0; i < 3; i++) {
    tabs.push(
      await BrowserTestUtils.openNewForegroundTab(
        gBrowser,
        `data:text/html,<title>Other ${i}</title>`,
        true,
        { skipAnimation: true }
      )
    );
  }
  await gZenWorkspaces.changeWorkspaceWithID(firstSpace);

  registerCleanupFunction(async () => {
    for (const tab of tabs) {
      gBrowser.removeTab(tab, { skipAnimation: true });
    }
    await gZenWorkspaces.removeWorkspace(space.uuid);
  });
});

add_task(async function test_quit_warning_counts_tabs_in_other_spaces() {
  const expected = gBrowser.visibleTabs.length + tabs.length;
  const title = await getWarningTitle(requestQuit);
  ok(title?.includes(expected), `"${title}" counts all ${expected} tabs`);
});

add_task(async function test_window_warning_counts_tabs_in_other_spaces() {
  const win = await BrowserTestUtils.openNewBrowserWindow({ private: true });
  const title = await getWarningTitle(() => {
    ok(!warnAboutClosingWindow(), "Closing the window can be cancelled");
  });
  await BrowserTestUtils.closeWindow(win);
  const expected = gBrowser.visibleTabs.length + tabs.length;
  ok(title?.includes(expected), `"${title}" counts all ${expected} tabs`);
});

add_task(async function test_quit_warning_leaves_out_unloaded_tabs() {
  gBrowser.discardBrowser(tabs[0], true);
  ok(tabs[0].hasAttribute("pending"), "The tab is unloaded");
  const expected = gBrowser.visibleTabs.length + tabs.length - 1;
  const title = await getWarningTitle(requestQuit);
  ok(title?.includes(expected), `"${title}" counts ${expected} loaded tabs`);
});
