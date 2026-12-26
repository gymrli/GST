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

// docs/qa-1014-perf-iteration-entry.ts
var qa_1014_perf_iteration_entry_exports = {};
__export(qa_1014_perf_iteration_entry_exports, {
  DEFAULT_GROUP_LEADER_COEFFICIENT: () => DEFAULT_GROUP_LEADER_COEFFICIENT,
  FULL_ATTENDANCE_DEDUCT_PER_TIME: () => FULL_ATTENDANCE_DEDUCT_PER_TIME,
  FULL_ATTENDANCE_DEFAULT_BASE: () => FULL_ATTENDANCE_DEFAULT_BASE,
  FULL_ATTENDANCE_MAX_VIOLATIONS: () => FULL_ATTENDANCE_MAX_VIOLATIONS,
  TEAM_LEADER_CHANGED_EVENT: () => TEAM_LEADER_CHANGED_EVENT,
  VIOLATION_STATUSES: () => VIOLATION_STATUSES,
  applyParsedDeductions: () => applyParsedDeductions,
  calcFullAttendance: () => calcFullAttendance,
  calcHolidayBonus: () => calcHolidayBonus,
  calcLeaderWageMonthly: () => calcLeaderWageMonthly,
  deductionMemoContent: () => deductionMemoContent,
  getPerfDeduction: () => getPerfDeduction,
  getWageCustomValue: () => getWageCustomValue,
  hasFullAttendanceConfig: () => hasFullAttendanceConfig,
  hasHolidayConfig: () => hasHolidayConfig,
  holidayDaySet: () => holidayDaySet,
  parseDeductionLine: () => parseDeductionLine,
  parseDeductionText: () => parseDeductionText,
  productionStageOf: () => productionStageOf,
  setWageCustomValue: () => setWageCustomValue,
  sumIncludedCustomColumns: () => sumIncludedCustomColumns
});
module.exports = __toCommonJS(qa_1014_perf_iteration_entry_exports);

// src/services/performanceSettings.ts
var FULL_ATTENDANCE_DEFAULT_BASE = 100;
var FULL_ATTENDANCE_DEDUCT_PER_TIME = 50;
var FULL_ATTENDANCE_MAX_VIOLATIONS = 2;
var VIOLATION_STATUSES = ["leave", "rest", "half", "absent"];
function productionStageOf(department) {
  const d = (department || "").trim();
  if (!d) return "";
  const idx = d.indexOf("\uFF1A");
  if (idx >= 0) {
    const tail = d.slice(idx + 1).trim();
    if (tail) return tail;
    return d.slice(0, idx).trim();
  }
  return d;
}
function holidayDaySet(setting) {
  const set = /* @__PURE__ */ new Set();
  if (!setting) return set;
  for (const r of setting.ranges) {
    for (let d = r.start; d <= r.end; d += 1) set.add(d);
  }
  return set;
}
function hasHolidayConfig(setting) {
  return !!setting && setting.ranges.length > 0 && setting.amountPerDay > 0;
}
function hasFullAttendanceConfig(setting, stopDays) {
  return !!setting || Array.isArray(stopDays) && stopDays.length > 0;
}
function calcHolidayBonus(setting, dayStatus) {
  if (!hasHolidayConfig(setting)) return 0;
  const days = holidayDaySet(setting);
  let attended = 0;
  for (const d of days) {
    const st = dayStatus.get(d);
    if (st === "full" || st === "half") attended += 1;
  }
  const total = attended * setting.amountPerDay;
  return Number(total.toFixed(2));
}
function calcFullAttendance(setting, stopDays, dayStatus) {
  const base = setting?.baseAmount ?? FULL_ATTENDANCE_DEFAULT_BASE;
  const stop = new Set(Array.isArray(stopDays) ? stopDays : []);
  let violations = 0;
  for (const [day, st] of dayStatus) {
    if (stop.has(day)) continue;
    if (VIOLATION_STATUSES.includes(st)) violations += 1;
  }
  if (violations > FULL_ATTENDANCE_MAX_VIOLATIONS) return { bonus: 0, violations };
  const bonus = Math.max(0, base - FULL_ATTENDANCE_DEDUCT_PER_TIME * violations);
  return { bonus: Number(bonus.toFixed(2)), violations };
}

// src/services/perfDeduction.ts
function getPerfDeduction(store, monthKey, name) {
  const v = store[monthKey]?.[name]?.total;
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}
var DATE_RE = /(\d{4})\s*[\/\-年]\s*(\d{1,2})\s*[\/\-月]\s*(\d{1,2})\s*日?/;
var AMOUNT_RE = /(?:扣除|扣)\s*绩效\s*([0-9]+(?:\.[0-9]+)?)\s*元/;
var REASON_RE = /(?:事由|原因)\s*[:：]\s*([^；;\n]+)/;
function isNameToken(s) {
  const t = s.trim();
  if (!t || t.length > 12) return false;
  if (/元|绩效|扣除|处罚|\/|人/.test(t)) return false;
  return /^[\u4e00-\u9fa5A-Za-z·]+$/.test(t);
}
function parseDeductionLine(line) {
  const raw = line.trim();
  if (!raw) return null;
  const dm = DATE_RE.exec(raw);
  if (!dm) {
    return {
      raw,
      date: "",
      monthKey: "",
      items: [],
      error: "\u672A\u8BC6\u522B\u5230\u65E5\u671F\uFF08\u683C\u5F0F\u5982 2026/10/14\uFF09"
    };
  }
  const y = Number(dm[1]);
  const mo = Number(dm[2]);
  const d = Number(dm[3]);
  if (!(mo >= 1 && mo <= 12) || !(d >= 1 && d <= 31)) {
    return { raw, date: "", monthKey: "", items: [], error: "\u65E5\u671F\u975E\u6CD5" };
  }
  const date = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const monthKey = `${y}-${mo}`;
  const rawBody = raw.replace(dm[0], " ");
  const rm = REASON_RE.exec(rawBody);
  const reason = rm ? rm[1].trim() : "";
  const body = rm ? rawBody.replace(rm[0], " ") : rawBody;
  const parts = body.split(/[、,，;；\s]+/).map((s) => s.trim()).filter(Boolean);
  const items = [];
  let buffer = [];
  let perPerson = 0;
  for (const part of parts) {
    const am = AMOUNT_RE.exec(part);
    if (am) {
      const amount = Number(am[1]);
      if (!(amount > 0)) continue;
      const head = part.slice(0, am.index).replace(/[、,，;；\s]+$/, "").trim();
      const perPersonStyle = /元\s*\/\s*人/.test(part);
      if (perPersonStyle) {
        perPerson = amount;
        continue;
      }
      if (head && isNameToken(head)) {
        for (const b of buffer) items.push({ name: b, amount });
        buffer = [];
        items.push({ name: head, amount });
      } else if (buffer.length > 0) {
        for (const b of buffer) items.push({ name: b, amount });
        buffer = [];
      } else {
        perPerson = perPerson || amount;
      }
    } else if (isNameToken(part)) {
      buffer.push(part);
    }
  }
  if (buffer.length > 0 && perPerson > 0) {
    for (const b of buffer) items.push({ name: b, amount: perPerson });
    buffer = [];
  }
  if (items.length === 0) {
    return { raw, date, monthKey, items: [], error: "\u672A\u8BC6\u522B\u5230\u300C\u59D3\u540D + \u6263\u9664\u7EE9\u6548\u91D1\u989D\u300D" };
  }
  return { raw, date, monthKey, items, ...reason ? { reason } : {} };
}
function parseDeductionText(text) {
  return text.split(/\r?\n/).map((l) => parseDeductionLine(l)).filter((x) => x !== null);
}
function applyParsedDeductions(store, lines) {
  const next = {};
  for (const [mk, byName] of Object.entries(store)) {
    next[mk] = {};
    for (const [name, p] of Object.entries(byName)) {
      next[mk][name] = { total: p.total, entries: [...p.entries] };
    }
  }
  const deltaAcc = /* @__PURE__ */ new Map();
  let appliedLines = 0;
  for (const line of lines) {
    if (line.error || !line.monthKey || line.items.length === 0) continue;
    appliedLines += 1;
    const reason = (line.reason || "").trim();
    for (const it of line.items) {
      const name = it.name.trim();
      if (!name || !(it.amount > 0)) continue;
      const byName = next[line.monthKey] || {};
      const cur = byName[name] || { total: 0, entries: [] };
      cur.entries = [...cur.entries, reason ? { date: line.date, amount: it.amount, reason } : { date: line.date, amount: it.amount }];
      cur.total = Number((cur.total + it.amount).toFixed(2));
      byName[name] = cur;
      next[line.monthKey] = byName;
      const key = `${line.monthKey}${name}`;
      deltaAcc.set(key, Number(((deltaAcc.get(key) ?? 0) + it.amount).toFixed(2)));
    }
  }
  const deltas = [];
  for (const [key, delta] of deltaAcc) {
    const [monthKey, name] = key.split("");
    const person = next[monthKey]?.[name];
    deltas.push({
      monthKey,
      name,
      delta,
      total: person?.total ?? delta,
      entries: (person?.entries ?? []).map((e) => ({ ...e }))
    });
  }
  deltas.sort((a, b) => a.monthKey === b.monthKey ? a.name.localeCompare(b.name, "zh") : a.monthKey.localeCompare(b.monthKey));
  return { store: next, deltas, appliedLines, touchedCount: deltas.length };
}
function deductionMemoContent(monthKey, name) {
  return `\u7EE9\u6548\u8003\u6838\u7D2F\u79EF\u6263\u9664\uFF5C${monthKey}\uFF5C${name}`;
}

// src/services/totalWageCustomColumns.ts
function getWageCustomValue(store, monthKey, name, colId) {
  const v = store[monthKey]?.[name]?.[colId];
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}
function setWageCustomValue(store, monthKey, name, colId, value) {
  const safe = typeof value === "number" && Number.isFinite(value) ? value : 0;
  const byMonth = store[monthKey] || {};
  const byName = byMonth[name] || {};
  return {
    ...store,
    [monthKey]: {
      ...byMonth,
      [name]: { ...byName, [colId]: safe }
    }
  };
}
function sumIncludedCustomColumns(cols, store, monthKey, name) {
  let sum = 0;
  for (const c of cols) {
    if (!c.includeInTotal) continue;
    const v = getWageCustomValue(store, monthKey, name, c.id);
    sum += c.subtract ? -v : v;
  }
  return Number(sum.toFixed(2));
}

// src/services/teamLeaderWage.ts
function n(v) {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}
function calcLeaderWageMonthly(args) {
  const { leaderName, department, year, month, stageRecords, employees, attendanceRecords, coefficient, isExcludedFromAvg } = args;
  const daily = /* @__PURE__ */ new Map();
  if (!department) return { daily, total: 0 };
  const leader = (leaderName || "").trim();
  if (!leader) return { daily, total: 0 };
  const monthPrefix = `${year}-${String(month).padStart(2, "0")}`;
  const deptByName = /* @__PURE__ */ new Map();
  const nameById = /* @__PURE__ */ new Map();
  for (const e of employees) {
    const nm = (e.name || "").trim();
    if (!nm) continue;
    if (!deptByName.has(nm)) deptByName.set(nm, e.department || "");
    if (e.id) nameById.set(e.id, nm);
  }
  const leaderAttendDays = /* @__PURE__ */ new Set();
  for (const a of attendanceRecords) {
    if (typeof a.date !== "string" || !a.date.startsWith(monthPrefix)) continue;
    if (a.status !== "full" && a.status !== "half") continue;
    if (nameById.get(a.employeeId) !== leader) continue;
    const day = Number(a.date.slice(8, 10));
    if (Number.isFinite(day) && day > 0) leaderAttendDays.add(day);
  }
  if (leaderAttendDays.size === 0) return { daily, total: 0 };
  const dayWage = /* @__PURE__ */ new Map();
  const dayNames = /* @__PURE__ */ new Map();
  for (const r of stageRecords) {
    if (r.year !== year || r.month !== month) continue;
    const nm = (r.name || "").trim();
    if (!nm || nm === leader) continue;
    if (deptByName.get(nm) !== department) continue;
    if (isExcludedFromAvg?.(r)) continue;
    const day = r.day;
    if (!Number.isFinite(day) || day <= 0) continue;
    dayWage.set(day, n(dayWage.get(day)) + n(r.dailyWage));
    let set = dayNames.get(day);
    if (!set) {
      set = /* @__PURE__ */ new Set();
      dayNames.set(day, set);
    }
    set.add(nm);
  }
  let total = 0;
  for (const day of leaderAttendDays) {
    const wage = n(dayWage.get(day));
    if (wage <= 0) continue;
    const cnt = dayNames.get(day)?.size ?? 0;
    if (cnt <= 0) continue;
    const value = Number((wage / cnt * n(coefficient)).toFixed(2));
    if (value === 0) continue;
    daily.set(day, value);
    total += value;
  }
  return { daily, total: Number(total.toFixed(2)) };
}

// src/data/stagePhase3Groups.ts
var DEFAULT_PHASE3_GROUPS = [
  "\u6414\u83CC\u4E00\u7EC4",
  "\u6414\u83CC\u4E8C\u7EC4",
  "\u6414\u83CC\u4E09\u7EC4",
  "\u6414\u83CC\u56DB\u7EC4",
  "\u6414\u83CC\u4E94\u7EC4",
  "\u6414\u83CC\u516D\u7EC4"
].map((name, i) => ({ id: `p3g-${i + 1}`, name, members: [] }));
var MIN_GROUPS = DEFAULT_PHASE3_GROUPS.length;

// src/data/stagePiecework.ts
var DEFAULT_GROUP_LEADER_COEFFICIENT = 1.1;
var TEAM_LEADER_CHANGED_EVENT = "mogu-team-leader-change";
var HARVEST_DEFAULT_GROUP_NAMES = [
  "\u91C7\u6536\u4E00\u7EC4",
  "\u91C7\u6536\u4E8C\u7EC4",
  "\u91C7\u6536\u4E09\u7EC4",
  "\u91C7\u6536\u56DB\u7EC4",
  "\u91C7\u6536\u4E94\u7EC4",
  "\u91C7\u6536\u516D\u7EC4",
  "\u91C7\u6536\u4E03\u7EC4",
  "\u91C7\u6536\u516B\u7EC4",
  "\u91C7\u6536\u4E5D\u7EC4",
  "\u91C7\u6536\u5341\u7EC4",
  "\u91C7\u6536\u5341\u4E00\u7EC4",
  "\u91C7\u6536\u5341\u4E8C\u7EC4"
];
var DEFAULT_HARVEST_GROUPS = HARVEST_DEFAULT_GROUP_NAMES.map((name, i) => ({
  id: `hg-${i + 1}`,
  name,
  members: ["", "", ""]
  // 每组默认 3 人（空名占位）
}));
var DAYS_BAGGING_TO_FRUIT = 1 + 23 + 50 + 28;
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  DEFAULT_GROUP_LEADER_COEFFICIENT,
  FULL_ATTENDANCE_DEDUCT_PER_TIME,
  FULL_ATTENDANCE_DEFAULT_BASE,
  FULL_ATTENDANCE_MAX_VIOLATIONS,
  TEAM_LEADER_CHANGED_EVENT,
  VIOLATION_STATUSES,
  applyParsedDeductions,
  calcFullAttendance,
  calcHolidayBonus,
  calcLeaderWageMonthly,
  deductionMemoContent,
  getPerfDeduction,
  getWageCustomValue,
  hasFullAttendanceConfig,
  hasHolidayConfig,
  holidayDaySet,
  parseDeductionLine,
  parseDeductionText,
  productionStageOf,
  setWageCustomValue,
  sumIncludedCustomColumns
});
