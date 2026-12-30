/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Integration of workspace-specific bookmarks into Places
window.ZenWorkspaceBookmarksStorage = {
  lazy: {},

  async init() {
    ChromeUtils.defineESModuleGetters(this.lazy, {
      PlacesUtils: "resource://gre/modules/PlacesUtils.sys.mjs",
    });
    this.promiseInitialized = new Promise(resolve => {
      this._resolveInitialized = resolve;
    });
    try {
      // Every browser window runs this. In steady state the schema is already
      // current, so answer that from the shared read-only connection first.
      if (!Services.startup.shuttingDown) {
        const readOnly = await this.lazy.PlacesUtils.promiseDBConnection();
        if (
          !(await this._isSchemaCurrent(readOnly)) &&
          !Services.startup.shuttingDown
        ) {
          await this._ensureTable();
        }
      }
    } finally {
      this._resolveInitialized();
      delete this._resolveInitialized;
    }
  },

  /**
   * Whether the table is already on the current schema.
   *
   * @param {object} db - A Places connection, read-only is fine.
   * @returns {Promise<boolean>}
   */
  async _isSchemaCurrent(db) {
    const rows = await db.execute(`
      SELECT value FROM moz_meta
      WHERE key = 'zen_bookmarks_workspaces_schema_version'
    `);
    return (
      rows[0]?.getResultByName("value") >= 2 &&
      (await db.tableExists("zen_bookmarks_workspaces"))
    );
  },

  /**
   * Creates the bookmark space table, or rebuilds it on the current schema if
   * it comes from an older version.
   */
  async _ensureTable() {
    await this.lazy.PlacesUtils.withConnectionWrapper(
      "ZenWorkspaceBookmarksStorage.init",
      async db => {
        await db.executeTransaction(async () => {
          const rows = await db.execute(`
            SELECT value FROM moz_meta
            WHERE key = 'zen_bookmarks_workspaces_schema_version'
          `);
          // Nothing to do once the table is on version 2. Places can drop it
          // when it recovers a corrupt database, so check it still exists.
          const tableExists = await db.tableExists("zen_bookmarks_workspaces");
          if (rows[0]?.getResultByName("value") >= 2 && tableExists) {
            return;
          }

          await db.execute(
            `DROP TABLE IF EXISTS zen_bookmarks_workspaces_changes`
          );

          // A bookmark can be in more than one space. Spaces live in the
          // session store, so workspace_uuid has no foreign key.
          await db.execute(`
            CREATE TABLE zen_bookmarks_workspaces_new (
              id INTEGER PRIMARY KEY,
              bookmark_guid TEXT NOT NULL,
              workspace_uuid TEXT NOT NULL,
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL,
              UNIQUE(bookmark_guid, workspace_uuid),
              FOREIGN KEY(bookmark_guid) REFERENCES moz_bookmarks(guid) ON DELETE CASCADE
            )
          `);
          if (tableExists) {
            // Copy the existing rows over. Rows whose bookmark is gone would
            // fail the foreign key, so leave them out.
            await db.execute(`
              INSERT INTO zen_bookmarks_workspaces_new
              SELECT * FROM zen_bookmarks_workspaces
              WHERE bookmark_guid IN (SELECT guid FROM moz_bookmarks)
            `);
            await db.execute(`DROP TABLE zen_bookmarks_workspaces`);
          }
          await db.execute(`
            ALTER TABLE zen_bookmarks_workspaces_new
              RENAME TO zen_bookmarks_workspaces
          `);
          await db.execute(`
            CREATE INDEX idx_bookmarks_workspaces_lookup
              ON zen_bookmarks_workspaces(workspace_uuid, bookmark_guid)
          `);
          await db.execute(`
            INSERT OR REPLACE INTO moz_meta (key, value)
            VALUES ('zen_bookmarks_workspaces_schema_version', 2)
          `);
        });
      }
    );
  },

  /**
   * Gets the timestamp of the last change.
   *
   * @returns {Promise<number>} The timestamp of the last change.
   */
  async getLastChangeTimestamp() {
    const db = await this.lazy.PlacesUtils.promiseDBConnection();
    await this.promiseInitialized;
    const result = await db.executeCached(`
      SELECT value FROM moz_meta WHERE key = 'zen_bookmarks_workspaces_last_change'
    `);
    return result.length ? parseInt(result[0].getResultByName("value"), 10) : 0;
  },

  async getBookmarkWorkspaces(bookmarkGuid) {
    await this.promiseInitialized;
    const db = await this.lazy.PlacesUtils.promiseDBConnection();
    let rows = [];
    try {
      rows = await db.execute(
        `
      SELECT workspace_uuid
      FROM zen_bookmarks_workspaces
      WHERE bookmark_guid = :bookmark_guid
    `,
        { bookmark_guid: bookmarkGuid }
      );
    } catch (e) {
      console.error("Error fetching bookmark workspaces:", e);
    }

    return rows.map(row => row.getResultByName("workspace_uuid"));
  },

  /**
   * Get all bookmark GUIDs organized by workspace UUID.
   *
   * @returns {Promise<object>} A dictionary with workspace UUIDs as keys and arrays of bookmark GUIDs as values.
   * @example
   * // Returns:
   * {
   *   "workspace-uuid-1": ["bookmark-guid-1", "bookmark-guid-2"],
   *   "workspace-uuid-2": ["bookmark-guid-3"]
   * }
   */
  async getBookmarkGuidsByWorkspace() {
    await this.promiseInitialized;
    const db = await this.lazy.PlacesUtils.promiseDBConnection();
    const rows = await db.execute(`
      SELECT workspace_uuid, GROUP_CONCAT(bookmark_guid) as bookmark_guids
      FROM zen_bookmarks_workspaces
      GROUP BY workspace_uuid
    `);

    const result = {};
    for (const row of rows) {
      const workspaceUuid = row.getResultByName("workspace_uuid");
      const bookmarkGuids = row.getResultByName("bookmark_guids");
      result[workspaceUuid] = bookmarkGuids ? bookmarkGuids.split(",") : [];
    }

    return result;
  },
};

ZenWorkspaceBookmarksStorage.init();
