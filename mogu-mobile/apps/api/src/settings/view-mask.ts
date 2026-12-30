import { ViewSettings } from './view-settings.service';

/**
 * 员工端脱敏（服务端强制）
 * ------------------------------------------------------------------
 * 只在员工自己的三个只读接口（/overview、/attendance、/piecework）调用；
 * 管理岗/班长下钻接口（/admin/employees/:empId/...）**不脱敏**。
 *
 * 被关闭的项不返回真实值（置 null / 空数组），避免员工用抓包绕过界面。
 */

function maskOverview(payload: any, s: ViewSettings) {
  return {
    ...payload,
    metrics: s.personalOutput ? payload.metrics : [],
    pieceworkQty: s.personalOutput ? payload.pieceworkQty : null,
    pieceworkUnit: s.personalOutput ? payload.pieceworkUnit : '',
    pieceworkWage: s.pieceworkWage ? payload.pieceworkWage : null,
    stageBreakdown: (payload.stageBreakdown || []).map((x: any) => ({
      ...x,
      qty: s.personalOutput ? x.qty : null,
      wage: s.pieceworkWage ? x.wage : null,
    })),
    viewSettings: s,
  };
}

function maskPiecework(payload: any, s: ViewSettings) {
  const summary = payload.summary || {};
  return {
    ...payload,
    rows: (payload.rows || []).map((r: any) => ({
      ...r,
      myQty: s.personalOutput ? r.myQty : null,
      groupQty: s.groupOutput ? r.groupQty : null,
      groupPeople: s.headcount ? r.groupPeople : null,
      myWage: s.pieceworkWage ? r.myWage : null,
    })),
    summary: {
      ...summary,
      totalQty: s.personalOutput ? summary.totalQty : null,
      totalWage: s.pieceworkWage ? summary.totalWage : null,
      byStage: (summary.byStage || []).map((x: any) => ({
        ...x,
        qty: s.personalOutput ? x.qty : null,
        wage: s.pieceworkWage ? x.wage : null,
      })),
    },
    viewSettings: s,
  };
}

function withViewSettings<T extends object>(payload: T, s: ViewSettings) {
  return { ...payload, viewSettings: s };
}

export const mask = {
  overview: maskOverview,
  piecework: maskPiecework,
  attendance: withViewSettings,
};
