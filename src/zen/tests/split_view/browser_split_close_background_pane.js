/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

function countSplitters() {
  return document.querySelectorAll(
    "#zen-splitview-overlay > .zen-split-view-splitter"
  ).length;
}

async function addTabs(count) {
  const tabs = [];
  for (let i = 0; i < count; i++) {
    tabs.push(await addTabTo(gBrowser, getUrlForNthTab(i + 1)));
  }
  return tabs;
}

function removeTabs(tabs) {
  for (const tab of tabs) {
    if (tab.isConnected) {
      BrowserTestUtils.removeTab(tab);
    }
  }
}

function checkShownPanes(tabs, message) {
  const insets = tabs.map(
    tab => tab.linkedBrowser.closest(".browserSidebarContainer").style.inset
  );
  Assert.equal(
    gBrowser.tabpanels.querySelectorAll('[zen-split="true"]').length,
    tabs.length,
    `${message}: every remaining pane is shown`
  );
  ok(
    insets.every(inset => inset),
    `${message}: every remaining pane has a position`
  );
  Assert.equal(
    new Set(insets).size,
    tabs.length,
    `${message}: no two panes share a position`
  );
  Assert.equal(
    countSplitters(),
    tabs.length - 1,
    `${message}: there is a splitter between the panes`
  );
}

add_task(async function test_remove_pane_of_a_split_never_shown() {
  const originalTab = gBrowser.selectedTab;
  for (const mode of ["close", "unsplit"]) {
    const tabs = await addTabs(3);
    gZenViewSplitter.splitTabs(tabs, "grid", -1);
    Assert.equal(gBrowser.selectedTab, originalTab, "The split is not shown");

    const [removed, ...remaining] = tabs;
    if (mode === "close") {
      BrowserTestUtils.removeTab(removed);
    } else {
      gZenViewSplitter.removeTabFromGroup(removed);
      ok(!removed.group, "The tab left the split");
    }

    gBrowser.selectedTab = remaining[0];
    checkShownPanes(remaining, mode);

    gBrowser.selectedTab = originalTab;
    removeTabs(tabs);
  }
});

add_task(async function test_close_pane_of_a_split_in_the_background() {
  const originalTab = gBrowser.selectedTab;
  const background = await addTabs(3);
  await createSplitView(background);
  const shown = await addTabs(2);
  await createSplitView(shown);
  checkShownPanes(shown, "before closing");

  BrowserTestUtils.removeTab(background[0]);
  checkShownPanes(shown, "after closing a pane of the other split");

  gBrowser.selectedTab = background[1];
  checkShownPanes(background.slice(1), "after showing the other split");

  gBrowser.selectedTab = originalTab;
  removeTabs([...background, ...shown]);
});
