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

// docs/qa-0921-roomout-entry.ts
var qa_0921_roomout_entry_exports = {};
__export(qa_0921_roomout_entry_exports, {
  calcMonitorProductionStats: () => calcMonitorProductionStats
});
module.exports = __toCommonJS(qa_0921_roomout_entry_exports);

// src/data/stagePiecework.ts
var BAGS_PER_BASKET = 12;
function makeDefaultQuantityKey(stageKey, year, month, day) {
  return `${stageKey}|${year}-${month}-${day}`;
}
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
var DEFAULT_DRYING_RATE_PERCENT = 11.29;
function getStoredMonthDryingRate(map, year, month) {
  let bestDay = -1;
  let bestVal;
  for (const key of Object.keys(map)) {
    const parts = key.split("-");
    if (parts.length !== 3) continue;
    if (!/^\d+$/.test(parts[0]) || !/^\d+$/.test(parts[1]) || !/^\d+$/.test(parts[2])) continue;
    if (Number(parts[0]) !== year || Number(parts[1]) !== month) continue;
    const dayNum = Number(parts[2]);
    if (dayNum < 1 || dayNum > 31) continue;
    const val = map[key];
    if (typeof val !== "number" || val < 0) continue;
    if (dayNum > bestDay) {
      bestDay = dayNum;
      bestVal = val;
    }
  }
  return bestVal;
}
function getMonthDryingRate(map, year, month) {
  for (let i = 0; i <= 24; i++) {
    const totalMonths = year * 12 + (month - 1) - i;
    const y = Math.floor(totalMonths / 12);
    const m = totalMonths % 12 + 1;
    const v = getStoredMonthDryingRate(map, y, m);
    if (typeof v === "number") return v;
  }
  return DEFAULT_DRYING_RATE_PERCENT;
}
var DAYS_BAGGING_TO_FRUIT = 1 + 23 + 50 + 28;
var KG_PER_BAG_EXPECTED = 0.793;
function addDays(y, m, d, days) {
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return { year: dt.getFullYear(), month: dt.getMonth() + 1, day: dt.getDate() };
}
function getExpectedFruitingDate(y, m, d) {
  return addDays(y, m, d, DAYS_BAGGING_TO_FRUIT);
}

// src/services/stageQtySource.ts
function getDaysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}
function recordQtyInBags(r) {
  const rec = r;
  const qty = Number(rec.quantity) || 0;
  if (qty <= 0) return 0;
  const unit = rec.unit;
  if (unit === "\u888B") return qty;
  if (unit === "\u6846") return qty * BAGS_PER_BASKET;
  return 0;
}
function recordDayContribution(r, stage, year, month) {
  if (r.stageKey !== stage) return 0;
  if (r.year !== year || r.month !== month) return 0;
  if (r.isOnLeave === true) return 0;
  return recordQtyInBags(r);
}
function sumStageRecordsOfDay(records, stage, year, month, day) {
  let max = 0;
  for (const r of records) {
    if (r.day !== day) continue;
    const bags = recordDayContribution(r, stage, year, month);
    if (bags > max) max = bags;
  }
  return max;
}
function resolveStageDayQty(params) {
  const { qtyMap, records, stage, year, month, day } = params;
  const def = qtyMap[makeDefaultQuantityKey(stage, year, month, day)];
  if (typeof def === "number" && def > 0) return def;
  return sumStageRecordsOfDay(records, stage, year, month, day);
}
function sumStageQtyMonth(params) {
  const { qtyMap, records, stage, year, month } = params;
  const total = getDaysInMonth(year, month);
  const dayRecordMap = /* @__PURE__ */ new Map();
  for (const r of records) {
    const bags = recordDayContribution(r, stage, year, month);
    if (bags <= 0) continue;
    const cur = dayRecordMap.get(r.day) || 0;
    if (bags > cur) dayRecordMap.set(r.day, bags);
  }
  let sum = 0;
  for (let d = 1; d <= total; d++) {
    const def = qtyMap[makeDefaultQuantityKey(stage, year, month, d)];
    if (typeof def === "number" && def > 0) {
      sum += def;
      continue;
    }
    sum += dayRecordMap.get(d) || 0;
  }
  return sum;
}

// src/services/monitorStats.ts
function round2(n) {
  return Number(n.toFixed(2));
}
function calcMonitorProductionStats(input) {
  const { year, month, snapshot } = input;
  const day = input.day;
  const isDayMode = typeof day === "number" && Number.isInteger(day) && day >= 1 && day <= 31;
  const daysInMonth = new Date(year, month, 0).getDate();
  const qtyMap = snapshot.defaultQuantities || {};
  const stageRecords = snapshot.stagePieceworkRecords || [];
  const sumStageDefault = (stage) => {
    if (isDayMode) {
      return resolveStageDayQty({ qtyMap, records: stageRecords, stage, year, month, day });
    }
    return sumStageQtyMonth({ qtyMap, records: stageRecords, stage, year, month });
  };
  const lrBagging = sumStageDefault("phase1");
  const lrInoculation = sumStageDefault("phase2");
  const lrScratch = sumStageDefault("phase3");
  const harvestStageRecords = (snapshot.stagePieceworkRecords || []).filter((r) => r.stageKey === "harvest");
  const dailyHarvestQty = new Array(daysInMonth + 1).fill(0);
  {
    const seenGroups = /* @__PURE__ */ new Set();
    for (const r of harvestStageRecords) {
      if (r.year !== year || r.month !== month) continue;
      const gk = `${r.groupId}|${r.year}-${r.month}-${r.day}`;
      if (seenGroups.has(gk)) continue;
      seenGroups.add(gk);
      dailyHarvestQty[r.day] = (dailyHarvestQty[r.day] || 0) + (r.batchPrimaryTotalYield || 0) + (r.batchSecondaryTotalYield || 0);
    }
  }
  const lrHarvest = isDayMode ? dailyHarvestQty[day] || 0 : dailyHarvestQty.reduce((s, v) => s + v, 0);
  const rateMap = snapshot.dryingRates || {};
  const monthRate = getMonthDryingRate(rateMap, year, month);
  const lrDry = isDayMode ? (dailyHarvestQty[day] || 0) * monthRate / 100 : lrHarvest * monthRate / 100;
  const lrExpected = lrInoculation * KG_PER_BAG_EXPECTED;
  let lrRoomOutbound = 0;
  {
    const posPrices = snapshot.positionPrices || {};
    const dryingPosUnit = /* @__PURE__ */ new Map();
    for (const p of posPrices.drying || []) {
      if (p && typeof p.name === "string") dryingPosUnit.set(p.name, p.unit);
    }
    const dayBagsMap = /* @__PURE__ */ new Map();
    for (const r of stageRecords) {
      if (r.stageKey !== "drying") continue;
      if (r.year !== year || r.month !== month) continue;
      if (r.isOnLeave === true) continue;
      const rec = r;
      const posUnit = dryingPosUnit.get(rec.position || "");
      const isBasketPriced = posUnit ? posUnit === "\u6846" : rec.unit === "\u6846";
      if (!isBasketPriced) continue;
      const qty = Number(rec.quantity) || 0;
      if (qty <= 0) continue;
      const bags = rec.unit === "\u6846" ? qty * BAGS_PER_BASKET : rec.unit === "\u888B" ? qty : 0;
      if (bags <= 0) continue;
      const cur = dayBagsMap.get(r.day) || 0;
      if (bags > cur) dayBagsMap.set(r.day, bags);
    }
    lrRoomOutbound = isDayMode ? dayBagsMap.get(day) || 0 : Array.from(dayBagsMap.values()).reduce((s, v) => s + v, 0);
  }
  let fruitingWindow = null;
  if (isDayMode) {
    const dayQty = qtyMap[makeDefaultQuantityKey("phase1", year, month, day)] || 0;
    if (dayQty > 0) {
      const point = getExpectedFruitingDate(year, month, day);
      fruitingWindow = { start: point, end: point };
    }
  } else {
    let firstBaggingDay = null;
    let lastBaggingDay = null;
    for (let d = 1; d <= daysInMonth; d++) {
      const v = qtyMap[makeDefaultQuantityKey("phase1", year, month, d)] || 0;
      if (v > 0) {
        if (firstBaggingDay === null) firstBaggingDay = d;
        lastBaggingDay = d;
      }
    }
    fruitingWindow = firstBaggingDay !== null && lastBaggingDay !== null ? {
      start: getExpectedFruitingDate(year, month, firstBaggingDay),
      end: getExpectedFruitingDate(year, month, lastBaggingDay)
    } : null;
  }
  return {
    lrBagging: round2(lrBagging),
    lrInoculation: round2(lrInoculation),
    lrScratch: round2(lrScratch),
    lrHarvest: round2(lrHarvest),
    lrDry: round2(lrDry),
    lrRoomOutbound: round2(lrRoomOutbound),
    lrExpected: round2(lrExpected),
    fruitingWindow,
    dailyHarvestQty,
    daysInMonth
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  calcMonitorProductionStats
});
