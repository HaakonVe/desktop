/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["media.navigator.streams.fake", true],
      ["media.navigator.permission.disabled", true],
      ["media.navigator.permission.fake", true],
      ["privacy.webrtc.hideGlobalIndicator", true],
    ],
  });
  await gZenWorkspaces.promiseInitialized;
});

function sharingCard(win) {
  return win.document.querySelector(
    ".zen-media-card[media-sharing]:not([zen-removing])"
  );
}

function clickMicButton(win) {
  sharingCard(win)
    .querySelector(".zen-media-mute-mic-button")
    .dispatchEvent(new Event("command", { bubbles: true }));
}

function isMicMuted(browser) {
  return SpecialPowers.spawn(
    browser,
    [],
    () => content.wrappedJSObject.stream.getAudioTracks()[0].muted
  );
}

async function startMutedCall() {
  const tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    "https://example.com/"
  );
  await SpecialPowers.spawn(tab.linkedBrowser, [], async () => {
    const win = content.wrappedJSObject;
    win.pc = new win.RTCPeerConnection();
    win.pc.createDataChannel("zen");
    await win.pc.setLocalDescription(await win.pc.createOffer());
  });
  await TestUtils.waitForCondition(
    () =>
      tab.linkedBrowser.browsingContext.currentWindowGlobal.hasActivePeerConnections(),
    "The tab has a peer connection"
  );
  await SpecialPowers.spawn(tab.linkedBrowser, [], async () => {
    const win = content.wrappedJSObject;
    win.stream = await win.navigator.mediaDevices.getUserMedia(
      Cu.cloneInto({ audio: true, video: true }, content)
    );
  });
  await TestUtils.waitForCondition(
    () => sharingCard(window),
    "The call has a card"
  );
  clickMicButton(window);
  await TestUtils.waitForCondition(
    () => isMicMuted(tab.linkedBrowser),
    "The microphone is muted"
  );
  return tab;
}

async function checkMovedCall(tab) {
  const browser = tab.linkedBrowser;
  const win = tab.documentGlobal;
  await TestUtils.waitForCondition(
    () => sharingCard(win),
    "The card moved along with the call"
  );
  if (win !== window) {
    ok(!sharingCard(window), "The first window has no card anymore");
  }
  ok(
    sharingCard(win).hasAttribute("mic-muted"),
    "The card still shows the microphone as muted"
  );

  const updated = BrowserTestUtils.waitForEvent(
    win,
    "TabAttrModified",
    false,
    event => event.target === tab && event.detail.changed.includes("sharing")
  );
  await SpecialPowers.spawn(browser, [], () => {
    content.wrappedJSObject.stream.getVideoTracks()[0].stop();
  });
  await updated;
  ok(await isMicMuted(browser), "Stopping the camera keeps the mic muted");

  clickMicButton(win);
  await TestUtils.waitForCondition(
    async () => !(await isMicMuted(browser)),
    "The card can unmute the microphone"
  );

  await SpecialPowers.spawn(browser, [], () => {
    content.wrappedJSObject.stream.getAudioTracks()[0].stop();
    content.wrappedJSObject.pc.close();
  });
  await TestUtils.waitForCondition(
    () => !sharingCard(win),
    "The card is gone after the call"
  );
}

async function showCallInNewWindow(tab) {
  const { browserId } = tab.linkedBrowser;
  const win = await BrowserTestUtils.openNewBrowserWindow();
  await win.gZenWorkspaces.promiseInitialized;
  const blankTab = win.gBrowser.selectedTab;
  win.gBrowser.selectedTab = gZenWindowSync.getItemFromWindow(win, tab.id);
  BrowserTestUtils.removeTab(blankTab);
  await SimpleTest.promiseFocus(win);
  await TestUtils.waitForCondition(
    () => win.gBrowser.selectedBrowser.browserId === browserId,
    "The call moved to the new window"
  );
  return win;
}

add_task(async function test_call_shown_in_another_synced_window() {
  const tab = await startMutedCall();
  const win = await showCallInNewWindow(tab);
  await checkMovedCall(win.gBrowser.selectedTab);
  await BrowserTestUtils.closeWindow(win);
  BrowserTestUtils.removeTab(tab);
});

add_task(async function test_call_returns_when_its_window_closes() {
  const tab = await startMutedCall();
  const win = await showCallInNewWindow(tab);
  await BrowserTestUtils.closeWindow(win);
  await checkMovedCall(tab);
  BrowserTestUtils.removeTab(tab);
});

add_task(async function test_call_tab_moved_to_a_new_window() {
  const tab = await startMutedCall();
  const win = gBrowser.replaceTabWithWindow(tab);
  await TestUtils.topicObserved(
    "browser-delayed-startup-finished",
    subject => subject === win
  );
  await checkMovedCall(win.gBrowser.selectedTab);
  await BrowserTestUtils.closeWindow(win);
});
