/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

function slides(space) {
  return gZenWorkspaces
    .workspaceElement(space.uuid)
    .getAnimations()
    .filter(animation =>
      animation.effect.getKeyframes().some(keyframe => "transform" in keyframe)
    );
}

function transformOf(space) {
  return gZenWorkspaces.workspaceElement(space.uuid).style.transform;
}

add_task(async function test_space_switch_slides_with_native_animations() {
  await gZenWorkspaces.promiseInitialized;
  await SpecialPowers.pushPrefEnv({
    set: [["zen.workspaces.switch-animation-duration", 2000]],
  });
  const [first] = gZenWorkspaces.getWorkspaces();
  const second = await gZenWorkspaces.createAndSaveWorkspace("Slide test");
  try {
    await gZenWorkspaces.changeWorkspace(first);

    const switched = gZenWorkspaces.changeWorkspace(second);
    await TestUtils.waitForCondition(
      () => slides(first).length && slides(second).length,
      "Both spaces slide with Element.animate"
    );
    gZenWorkspaces.finishSwitchAnimations();
    await switched;

    Assert.equal(
      gZenWorkspaces.activeWorkspace,
      second.uuid,
      "The switch lands on the new space"
    );
    Assert.equal(transformOf(first), "translateX(-100%)", "Old space is out");
    Assert.equal(transformOf(second), "translateX(0%)", "New space is in");
    Assert.equal(
      slides(first).length + slides(second).length,
      0,
      "No slide is left running"
    );
  } finally {
    await gZenWorkspaces.changeWorkspace(first);
    await gZenWorkspaces.removeWorkspace(second.uuid);
    await SpecialPowers.popPrefEnv();
  }
});
