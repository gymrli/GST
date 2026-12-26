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

// docs/qa-0921-hardshare-entry.ts
var qa_0921_hardshare_entry_exports = {};
__export(qa_0921_hardshare_entry_exports, {
  calcDailyWage: () => calcDailyWage,
  calcFrontRowWage: () => calcFrontRowWage,
  calcHardShareWage: () => calcHardShareWage,
  calcPositionModeWage: () => calcPositionModeWage,
  isHardSharePosition: () => isHardSharePosition,
  isMultiHeadcountPosition: () => isMultiHeadcountPosition
});
module.exports = __toCommonJS(qa_0921_hardshare_entry_exports);

// src/data/stagePiecework.ts
var BAGS_PER_BASKET = 12;
function convertQuantity(quantity, fromUnit, toUnit) {
  if (fromUnit === toUnit) return quantity;
  if (fromUnit === "\u888B" && toUnit === "\u6846") return quantity / BAGS_PER_BASKET;
  if (fromUnit === "\u6846" && toUnit === "\u888B") return quantity * BAGS_PER_BASKET;
  return quantity;
}
function calcDailyWage(quantity, positionName, stageKey, prices, recordUnit, overridePrice) {
  const stagePrices = prices[stageKey];
  if (!stagePrices) return 0;
  const pos = stagePrices.find((p) => p.name === positionName);
  if (!pos) return 0;
  const price = isValidOverridePrice(overridePrice) ? overridePrice : pos.price;
  const convertedQty = recordUnit ? convertQuantity(quantity, recordUnit, pos.unit) : quantity;
  return Number((convertedQty * price).toFixed(2));
}
function isValidOverridePrice(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}
function isMultiHeadcountPosition(p) {
  return !!p && typeof p.multiHeadcount === "number" && p.multiHeadcount >= 2 && p.multiHeadcount <= 10;
}
function calcPositionModeWage(params) {
  const { quantity, positionName, stageKey, prices, recordUnit, attendCount, formula = "v2" } = params;
  const pos = prices[stageKey]?.find((p) => p.name === positionName);
  if (!pos || !isMultiHeadcountPosition(pos) || attendCount <= 0) return 0;
  const convertedQty = recordUnit ? convertQuantity(quantity, recordUnit, pos.unit) : quantity;
  const unitPrice = formula === "v1" ? pos.price * pos.multiHeadcount / attendCount : pos.price / attendCount;
  return Number((convertedQty * unitPrice).toFixed(2));
}
function isHardSharePosition(p) {
  return !!p && p.unit === "\u67B6";
}
function calcHardShareWage(params) {
  const { quantity, positionName, stageKey, prices, recordUnit, attendCount, overridePrice } = params;
  const pos = prices[stageKey]?.find((p) => p.name === positionName);
  if (!pos || attendCount <= 0) return 0;
  const price = isValidOverridePrice(overridePrice) ? overridePrice : pos.price;
  const convertedQty = recordUnit ? convertQuantity(quantity, recordUnit, pos.unit) : quantity;
  return Number((convertedQty / attendCount * price).toFixed(2));
}
function calcFrontRowWage(params) {
  const { quantity, positionName, stageKey, prices, recordUnit, attendCount, overridePrice } = params;
  const pos = prices[stageKey]?.find((p) => p.name === positionName);
  if (!pos) return 0;
  if (isMultiHeadcountPosition(pos)) {
    return calcPositionModeWage({
      quantity,
      positionName,
      stageKey,
      prices,
      recordUnit,
      attendCount,
      formula: "v2"
    });
  }
  if (isHardSharePosition(pos)) {
    return attendCount > 0 ? calcHardShareWage({ quantity, positionName, stageKey, prices, recordUnit, attendCount, overridePrice }) : calcDailyWage(quantity, positionName, stageKey, prices, recordUnit, overridePrice);
  }
  return calcDailyWage(quantity, positionName, stageKey, prices, recordUnit, overridePrice);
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
var DAYS_BAGGING_TO_FRUIT = 1 + 23 + 50 + 28;
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  calcDailyWage,
  calcFrontRowWage,
  calcHardShareWage,
  calcPositionModeWage,
  isHardSharePosition,
  isMultiHeadcountPosition
});
