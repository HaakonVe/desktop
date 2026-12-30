/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { ZenSessionStore } = ChromeUtils.importESModule(
  "resource:///modules/zen/ZenSessionManager.sys.mjs"
);

const TEST_ROOT = "https://example.com/reopen-closed-window/";

async function openWindowWithAPage(url) {
  const win = await BrowserTestUtils.openNewBrowserWindow();
  await win.gZenWorkspaces.promiseInitialized;
  const browser = win.gBrowser.selectedBrowser;
  BrowserTestUtils.startLoadingURIString(browser, url);
  await BrowserTestUtils.browserLoaded(browser);
  return win;
}

async function reopenLastClosedWindow() {
  const win = SessionStore.undoCloseWindow(0);
  await BrowserTestUtils.waitForEvent(win, "SSWindowRestored");
  await win.gZenWorkspaces.promiseInitialized;
  return win;
}

add_task(async function test_reopenedWindowHasTheCurrentTabs() {
  const closedLater = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_ROOT + "closed-later"
  );
  const closedLaterId = closedLater.id;

  const win = await openWindowWithAPage(TEST_ROOT + "other-window");
  Assert.ok(
    gZenWindowSync.getItemFromWindow(win, closedLaterId),
    "Both windows have the tab before one of them is closed"
  );
  await BrowserTestUtils.closeWindow(win);

  const added = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_ROOT + "added"
  );
  gBrowser.pinTab(added);
  BrowserTestUtils.removeTab(closedLater);

  const reopened = await reopenLastClosedWindow();
  const copy = gZenWindowSync.getItemFromWindow(reopened, added.id);
  Assert.ok(copy?.pinned, "The tab pinned in the meantime is there");
  await TestUtils.waitForCondition(
    () => copy.label === added.label,
    "It has the title of its page"
  );
  Assert.ok(
    !gZenWindowSync.getItemFromWindow(reopened, closedLaterId),
    "The tab closed in the meantime does not come back"
  );

  ZenSessionStore.saveState(SessionStore.getWindowState(reopened), true);
  Assert.ok(
    ZenSessionStore.getSidebarData().tabs.some(
      tab => tab.zenSyncId === added.id
    ),
    "The pinned tab stays in the saved session"
  );
  await BrowserTestUtils.closeWindow(reopened);
});

add_task(async function test_reopenedWindowWithoutItsSpace() {
  const space = await gZenWorkspaces.createAndSaveWorkspace("Deleted later");
  const win = await openWindowWithAPage(TEST_ROOT + "deleted-space");
  await win.gZenWorkspaces.changeWorkspaceWithID(space.uuid);
  await BrowserTestUtils.closeWindow(win);
  await gZenWorkspaces.removeWorkspace(space.uuid);

  const reopened = await reopenLastClosedWindow();
  Assert.deepEqual(
    reopened.gZenWorkspaces.getWorkspaces().map(({ uuid }) => uuid),
    gZenWorkspaces.getWorkspaces().map(({ uuid }) => uuid),
    "The deleted space does not come back"
  );
  Assert.ok(
    reopened.gZenWorkspaces.getActiveWorkspace(),
    "The window shows a space that still exists"
  );
  await BrowserTestUtils.closeWindow(reopened);
});
