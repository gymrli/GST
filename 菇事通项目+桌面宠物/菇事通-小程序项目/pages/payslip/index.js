/**
 * 我的工资条（2026-12-24 新增）
 * ------------------------------------------------------------------
 * 数据来自电脑端文员通过「总工资核算 → 工资条」下发的月份工资条
 * （不是实时总工资核算）。默认投射规则：
 *   - 工资条对应项为 0（或空 / “—”）时不显示该项；
 *   - 页面显示明显提示：如需查看详细内容→请本人使用微信搜索打开小程序【菇事通】进行查阅。
 */
var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var auth = require('../../utils/auth.js');
var req = require('../../utils/request.js');
var F = require('../../utils/format.js');

var DETAIL_TIP = '如需查看详细内容→请本人使用微信搜索打开小程序【菇事通】进行查阅。';

var GROUP_LABELS = { attendance: '出勤信息', wage: '工资核算', basic: '基础信息' };
var GROUP_ORDER = ['attendance', 'wage', 'basic'];

function pick(v) {
  return String(v == null ? '' : v).trim();
}

/** 金额/数值为 0 或空 → 视为空项，不展示 */
function isZeroValue(v) {
  var s = pick(v);
  if (!s || s === '-' || s === '—' || s === '--') return true;
  var cleaned = s.replace(/[,，\s¥￥元]/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return false;
  return Number(cleaned) === 0;
}

/** 明细 → 分组展示行（过滤 0 项） */
function buildGroups(items) {
  var map = {};
  var list = items || [];
  for (var i = 0; i < list.length; i++) {
    var it = list[i] || {};
    var label = pick(it.label);
    if (!label) continue;
    if (isZeroValue(it.value)) continue;
    var g = pick(it.group) || 'other';
    if (!map[g]) map[g] = [];
    map[g].push({ key: g + '-' + i, label: label, value: it.value == null ? '' : String(it.value) });
  }
  var keys = Object.keys(map).sort(function (a, b) {
    var ia = GROUP_ORDER.indexOf(a);
    var ib = GROUP_ORDER.indexOf(b);
    if (ia < 0) ia = 99;
    if (ib < 0) ib = 99;
    return ia - ib;
  });
  return keys.map(function (k) {
    return { key: k, title: GROUP_LABELS[k] || '其他', lines: map[k] };
  });
}

Page({
  data: {
    themeKey: 'default',
    themeStyle: '',
    detailTip: DETAIL_TIP,
    /** 已下发月份列表（倒序）:[{ month, label, active }] */
    months: [],
    month: '',
    hasMonths: false,
    hasCurrent: false,
    loading: true,
    err: '',
    emptyTitle: '',
    emptyDesc: '',
    view: {
      title: '',
      monthText: '',
      publishedText: '',
      name: '',
      deptLine: '',
      showTotal: false,
      totalText: '',
      noItems: false,
      groups: []
    }
  },

  onLoad: function () {
    if (!auth.requireLogin()) return;
  },

  onShow: function () {
    if (!auth.requireLogin()) return;
    theme.applyPageTheme(this, store.getThemeKey());
    this.load();
  },

  onPullDownRefresh: function () {
    var self = this;
    this.load().then(function () {
      wx.stopPullDownRefresh();
    });
  },

  load: function () {
    var self = this;
    var token = store.getToken();
    if (!token) return Promise.resolve();
    var month = this.data.month;

    var seq = (this._seq || 0) + 1;
    this._seq = seq;
    this.setData({ loading: true, err: '' });

    return req.api.payslipMy(token, month || undefined).then(function (res) {
      if (seq !== self._seq) return;
      var r = res || {};
      var months = r.months || [];
      var cur = r.current || null;
      var activeMonth = (cur && cur.month) || month || (months[0] && months[0].month) || '';
      var monthsView = months.map(function (m) {
        return { month: m.month, label: F.monthLabel(m.month), active: m.month === activeMonth };
      });

      var view = self.data.view;
      var hasCurrent = false;
      var emptyTitle = '';
      var emptyDesc = '';

      if (months.length === 0) {
        emptyTitle = '暂无已下发的工资条';
        emptyDesc = '文员通过电脑端下发工资条后，会显示在这里';
      } else if (!cur) {
        if (r.reason === 'not_found') {
          emptyTitle = F.monthLabel(activeMonth) + '工资条未包含你的信息';
          emptyDesc = '请核对人员档案里的姓名与手机号，或联系生产文员';
        } else {
          emptyTitle = F.monthLabel(activeMonth) + '暂无工资条';
          emptyDesc = '请切换到其它已下发月份查看';
        }
      } else {
        hasCurrent = true;
        var groups = buildGroups(cur.items);
        view = {
          title: pick(cur.title) || (F.monthLabel(cur.month) + '工资条'),
          monthText: F.monthLabel(cur.month),
          publishedText: F.fmtSnapshot(cur.publishedAt),
          name: pick(cur.name) || '—',
          deptLine: [pick(cur.department), pick(cur.position)].filter(Boolean).join(' · '),
          showTotal: !isZeroValue(cur.total),
          totalText: '¥' + pick(cur.total),
          noItems: groups.length === 0,
          groups: groups
        };
      }

      self.setData({
        months: monthsView,
        month: activeMonth,
        hasMonths: months.length > 0,
        hasCurrent: hasCurrent,
        view: view,
        emptyTitle: emptyTitle,
        emptyDesc: emptyDesc,
        loading: false,
        err: ''
      });
    }).catch(function (err) {
      if (seq !== self._seq) return;
      if (req.isSessionDead(err)) return;
      self.setData({
        loading: false,
        err: req.friendlyError(err, '工资条加载失败，请稍后重试')
      });
    });
  },

  retry: function () {
    this.load();
  },

  onMonthTap: function (e) {
    var m = pick(e.currentTarget.dataset.month);
    if (!m || this.data.loading || m === this.data.month) return;
    this.setData({ month: m });
    this.load();
  },

  goBack: function () {
    if (getCurrentPages().length > 1) {
      wx.navigateBack();
    } else {
      wx.switchTab({ url: '/pages/mine/index' });
    }
  }
});
