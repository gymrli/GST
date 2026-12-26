var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// docs/qa-task2-entry-userScoped.ts
var qa_task2_entry_userScoped_exports = {};
__export(qa_task2_entry_userScoped_exports, {
  USER_SCOPED_KEYS: () => USER_SCOPED_KEYS,
  getUserScopedKey: () => getUserScopedKey,
  migrateLegacyKeysForUser: () => migrateLegacyKeysForUser
});
module.exports = __toCommonJS(qa_task2_entry_userScoped_exports);

// src/services/userScopedStorage.ts
var SESSION_KEY = "mogu_user_session";
var USER_SCOPED_KEYS = [
  "stage_piecework_records",
  "hrm_employee_data",
  "hrm_talent_data",
  "mogu_offline_operation_logs",
  "mogu_user_operations_cache",
  // 产能数据三页「表头自定义设置」（task2）
  "piecework_col_visibility",
  "production_analysis_col_visibility",
  "room_production_col_visibility",
  "room_production_custom_columns",
  // 厂房育室产能手动输入数据（task2 v0.1.998 一并同步）
  "room_production_extra_col_name",
  "room_production_extra_col_values",
  "room_production_custom_col_values",
  // task3：三页列名映射 + 两页自定义列（含数值表）
  "piecework_col_renames",
  "piecework_custom_columns",
  "piecework_custom_col_values",
  "production_analysis_col_renames",
  "production_analysis_custom_columns",
  "production_analysis_custom_col_values",
  "room_production_col_renames"
];
function readSessionUserId() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw);
    if (session.expiresAt && new Date(session.expiresAt).getTime() < Date.now()) return null;
    const id = session.user?.id;
    return typeof id === "number" ? id : null;
  } catch {
    return null;
  }
}
function getUserScopedKey(baseKey) {
  const userId = readSessionUserId();
  return userId != null ? `mogu_u${userId}_${baseKey}` : baseKey;
}
async function migrateLegacyKeysForUser(userId) {
  if (userId == null) return;
  try {
    const flagKey = `mogu_lsmigrated_u${userId}`;
    if (localStorage.getItem(flagKey) === "1") return;
    for (const base of USER_SCOPED_KEYS) {
      const scopedKey = `mogu_u${userId}_${base}`;
      if (localStorage.getItem(scopedKey) != null) continue;
      const legacy = localStorage.getItem(base);
      if (legacy != null) {
        localStorage.setItem(scopedKey, legacy);
      }
    }
    localStorage.setItem(flagKey, "1");
  } catch {
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  USER_SCOPED_KEYS,
  getUserScopedKey,
  migrateLegacyKeysForUser
});
