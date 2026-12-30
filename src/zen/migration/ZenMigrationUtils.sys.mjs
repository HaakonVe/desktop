/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";
import { ArcMigrationUtilsClass } from "moz-src:///browser/components/migration/ArcMigrationUtils.sys.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  ContextualIdentityService:
    "moz-src:///toolkit/components/contextualidentity/ContextualIdentityService.sys.mjs",
  PlacesUtils: "resource://gre/modules/PlacesUtils.sys.mjs",
});

XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "gBookmarksAsPinnedFolders",
  "zen.migration.bookmarks-as-pinned-folders",
  true
);

XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "gMaxPinnedTabsPerRoot",
  "zen.migration.bookmarks-as-pinned-folders.max-tabs",
  250
);

XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "gMaxSubfolders",
  "zen.folders.max-subfolders",
  5
);

const kArcDefaultSpaceId = "thebrowser.company.defaultPersonalSpaceID";

const kMaxTreeDepth = 32;
// Range of the space intensity slider, keep in sync with theme-picker.inc.
const kMinSpaceOpacity = AppConstants.platform === "macosx" ? 0.3 : 0.25;
const kMaxSpaceOpacity = 0.8;
// Arc grain styles mapped onto the theme picker's.
const kArcTextures = {
  grain: "grain",
  sand: "sand",
  denim: "denim",
  tweed: "tweed",
};
const kMaxSpaceColors = 3;

const kArcDefaultProfile = "Default";
const kContainerColors = [
  "blue",
  "turquoise",
  "green",
  "yellow",
  "orange",
  "red",
  "pink",
  "purple",
];

function arcSpaceIcon(space) {
  const iconType = space.customInfo?.iconType;
  if (typeof iconType?.emoji_v2 === "string" && iconType.emoji_v2) {
    return iconType.emoji_v2;
  }
  if (Number.isInteger(iconType?.emoji)) {
    try {
      return String.fromCodePoint(iconType.emoji);
    } catch {}
  }
  return undefined;
}

/**
 * @param {object} color An Arc color.
 * @returns {number[]|null} 8-bit `[r, g, b]`, or null for a missing or fully
 *   transparent color.
 */
function arcColor(color) {
  if (!color || typeof color !== "object") {
    return null;
  }
  const channels = [color.red, color.green, color.blue];
  if (!channels.every(value => typeof value === "number")) {
    return null;
  }
  if (typeof color.alpha === "number" && color.alpha <= 0) {
    return null;
  }
  return channels.map(value =>
    Math.round(Math.min(1, Math.max(0, value)) * 255)
  );
}

/**
 * Reads an Arc space's window theme
 *
 * @param {object} space
 * @returns {{colors: number[][], intensity: number|null, noise: number|null, overlay: string|null}}
 *   Up to kMaxSpaceColors `[r, g, b]` colors in 0-255 plus Arc's intensity,
 *   noise factor and grain style when present.
 */
function arcSpaceTheme(space) {
  const result = { colors: [], intensity: null, noise: null, overlay: null };
  const style =
    space.customInfo?.windowTheme?.background?.single?._0?.style?.color?._0;
  if (!style || typeof style !== "object") {
    return result;
  }
  let candidates = [];
  let modifiers;
  if (style.blendedSingleColor) {
    const info = style.blendedSingleColor._0;
    candidates = [info?.color];
    modifiers = info?.modifiers;
  } else if (style.blendedGradient) {
    const info = style.blendedGradient._0;
    candidates = [...(info?.baseColors ?? []), ...(info?.overlayColors ?? [])];
    modifiers = info?.modifiers;
  } else {
    const visit = (node, depth) => {
      if (!node || typeof node !== "object" || depth > kMaxTreeDepth) {
        return;
      }
      if ("red" in node && "green" in node && "blue" in node) {
        candidates.push(node);
        return;
      }
      for (const value of Array.isArray(node) ? node : Object.values(node)) {
        visit(value, depth + 1);
      }
    };
    visit(style, 0);
  }
  const seen = new Set();
  for (const candidate of candidates) {
    const color = arcColor(candidate);
    const key = color?.join(",");
    if (color && !seen.has(key) && result.colors.length < kMaxSpaceColors) {
      seen.add(key);
      result.colors.push(color);
    }
  }
  if (typeof modifiers?.intensityFactor === "number") {
    result.intensity = modifiers.intensityFactor;
  }
  if (typeof modifiers?.noiseFactor === "number") {
    result.noise = modifiers.noiseFactor;
  }
  if (modifiers?.overlay in kArcTextures) {
    result.overlay = modifiers.overlay;
  }
  return result;
}

function colorBrightness([r, g, b]) {
  return Math.round((Math.max(r, g, b) / 255) * 100);
}

/**
 * @param {{colors: number[][], intensity: number|null, noise: number|null, overlay: string|null}} arcTheme
 *   The colors (first one primary) and modifiers read from Arc.
 * @returns {object} A Zen space theme, as nsZenThemePicker.getTheme builds it
 */
function spaceThemeFromArc({ colors, intensity, noise, overlay }) {
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const lightness = colorBrightness(colors[0]);
  return {
    type: "gradient",
    gradientColors: colors.map((c, index) => ({
      c,
      isCustom: false,
      algorithm: "",
      isPrimary: index === 0,
      lightness,
      type: "explicit-lightness",
    })),
    // Arc's intensity spans Zen's whole slider, both start at a 20% tint.
    opacity:
      intensity === null
        ? 0.5
        : kMinSpaceOpacity +
          clamp(intensity, 0, 1) * (kMaxSpaceOpacity - kMinSpaceOpacity),
    texture:
      noise === null
        ? 0
        : Math.min(15 / 16, Math.round(clamp(noise, 0, 1) * 16) / 16),
    textureType: kArcTextures[overlay] ?? kArcTextures.grain,
  };
}

/**
 * Helpers shared by the browser migrators to turn other browsers' sidebars
 * and bookmark trees into Zen spaces, folders, pinned tabs and essentials.
 */
class ZenMigrationUtilsClass extends ArcMigrationUtilsClass {
  /**
   * Number of spaces created by the last Arc import, shown by the wizard.
   *
   * @type {number}
   */
  lastImportedSpaceCount = 0;

  get browserWindow() {
    const candidates = [Services.wm.getMostRecentBrowserWindow()];
    for (const win of Services.wm.getEnumerator("navigator:browser")) {
      candidates.push(win);
    }
    return (
      candidates.find(
        win =>
          win &&
          !win.closed &&
          win.gZenWorkspaces?.workspaceEnabled &&
          !win.gZenWorkspaces.privateWindowOrDisabled
      ) ?? null
    );
  }

  parseArcTab(item, url) {
    const tab = super.parseArcTab(item, url);
    if (item.title && item.title !== item.data.tab.savedTitle) {
      tab.renamed = true;
    }
    return tab;
  }

  async parseArcSpace(space, items, options) {
    return {
      ...(await super.parseArcSpace(space, items, options)),
      icon: arcSpaceIcon(space),
      theme: arcSpaceTheme(space),
    };
  }

  async parseArcSpaceTitle(space, number) {
    if (space.id === kArcDefaultSpaceId && !space.title) {
      return "Personal";
    }
    return super.parseArcSpaceTitle(space, number);
  }

  /**
   * The container that stands in for an Arc profile.
   *
   * @param {{id: string, name: string}|null} profile
   * @returns {number} The userContextId, 0 for no container.
   */
  containerIdForArcProfile(profile) {
    if (!profile || profile.id === kArcDefaultProfile) {
      return 0;
    }
    const name = (profile.name || profile.id).trim() || profile.id;
    const identities = lazy.ContextualIdentityService.getPublicIdentities();
    const existing = identities.find(
      identity =>
        lazy.ContextualIdentityService.getUserContextLabel(
          identity.userContextId
        ) === name
    );
    if (existing) {
      return existing.userContextId;
    }
    const color = kContainerColors[identities.length % kContainerColors.length];
    return lazy.ContextualIdentityService.create(name, "fingerprint", color)
      .userContextId;
  }

  /**
   * Creates the spaces, pinned tabs, folders and essentials of a plan.
   *
   * @param {{favorites: object[], spaces: object[]}} plan
   * @param {Window} [win]
   * @param {object} [options]
   * @param {number} [options.containerTabId] The container the new spaces and
   *   their tabs belong to, 0 for none.
   * @returns {Promise<number>} How many spaces were imported.
   */
  async applyArcSidebar(
    plan,
    win = this.browserWindow,
    { containerTabId = 0 } = {}
  ) {
    if (!win) {
      throw new Error("ZenMigrationUtils: no window to import spaces into");
    }
    const { gZenWorkspaces, gZenPinnedTabManager } = win;
    await gZenWorkspaces.promiseInitialized;

    const leftovers = [];
    for (const favorite of plan.favorites) {
      const tab = this.#createLazyTab(win, favorite, containerTabId);
      if (
        !gZenPinnedTabManager.canEssentialBeAdded(tab) ||
        !gZenPinnedTabManager.addToEssentials(tab)
      ) {
        leftovers.push(tab);
      }
    }

    let count = 0;
    for (const space of plan.spaces) {
      const uuid = await this.#ensureSpace(
        win,
        space,
        count === 0 && !containerTabId,
        containerTabId
      );
      if (count === 0) {
        for (const tab of leftovers.splice(0)) {
          this.#pinTabInto(win, tab, uuid, null);
        }
      }
      this.#applyItems(win, space.items, uuid, null, 0, { containerTabId });
      count++;
    }
    for (const tab of leftovers.splice(0)) {
      this.#pinTabInto(win, tab, gZenWorkspaces.activeWorkspace, null);
    }

    this.lastImportedSpaceCount = count;
    return count;
  }

  /**
   * Called by MigrationUtils once a bookmarks tree has been inserted.
   *
   * @param {object[]} bookmarks The tree given to insertTree.
   * @returns {Promise<void>}
   */
  async onBookmarksImported(bookmarks) {
    if (!lazy.gBookmarksAsPinnedFolders) {
      return;
    }
    const items = this.bookmarkTreeToItems(bookmarks);
    if (!items.length) {
      return;
    }
    const win = this.browserWindow;
    if (!win) {
      return;
    }
    try {
      await this.importItems(items, win);
    } catch (ex) {
      console.error("ZenMigrationUtils: failed to pin bookmark folders", ex);
    }
  }

  /**
   * Keeps only the folders of a bookmarks tree, as an import plan. Loose
   * bookmarks stay bookmarks.
   *
   * @param {object[]} children A `PlacesUtils.bookmarks.insertTree` tree.
   * @returns {object[]}
   */
  bookmarkTreeToItems(children) {
    const result = [];
    for (const child of Array.isArray(children) ? children : []) {
      if (child?.type !== lazy.PlacesUtils.bookmarks.TYPE_FOLDER) {
        continue;
      }
      const items = this.#bookmarkChildrenToItems(child.children, 0);
      if (items.length) {
        result.push({ type: "folder", title: child.title || "", items });
      }
    }
    return result;
  }

  #bookmarkChildrenToItems(children, depth) {
    const result = [];
    if (depth > kMaxTreeDepth) {
      return result;
    }
    for (const child of Array.isArray(children) ? children : []) {
      if (!child) {
        continue;
      }
      if (child.type === lazy.PlacesUtils.bookmarks.TYPE_FOLDER) {
        const items = this.#bookmarkChildrenToItems(child.children, depth + 1);
        if (items.length) {
          result.push({ type: "folder", title: child.title || "", items });
        }
      } else if (
        child.type === undefined ||
        child.type === lazy.PlacesUtils.bookmarks.TYPE_BOOKMARK
      ) {
        const url = this.normalizeArcUrl(child.url);
        if (url) {
          result.push({ type: "tab", url, title: child.title || "" });
        }
      }
    }
    return result;
  }

  /**
   * Creates the pinned tabs and folders of a plan inside a space.
   *
   * @param {object[]} items
   * @param {Window} [win]
   * @param {object} [options]
   * @param {string} [options.workspaceId] Defaults to the active space.
   * @param {number} [options.maxTabs] Pinned tab budget, 0 for unlimited.
   */
  async importItems(
    items,
    win = this.browserWindow,
    { workspaceId, maxTabs = lazy.gMaxPinnedTabsPerRoot } = {}
  ) {
    if (!win) {
      throw new Error("ZenMigrationUtils: no window to import items into");
    }
    await win.gZenWorkspaces.promiseInitialized;
    const uuid = workspaceId ?? win.gZenWorkspaces.activeWorkspace;
    const budget = maxTabs > 0 ? { remaining: maxTabs } : null;
    this.#applyItems(win, items, uuid, null, 0, { budget });
  }

  // Finds or creates the Zen space an Arc space maps to and resolves to its
  // uuid. A fresh profile's untouched active space is reused for the first
  // import instead of being left behind empty.
  async #ensureSpace(win, space, canReuseActive, containerTabId = 0) {
    const { gZenWorkspaces, gBrowser } = win;
    if (canReuseActive) {
      const active = gZenWorkspaces.getActiveWorkspaceFromCache();
      const element = gZenWorkspaces.activeWorkspaceElement;
      const hasPins =
        !element ||
        [...element.pinnedTabsContainer.children].some(
          child =>
            (gBrowser.isTab(child) && !child.hasAttribute("zen-empty-tab")) ||
            gBrowser.isTabGroup(child)
        );
      if (active && !hasPins) {
        active.name = space.title;
        if (space.icon) {
          active.icon = space.icon;
        }
        if (space.theme?.colors.length) {
          active.theme = spaceThemeFromArc(space.theme);
        }
        gZenWorkspaces.saveWorkspace(active);
        gZenWorkspaces.updateWorkspaceIndicator(active, element.indicator);
        if (space.theme?.colors.length) {
          win.gZenThemePicker?.onWorkspaceChange(active);
        }
        return active.uuid;
      }
    }
    const data = await gZenWorkspaces.createAndSaveWorkspace(
      space.title,
      space.icon,
      /* dontChange */ true,
      containerTabId
    );
    if (!data) {
      throw new Error("ZenMigrationUtils: spaces are disabled in this window");
    }
    if (space.theme?.colors.length) {
      data.theme = spaceThemeFromArc(space.theme);
      gZenWorkspaces.saveWorkspace(data);
      win.gZenThemePicker?.invalidateGradientCache(data.uuid);
    }
    if (!gZenWorkspaces.workspaceElement(data.uuid)) {
      await gZenWorkspaces.propagateWorkspaces(gZenWorkspaces.getWorkspaces());
    }
    return data.uuid;
  }

  // Walks a plan, creating pinned tabs and folders in order. Folders deeper
  // than Zen allows are flattened into their parent. `context.budget` is an
  // optional `{ remaining }` counter decremented per pinned tab and
  // `context.containerTabId` the container the tabs open in.
  #applyItems(win, items, workspaceId, parentFolder, depth, context) {
    const { budget, containerTabId = 0 } = context;
    for (const item of items) {
      if (budget && budget.remaining <= 0) {
        return;
      }
      if (item.type === "tab") {
        if (budget) {
          budget.remaining--;
        }
        const tab = this.#createLazyTab(win, item, containerTabId);
        this.#pinTabInto(win, tab, workspaceId, parentFolder);
      } else if (item.type === "folder") {
        if (depth >= lazy.gMaxSubfolders) {
          this.#applyItems(
            win,
            item.items,
            workspaceId,
            parentFolder,
            depth,
            context
          );
          continue;
        }
        const folder = win.gZenFolders.createFolder([], {
          label: item.title || "Folder",
          workspaceId,
          renameFolder: false,
          insertAfter: parentFolder?.groupContainer.lastElementChild,
        });
        this.#applyItems(
          win,
          item.items,
          workspaceId,
          folder,
          depth + 1,
          context
        );
        folder.collapsed = true;
      }
    }
  }

  // Opens an unloaded tab that already knows its pinned url and title, so it
  // shows up right away without loading anything.
  #createLazyTab(win, item, containerTabId = 0) {
    const tab = win.gBrowser.addTrustedTab(item.url, {
      userContextId: containerTabId || undefined,
      createLazyBrowser: true,
      inBackground: true,
      skipAnimation: true,
      skipBackgroundNotify: true,
      noInitialLabel: true,
      lazyTabTitle: item.title || undefined,
      skipRoute: true,
    });
    tab.setAttribute("zenDefaultUserContextId", "true");
    tab._zenPinnedInitialState = {
      entry: { url: item.url, title: item.title || "" },
    };
    if (item.renamed) {
      tab.zenStaticLabel = item.title;
    }
    return tab;
  }

  #pinTabInto(win, tab, workspaceId, parentFolder) {
    tab.setAttribute("zen-workspace-id", workspaceId);
    win.gBrowser.pinTab(tab);
    win.gZenWorkspaces.moveTabsToWorkspace([tab], workspaceId, {
      append: true,
    });
    if (parentFolder) {
      parentFolder.addTabs([tab]);
    }
  }
}

export const ZenMigrationUtils = new ZenMigrationUtilsClass();
