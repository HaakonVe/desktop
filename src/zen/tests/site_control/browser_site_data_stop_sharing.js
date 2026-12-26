/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { SitePermissions } = ChromeUtils.importESModule(
  "resource:///modules/SitePermissions.sys.mjs"
);

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["media.navigator.permission.disabled", false],
      ["media.navigator.permission.fake", true],
      ["media.navigator.streams.fake", true],
    ],
  });
});

function setPermission(id, state) {
  SitePermissions.setForPrincipal(gBrowser.contentPrincipal, id, state);
}

function permissionState(id) {
  return SitePermissions.getForPrincipal(
    gBrowser.contentPrincipal,
    id,
    gBrowser.selectedBrowser
  ).state;
}

function permissionRows(id) {
  return document.querySelectorAll(
    `#zen-site-data-settings-list [class*="permission-popup-permission-item-${id}"]`
  );
}

function clickRow(id) {
  const [row] = permissionRows(id);
  EventUtils.synthesizeMouseAtCenter(
    row.querySelector(".permission-popup-permission-label-container"),
    {}
  );
  Assert.equal(row.getAttribute("state"), "block", `${id} is shown as blocked`);
}

function startCapture(constraints) {
  return SpecialPowers.spawn(
    gBrowser.selectedBrowser,
    [constraints],
    async options => {
      const { mediaDevices } = content.wrappedJSObject.navigator;
      content.testStream = await mediaDevices.getUserMedia(
        Cu.cloneInto(options, content)
      );
    }
  );
}

async function startCaptureFromPrompt(constraints) {
  const shown = BrowserTestUtils.waitForEvent(
    PopupNotifications.panel,
    "popupshown"
  );
  const started = startCapture(constraints);
  await shown;
  PopupNotifications.panel.firstElementChild.button.click();
  await started;
}

function waitForTracksToEnd() {
  return SpecialPowers.spawn(gBrowser.selectedBrowser, [], () =>
    ContentTaskUtils.waitForCondition(
      () => content.testStream.getTracks().every(t => t.readyState == "ended"),
      "The page doesn't get anything from its devices anymore"
    )
  );
}

async function waitForSharing(ids) {
  await TestUtils.waitForCondition(
    () => {
      const state = gBrowser.selectedBrowser._sharingState?.webRTC;
      return ["camera", "microphone"].every(
        id => !!state?.[id] == ids.includes(id)
      );
    },
    `In use: ${ids.join(", ") || "nothing"}`
  );
}

async function withTestTab(task) {
  await BrowserTestUtils.withNewTab(HTTPS_PAGE, async () => {
    const principal = gBrowser.contentPrincipal;
    try {
      await task();
    } finally {
      await closeSiteDataPanel();
      for (const id of [
        "camera",
        "camera^other",
        "microphone",
        "MediaManagerVideo",
      ]) {
        SitePermissions.removeFromPrincipal(principal, id);
      }
    }
  });
}

add_task(async function test_blocking_stops_a_device_allowed_once() {
  await withTestTab(async () => {
    setPermission("microphone", SitePermissions.BLOCK);
    await startCaptureFromPrompt({ video: true });
    await waitForSharing(["camera"]);

    await openSiteDataPanel();
    Assert.equal(permissionRows("camera").length, 1, "The camera is listed");
    clickRow("camera");

    await waitForSharing([]);
    await waitForTracksToEnd();
    Assert.equal(
      permissionState("camera"),
      SitePermissions.BLOCK,
      "The site is blocked from the camera"
    );
    Assert.equal(
      permissionState("microphone"),
      SitePermissions.BLOCK,
      "The microphone stays blocked"
    );
    Assert.equal(permissionRows("microphone").length, 1, "Its row stays");
    await Assert.rejects(
      startCapture({ video: true }),
      /NotAllowedError/,
      "The site can't turn the camera back on"
    );
  });
});

add_task(async function test_blocking_one_of_two_remembered_devices_in_use() {
  await withTestTab(async () => {
    setPermission("camera", SitePermissions.ALLOW);
    setPermission("camera^other", SitePermissions.ALLOW);
    setPermission("microphone", SitePermissions.ALLOW);
    await startCapture({ audio: true, video: true });
    await waitForSharing(["camera", "microphone"]);

    await openSiteDataPanel();
    clickRow("microphone");

    await waitForSharing([]);
    await waitForTracksToEnd();
    Assert.equal(permissionState("microphone"), SitePermissions.BLOCK);
    Assert.notEqual(permissionState("camera"), SitePermissions.ALLOW);
    Assert.equal(
      permissionRows("camera").length,
      0,
      "The camera is not listed as allowed anymore"
    );
  });
});

add_task(async function test_blocking_a_device_that_is_not_in_use() {
  await withTestTab(async () => {
    setPermission("camera", SitePermissions.ALLOW);
    setPermission("microphone", SitePermissions.ALLOW);
    await startCapture({ audio: true });
    await waitForSharing(["microphone"]);

    await openSiteDataPanel();
    clickRow("camera");

    Assert.equal(permissionState("camera"), SitePermissions.BLOCK);
    Assert.equal(permissionState("microphone"), SitePermissions.ALLOW);
    Assert.equal(permissionRows("microphone").length, 1, "Its row stays");
    await Assert.rejects(startCapture({ video: true }), /NotAllowedError/);
    await waitForSharing(["microphone"]);
  });
});
