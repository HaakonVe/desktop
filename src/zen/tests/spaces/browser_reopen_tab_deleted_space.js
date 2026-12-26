/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { SessionWindowUI } = ChromeUtils.importESModule(
  "moz-src:///browser/components/sessionstore/SessionWindowUI.sys.mjs"
);

async function openTabInNewSpace() {
  await gZenWorkspaces.promiseInitialized;
  const { uuid } = await gZenWorkspaces.createAndSaveWorkspace("New space");
  const tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    "https://example.com/"
  );
  await TabStateFlusher.flush(tab.linkedBrowser);
  Assert.equal(tab.getAttribute("zen-workspace-id"), uuid, "The tab is in it");
  return { uuid, tab };
}

function assertReopenedInActiveSpace(tab, win = window) {
  Assert.equal(
    tab.getAttribute("zen-workspace-id"),
    win.gZenWorkspaces.activeWorkspace,
    "The tab is reopened in the space the window shows"
  );
  Assert.equal(win.gBrowser.selectedTab, tab, "The reopened tab is selected");
}

add_task(async function test_reopen_group_of_deleted_space() {
  const { uuid, tab } = await openTabInNewSpace();
  gBrowser.addTabGroup([tab], { insertBefore: tab, label: "Group" });
  await gZenWorkspaces.removeWorkspace(uuid);

  const reopened = SessionWindowUI.undoCloseTab(window);
  Assert.ok(reopened.group, "The tab is reopened in its group");
  assertReopenedInActiveSpace(reopened);
  await gBrowser.removeTabGroup(reopened.group);
});

add_task(async function test_reopen_tab_in_window_without_its_space() {
  const { uuid, tab } = await openTabInNewSpace();
  await promiseRemoveTabAndSessionState(tab);
  const win = OpenBrowserWindow({ zenSyncedWindow: false });
  await BrowserTestUtils.waitForEvent(win, "load");
  await win.gZenWorkspaces.promiseInitialized;

  assertReopenedInActiveSpace(ss.undoCloseTab(window, 0, win), win);
  await BrowserTestUtils.closeWindow(win);
  await gZenWorkspaces.removeWorkspace(uuid);
});

add_task(async function test_reopen_tab_of_deleted_space() {
  const { uuid } = await openTabInNewSpace();
  await gZenWorkspaces.removeWorkspace(uuid);

  const reopened = SessionWindowUI.undoCloseTab(window);
  assertReopenedInActiveSpace(reopened);
  BrowserTestUtils.removeTab(reopened);
});
