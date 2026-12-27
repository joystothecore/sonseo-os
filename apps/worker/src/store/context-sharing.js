// Profiles and context packages handed to other AI apps.

import { generateId, safeParseJson } from "./shared.js";

export function memoryContextSharing() {
  return {
    async saveSharedProfile({ ownerId, version, accessTier = "non_sensitive", includedCount = 0, profile, approvedAt = null, nowIso }) {
      if (!this._sharedProfiles) this._sharedProfiles = [];
      const row = {
        id: generateId("sp"),
        owner_id: ownerId,
        version: String(version),
        access_tier: String(accessTier),
        included_count: Number(includedCount) || 0,
        profile: structuredClone(profile),
        approved_at: approvedAt || nowIso,
        created_at: nowIso
      };
      this._sharedProfiles.unshift(row);
      return structuredClone(row);
    },

    async getLatestSharedProfile({ ownerId }) {
      const mine = (this._sharedProfiles || []).filter((p) => p.owner_id === ownerId);
      return { latest: mine[0] ? structuredClone(mine[0]) : null, version_count: mine.length };
    },

    async saveContextPackage({
      ownerId,
      targetApp,
      taskTitle,
      accessTier = "non_sensitive",
      includedFields = [],
      excludedFields = [],
      charCount = 0,
      status = "approved_ready",
      approvedAt = null,
      nowIso
    }) {
      if (!this._contextPackages) this._contextPackages = [];
      const row = {
        id: generateId("pkg"),
        owner_id: ownerId,
        target_app: String(targetApp),
        task_title: String(taskTitle).slice(0, 140),
        access_tier: String(accessTier),
        included_fields: Array.isArray(includedFields) ? [...includedFields] : [],
        excluded_fields: Array.isArray(excludedFields) ? [...excludedFields] : [],
        char_count: Number(charCount) || 0,
        status: String(status),
        approved_at: approvedAt || nowIso,
        created_at: nowIso
      };
      this._contextPackages.unshift(row);
      return structuredClone(row);
    },

    async listContextPackages({ ownerId, limit = 20 }) {
      return structuredClone(
        (this._contextPackages || [])
          .filter((p) => p.owner_id === ownerId)
          .slice(0, Math.min(Math.max(1, Number(limit) || 20), 50))
      );
    }
  };
}

export function d1ContextSharing(db) {
  return {
    async saveSharedProfile({ ownerId, version, accessTier = "non_sensitive", includedCount = 0, profile, approvedAt = null, nowIso }) {
      const id = generateId("sp");
      const safeApproved = approvedAt || nowIso;
      await db
        .prepare(
          "INSERT INTO shared_profiles (id, owner_id, version, access_tier, included_count, profile_json, approved_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(id, ownerId, String(version), String(accessTier), Number(includedCount) || 0, JSON.stringify(profile), safeApproved, nowIso)
        .run();
      return {
        id,
        owner_id: ownerId,
        version: String(version),
        access_tier: String(accessTier),
        included_count: Number(includedCount) || 0,
        profile,
        approved_at: safeApproved,
        created_at: nowIso
      };
    },

    async getLatestSharedProfile({ ownerId }) {
      const latestRow = await db
        .prepare(
          "SELECT id, owner_id, version, access_tier, included_count, profile_json, approved_at, created_at FROM shared_profiles WHERE owner_id = ? ORDER BY created_at DESC LIMIT 1"
        )
        .bind(ownerId)
        .first();
      const countRow = await db
        .prepare("SELECT COUNT(*) AS cnt FROM shared_profiles WHERE owner_id = ?")
        .bind(ownerId)
        .first();
      return {
        latest: latestRow
          ? {
              id: latestRow.id,
              owner_id: latestRow.owner_id,
              version: latestRow.version,
              access_tier: latestRow.access_tier,
              included_count: latestRow.included_count,
              profile: safeParseJson(latestRow.profile_json, null),
              approved_at: latestRow.approved_at,
              created_at: latestRow.created_at
            }
          : null,
        version_count: Number(countRow?.cnt || 0)
      };
    },

    async saveContextPackage({
      ownerId,
      targetApp,
      taskTitle,
      accessTier = "non_sensitive",
      includedFields = [],
      excludedFields = [],
      charCount = 0,
      status = "approved_ready",
      approvedAt = null,
      nowIso
    }) {
      const id = generateId("pkg");
      const safeApproved = approvedAt || nowIso;
      await db
        .prepare(
          "INSERT INTO context_packages (id, owner_id, target_app, task_title, access_tier, included_fields_json, excluded_fields_json, char_count, status, approved_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(
          id,
          ownerId,
          String(targetApp),
          String(taskTitle).slice(0, 140),
          String(accessTier),
          JSON.stringify(includedFields),
          JSON.stringify(excludedFields),
          Number(charCount) || 0,
          String(status),
          safeApproved,
          nowIso
        )
        .run();
      return {
        id,
        owner_id: ownerId,
        target_app: String(targetApp),
        task_title: String(taskTitle).slice(0, 140),
        access_tier: String(accessTier),
        included_fields: includedFields,
        excluded_fields: excludedFields,
        char_count: Number(charCount) || 0,
        status: String(status),
        approved_at: safeApproved,
        created_at: nowIso
      };
    },

    async listContextPackages({ ownerId, limit = 20 }) {
      const clamped = Math.min(Math.max(1, Number(limit) || 20), 50);
      const res = await db
        .prepare(
          "SELECT id, owner_id, target_app, task_title, access_tier, included_fields_json, excluded_fields_json, char_count, status, approved_at, created_at FROM context_packages WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?"
        )
        .bind(ownerId, clamped)
        .all();
      return (res?.results || []).map((row) => ({
        id: row.id,
        owner_id: row.owner_id,
        target_app: row.target_app,
        task_title: row.task_title,
        access_tier: row.access_tier,
        included_fields: safeParseJson(row.included_fields_json, []),
        excluded_fields: safeParseJson(row.excluded_fields_json, []),
        char_count: row.char_count,
        status: row.status,
        approved_at: row.approved_at,
        created_at: row.created_at
      }));
    }
  };
}
