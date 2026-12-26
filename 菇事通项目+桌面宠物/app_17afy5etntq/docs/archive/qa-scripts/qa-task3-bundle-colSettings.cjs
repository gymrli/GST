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

// src/services/pieceworkColSettings.ts
var pieceworkColSettings_exports = {};
__export(pieceworkColSettings_exports, {
  ANALYSIS_DEFAULT_VISIBILITY: () => ANALYSIS_DEFAULT_VISIBILITY,
  DATA_TYPE_ANALYSIS_COL_RENAMES: () => DATA_TYPE_ANALYSIS_COL_RENAMES,
  DATA_TYPE_ANALYSIS_COL_VISIBILITY: () => DATA_TYPE_ANALYSIS_COL_VISIBILITY,
  DATA_TYPE_ANALYSIS_CUSTOM_COLUMNS: () => DATA_TYPE_ANALYSIS_CUSTOM_COLUMNS,
  DATA_TYPE_ANALYSIS_CUSTOM_COL_VALUES: () => DATA_TYPE_ANALYSIS_CUSTOM_COL_VALUES,
  DATA_TYPE_PIECEWORK_COL_RENAMES: () => DATA_TYPE_PIECEWORK_COL_RENAMES,
  DATA_TYPE_PIECEWORK_COL_VISIBILITY: () => DATA_TYPE_PIECEWORK_COL_VISIBILITY,
  DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS: () => DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS,
  DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES: () => DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES,
  DATA_TYPE_ROOM_COL_RENAMES: () => DATA_TYPE_ROOM_COL_RENAMES,
  DATA_TYPE_ROOM_COL_VISIBILITY: () => DATA_TYPE_ROOM_COL_VISIBILITY,
  DATA_TYPE_ROOM_CUSTOM_COLUMNS: () => DATA_TYPE_ROOM_CUSTOM_COLUMNS,
  DATA_TYPE_ROOM_CUSTOM_COL_VALUES: () => DATA_TYPE_ROOM_CUSTOM_COL_VALUES,
  DATA_TYPE_ROOM_EXTRA_COL_NAME: () => DATA_TYPE_ROOM_EXTRA_COL_NAME,
  DATA_TYPE_ROOM_EXTRA_COL_VALUES: () => DATA_TYPE_ROOM_EXTRA_COL_VALUES,
  EMPTY_COL_RENAMES: () => EMPTY_COL_RENAMES,
  LEGACY_ROOM_CUSTOM_COL_VALUES_KEY: () => LEGACY_ROOM_CUSTOM_COL_VALUES_KEY,
  LEGACY_ROOM_EXTRA_COL_NAME_KEY: () => LEGACY_ROOM_EXTRA_COL_NAME_KEY,
  LEGACY_ROOM_EXTRA_COL_VALUES_KEY: () => LEGACY_ROOM_EXTRA_COL_VALUES_KEY,
  PIECEWORK_DEFAULT_VISIBILITY: () => PIECEWORK_DEFAULT_VISIBILITY,
  ROOM_DEFAULT_VISIBILITY: () => ROOM_DEFAULT_VISIBILITY,
  getDisplayName: () => getDisplayName,
  loadColRenames: () => loadColRenames,
  loadColValueMap: () => loadColValueMap,
  loadColVisibility: () => loadColVisibility,
  loadCustomColumns: () => loadCustomColumns,
  loadRoomCustomColValues: () => loadRoomCustomColValues,
  loadRoomExtraColName: () => loadRoomExtraColName,
  loadRoomExtraColValues: () => loadRoomExtraColValues,
  loadSimpleCustomColumns: () => loadSimpleCustomColumns,
  saveColRenames: () => saveColRenames,
  saveColValueMap: () => saveColValueMap,
  saveColVisibility: () => saveColVisibility,
  saveCustomColumns: () => saveCustomColumns,
  saveRoomCustomColValues: () => saveRoomCustomColValues,
  saveRoomExtraColName: () => saveRoomExtraColName,
  saveRoomExtraColValues: () => saveRoomExtraColValues,
  saveSimpleCustomColumns: () => saveSimpleCustomColumns
});
module.exports = __toCommonJS(pieceworkColSettings_exports);

// src/services/userScopedStorage.ts
var SESSION_KEY = "mogu_user_session";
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

// src/services/pieceworkColSettings.ts
var PIECEWORK_DEFAULT_VISIBILITY = {
  department: true,
  shift: true,
  roomNumber: true,
  mushrooms: true,
  output: true,
  wage: true
};
var ANALYSIS_DEFAULT_VISIBILITY = {
  factory: true,
  totalOutput: true,
  mushroomsKg: true,
  mushroomsPct: true
};
var ROOM_DEFAULT_VISIBILITY = {
  roomNumber: true,
  harvestDate: true,
  totalOutput: true,
  dayTotal: true,
  dayMushrooms: true,
  dayExtra: true,
  nightTotal: true,
  nightMushrooms: true,
  nightExtra: true
};
var DATA_TYPE_PIECEWORK_COL_VISIBILITY = "piecework_col_visibility";
var DATA_TYPE_ANALYSIS_COL_VISIBILITY = "production_analysis_col_visibility";
var DATA_TYPE_ROOM_COL_VISIBILITY = "room_production_col_visibility";
var DATA_TYPE_ROOM_CUSTOM_COLUMNS = "room_production_custom_columns";
var DATA_TYPE_ROOM_EXTRA_COL_NAME = "room_production_extra_col_name";
var DATA_TYPE_ROOM_EXTRA_COL_VALUES = "room_production_extra_col_values";
var DATA_TYPE_ROOM_CUSTOM_COL_VALUES = "room_production_custom_col_values";
var LEGACY_ROOM_EXTRA_COL_NAME_KEY = "room_production_extra_col_name";
var LEGACY_ROOM_EXTRA_COL_VALUES_KEY = "room_production_extra_col_values";
var LEGACY_ROOM_CUSTOM_COL_VALUES_KEY = "room_production_custom_col_values";
function readStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStorage(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
  }
}
function parseVisibilityObject(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
  }
  return null;
}
function loadColVisibility(dataType, defaults) {
  const scopedKey = getUserScopedKey(dataType);
  const raw = readStorage(scopedKey);
  if (raw != null) {
    const parsed = parseVisibilityObject(raw);
    return parsed ? { ...defaults, ...parsed } : { ...defaults };
  }
  if (scopedKey !== dataType) {
    const legacy = readStorage(dataType);
    if (legacy != null) {
      const parsed = parseVisibilityObject(legacy);
      if (parsed) {
        writeStorage(scopedKey, legacy);
        return { ...defaults, ...parsed };
      }
    }
  }
  return { ...defaults };
}
function saveColVisibility(dataType, value) {
  writeStorage(getUserScopedKey(dataType), JSON.stringify(value));
}
function parseCustomColumns(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const cols = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") return null;
      const c = item;
      if (typeof c.id !== "string" || typeof c.name !== "string" || c.shift !== "day" && c.shift !== "night" && c.shift !== "base" || typeof c.visible !== "boolean") {
        return null;
      }
      cols.push({ id: c.id, name: c.name, shift: c.shift, visible: c.visible });
    }
    return cols;
  } catch {
    return null;
  }
}
function loadCustomColumns() {
  const scopedKey = getUserScopedKey(DATA_TYPE_ROOM_CUSTOM_COLUMNS);
  const raw = readStorage(scopedKey);
  if (raw != null) {
    return parseCustomColumns(raw) ?? [];
  }
  if (scopedKey !== DATA_TYPE_ROOM_CUSTOM_COLUMNS) {
    const legacy = readStorage(DATA_TYPE_ROOM_CUSTOM_COLUMNS);
    if (legacy != null) {
      const parsed = parseCustomColumns(legacy);
      if (parsed) {
        writeStorage(scopedKey, legacy);
        return parsed;
      }
    }
  }
  return [];
}
function saveCustomColumns(cols) {
  writeStorage(getUserScopedKey(DATA_TYPE_ROOM_CUSTOM_COLUMNS), JSON.stringify(cols));
}
function parseStringMap(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const out = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") {
        out[k] = v;
      } else if (typeof v === "number") {
        out[k] = String(v);
      } else {
        return null;
      }
    }
    return out;
  } catch {
    return null;
  }
}
function parseNumberMap(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    for (const v of Object.values(parsed)) {
      if (typeof v !== "number" || !Number.isFinite(v)) return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
function loadRoomExtraColName() {
  const scopedKey = getUserScopedKey(DATA_TYPE_ROOM_EXTRA_COL_NAME);
  const raw = readStorage(scopedKey);
  if (raw != null) return raw;
  if (scopedKey !== DATA_TYPE_ROOM_EXTRA_COL_NAME) {
    const legacy = readStorage(LEGACY_ROOM_EXTRA_COL_NAME_KEY);
    if (legacy != null) {
      writeStorage(scopedKey, legacy);
      return legacy;
    }
  }
  return null;
}
function saveRoomExtraColName(name) {
  writeStorage(getUserScopedKey(DATA_TYPE_ROOM_EXTRA_COL_NAME), name);
}
function loadStringValueMap(dataType, legacyKey) {
  const scopedKey = getUserScopedKey(dataType);
  const raw = readStorage(scopedKey);
  if (raw != null) {
    return parseStringMap(raw) ?? {};
  }
  if (scopedKey !== dataType) {
    const legacy = readStorage(legacyKey);
    if (legacy != null) {
      const parsed = parseStringMap(legacy);
      if (parsed) {
        writeStorage(scopedKey, legacy);
        return parsed;
      }
    }
  }
  return {};
}
function saveStringValueMap(dataType, values) {
  writeStorage(getUserScopedKey(dataType), JSON.stringify(values));
}
function loadNumberMap(dataType, legacyKey) {
  const scopedKey = getUserScopedKey(dataType);
  const raw = readStorage(scopedKey);
  if (raw != null) {
    return parseNumberMap(raw) ?? {};
  }
  if (scopedKey !== dataType) {
    const legacy = readStorage(legacyKey);
    if (legacy != null) {
      const parsed = parseNumberMap(legacy);
      if (parsed) {
        writeStorage(scopedKey, legacy);
        return parsed;
      }
    }
  }
  return {};
}
function saveNumberMap(dataType, values) {
  writeStorage(getUserScopedKey(dataType), JSON.stringify(values));
}
function loadRoomExtraColValues() {
  return loadNumberMap(DATA_TYPE_ROOM_EXTRA_COL_VALUES, LEGACY_ROOM_EXTRA_COL_VALUES_KEY);
}
function saveRoomExtraColValues(values) {
  saveNumberMap(DATA_TYPE_ROOM_EXTRA_COL_VALUES, values);
}
function loadRoomCustomColValues() {
  return loadNumberMap(DATA_TYPE_ROOM_CUSTOM_COL_VALUES, LEGACY_ROOM_CUSTOM_COL_VALUES_KEY);
}
function saveRoomCustomColValues(values) {
  saveNumberMap(DATA_TYPE_ROOM_CUSTOM_COL_VALUES, values);
}
var EMPTY_COL_RENAMES = { columns: {}, mushrooms: {} };
var DATA_TYPE_PIECEWORK_COL_RENAMES = "piecework_col_renames";
var DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS = "piecework_custom_columns";
var DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES = "piecework_custom_col_values";
var DATA_TYPE_ANALYSIS_COL_RENAMES = "production_analysis_col_renames";
var DATA_TYPE_ANALYSIS_CUSTOM_COLUMNS = "production_analysis_custom_columns";
var DATA_TYPE_ANALYSIS_CUSTOM_COL_VALUES = "production_analysis_custom_col_values";
var DATA_TYPE_ROOM_COL_RENAMES = "room_production_col_renames";
function getDisplayName(defaultName, renames, colKey, mushroomTypeId) {
  if (!renames) return defaultName;
  const raw = mushroomTypeId ? renames.mushrooms?.[colKey]?.[mushroomTypeId] : renames.columns?.[colKey];
  const trimmed = raw?.trim();
  return trimmed ? trimmed : defaultName;
}
function parseColRenames(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const obj = parsed;
    const isStrMap = (v) => !!v && typeof v === "object" && !Array.isArray(v);
    return {
      columns: isStrMap(obj.columns) ? obj.columns : {},
      mushrooms: isStrMap(obj.mushrooms) ? obj.mushrooms : {}
    };
  } catch {
    return null;
  }
}
function loadColRenames(dataType) {
  const raw = readStorage(getUserScopedKey(dataType));
  if (raw == null) return { columns: {}, mushrooms: {} };
  const parsed = parseColRenames(raw);
  return parsed ? { columns: { ...parsed.columns }, mushrooms: { ...parsed.mushrooms } } : { columns: {}, mushrooms: {} };
}
function saveColRenames(dataType, renames) {
  writeStorage(getUserScopedKey(dataType), JSON.stringify(renames));
}
function parseSimpleCustomColumns(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const cols = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") return null;
      const c = item;
      if (typeof c.id !== "string" || typeof c.name !== "string" || typeof c.visible !== "boolean") {
        return null;
      }
      cols.push({ id: c.id, name: c.name, visible: c.visible });
    }
    return cols;
  } catch {
    return null;
  }
}
function loadSimpleCustomColumns(dataType) {
  const raw = readStorage(getUserScopedKey(dataType));
  if (raw == null) return [];
  return parseSimpleCustomColumns(raw) ?? [];
}
function saveSimpleCustomColumns(dataType, cols) {
  writeStorage(getUserScopedKey(dataType), JSON.stringify(cols));
}
function loadColValueMap(dataType) {
  return loadStringValueMap(dataType, dataType);
}
function saveColValueMap(dataType, values) {
  saveStringValueMap(dataType, values);
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  ANALYSIS_DEFAULT_VISIBILITY,
  DATA_TYPE_ANALYSIS_COL_RENAMES,
  DATA_TYPE_ANALYSIS_COL_VISIBILITY,
  DATA_TYPE_ANALYSIS_CUSTOM_COLUMNS,
  DATA_TYPE_ANALYSIS_CUSTOM_COL_VALUES,
  DATA_TYPE_PIECEWORK_COL_RENAMES,
  DATA_TYPE_PIECEWORK_COL_VISIBILITY,
  DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS,
  DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES,
  DATA_TYPE_ROOM_COL_RENAMES,
  DATA_TYPE_ROOM_COL_VISIBILITY,
  DATA_TYPE_ROOM_CUSTOM_COLUMNS,
  DATA_TYPE_ROOM_CUSTOM_COL_VALUES,
  DATA_TYPE_ROOM_EXTRA_COL_NAME,
  DATA_TYPE_ROOM_EXTRA_COL_VALUES,
  EMPTY_COL_RENAMES,
  LEGACY_ROOM_CUSTOM_COL_VALUES_KEY,
  LEGACY_ROOM_EXTRA_COL_NAME_KEY,
  LEGACY_ROOM_EXTRA_COL_VALUES_KEY,
  PIECEWORK_DEFAULT_VISIBILITY,
  ROOM_DEFAULT_VISIBILITY,
  getDisplayName,
  loadColRenames,
  loadColValueMap,
  loadColVisibility,
  loadCustomColumns,
  loadRoomCustomColValues,
  loadRoomExtraColName,
  loadRoomExtraColValues,
  loadSimpleCustomColumns,
  saveColRenames,
  saveColValueMap,
  saveColVisibility,
  saveCustomColumns,
  saveRoomCustomColValues,
  saveRoomExtraColName,
  saveRoomExtraColValues,
  saveSimpleCustomColumns
});
