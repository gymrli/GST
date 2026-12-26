var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var auth = require('../../utils/auth.js');
var req = require('../../utils/request.js');
var F = require('../../utils/format.js');
var V = require('../../utils/view.js');

var ALL_TABS = [
  { key: 'overview', label: '概览' },
  { key: 'attendance', label: '考勤' },
  { key: 'piecework', label: '计件' }
];

/** 模板里的月份条由页面统一提供，这里关掉模板自带的，避免出现两条 */
function hideMonth(view) {
  view.hideMonth = true;
  return view;
}

function buildDept(target, empId) {
  var dept = (target && target.department) || '部门未填写';
  return empId ? dept + '　·　' + empId : dept;
}

/** 紧急信息弹窗展示行：缺失项统一显示「—」 */
function buildEmergencyRows(info) {
  var d = info || {};
  var pick = function (v) {
    var s = String(v == null ? '' : v).trim();
    return s || '—';
  };
  return [
    { label: '员工姓名', value: pick(d.name) },
    { label: '联系电话', value: pick(d.phone) },
    { label: '身份证号码', value: pick(d.idCard) },
    { label: '紧急联系人', value: pick(d.emergencyContact) },
    { label: '紧急联系电话', value: pick(d.emergencyPhone) }
  ];
}

/** 复制文本：与电脑端「一键复制紧急信息」排版一致（一行一项） */
function buildEmergencyText(rows) {
  var lines = [];
  for (var i = 0; i < rows.length; i++) {
    lines.push(rows[i].label + '：' + rows[i].value);
  }
  return lines.join('\n');
}

Page({
  data: {
    themeKey: 'default',
    themeStyle: '',
    empId: '',
    target: {},
    deptLine: '',
    /** 2026-12-15：离职人员历史查询 —— 头部徽标与默认月份 */
    resigned: false,
    resignationDate: '',
    /** 2026-12-15：紧急信息（仅管理岗可见/可复制） */
    showEmergency: false,
    emergencyOpen: false,
    emergencyRows: [],
    emergencyLoading: false,
    emergencyErr: '',
    tabs: ALL_TABS,
    which: 'overview',
    month: '',
    monthLabel: '',
    loading: true,
    err: '',
    fatal: false,
    fatalMsg: '',
    overview: { metrics: [], stats: [], breakdown: [], empty: true, hideMonth: true },
    attendance: { cells: [], legend: [], summaryRows: [], empty: true, hideMonth: true },
    piecework: { rows: [], byStage: [], empty: true, hideMonth: true }
  },

  onLoad: function (query) {
    if (!auth.requireAdmin()) return;
    // 2026-12-18：班长也可查本车间人员的产量/计件工资/加班 → 概览与计件对班长开放（服务端按部门限权）
    var tabs = ALL_TABS;
    var resignationDate = String(query.resignationDate || '').trim();
    var resigned = query.resigned === '1' || !!resignationDate;
    // 离职人员默认落在离职当月（历史记录集中在那里），在职人员默认当月；之后可手动翻月
    var m = /^(\d{4}-\d{2})/.exec(resignationDate);
    var month = m ? m[1] : F.currentMonth();
    var target = {
      name: query.name || '',
      position: query.position || '',
      department: query.department || ''
    };
    this.setData({
      empId: query.empId || '',
      target: target,
      deptLine: buildDept(target, query.empId || ''),
      resigned: resigned,
      resignationDate: resignationDate,
      showEmergency: store.isAdmin(),
      tabs: tabs,
      which: 'overview',
      month: month,
      monthLabel: F.monthLabel(month)
    });

    if (query.name) {
      wx.setNavigationBarTitle({ title: query.name });
    }
  },

  onShow: function () {
    if (!auth.requireAdmin()) return;
    theme.applyPageTheme(this, store.getThemeKey());
    this.load();
  },

  load: function () {
    var self = this;
    var token = store.getToken();
    var empId = this.data.empId;
    var month = this.data.month;
    var which = this.data.which;

    if (!empId) {
      this.setData({ loading: false, fatal: true, fatalMsg: '缺少员工工号，请返回名单重新进入' });
      return;
    }

    var seq = (this._seq || 0) + 1;
    this._seq = seq;
    this.setData({ loading: true, err: '', fatal: false, fatalMsg: '' });

    var p = theme.getPalette(this.data.themeKey);
    var fn = which === 'overview' ? req.adminApi.overview
      : which === 'attendance' ? req.adminApi.attendance
      : req.adminApi.piecework;

    fn(token, empId, month).then(function (res) {
      if (seq !== self._seq) return;
      var patch = { loading: false, err: '' };

      if (which === 'overview') {
        patch.overview = hideMonth(V.prepareOverview(res, p));
        if (res && res.employee) {
          var target = {
            name: res.employee.name || self.data.target.name,
            position: res.employee.position || self.data.target.position,
            department: res.employee.department || self.data.target.department
          };
          patch.target = target;
          patch.deptLine = buildDept(target, empId);
          // 2026-12-15：概览返回的离职信息最权威，回写头部徽标
          var rDate = String(res.employee.resignationDate || '').trim();
          patch.resigned = res.employee.resigned === true || !!rDate;
          patch.resignationDate = rDate || self.data.resignationDate || '';
          if (target.name) {
            wx.setNavigationBarTitle({ title: target.name });
          }
        }
      } else if (which === 'attendance') {
        // 缓存原始数据，点日历某天时可以本地重算，不用再打接口
        self._attendanceRaw = res;
        patch.attendance = hideMonth(V.prepareAttendance(res, p, self._picked));
      } else {
        patch.piecework = hideMonth(V.preparePiecework(res, p));
      }

      self.setData(patch);
    }).catch(function (err) {
      if (seq !== self._seq) return;
      if (req.isSessionDead(err)) return;
      var code = err && err.code;
      // 已离职 / 无权限：终止性错误，不再给「重试」
      if (code === 'EMPLOYEE_NOT_ACTIVE' || code === 'FORBIDDEN' || code === 'NOT_ADMIN') {
        self.setData({
          loading: false,
          fatal: true,
          fatalMsg: req.friendlyError(err, '该员工不在职，或当前账号没有查看权限')
        });
        return;
      }
      self.setData({
        loading: false,
        err: req.friendlyError(err, '加载失败，请稍后重试')
      });
    });
  },

  retry: function () {
    this.load();
  },

  switchTab: function (key) {
    if (!key || key === this.data.which) return;
    var allowed = false;
    for (var i = 0; i < this.data.tabs.length; i++) {
      if (this.data.tabs[i].key === key) allowed = true;
    }
    if (!allowed) return;
    this._picked = null;
    this.setData({ which: key, loading: true, err: '', fatal: false });
    this.load();
  },

  onTabTap: function (e) {
    this.switchTab(e.currentTarget.dataset.key);
  },

  /** 概览卡片 / 统计卡跳转，与网页端 OverviewView 的点击行为一致 */
  onMetricTap: function () {
    this.switchTab('piecework');
  },

  onStatTap: function (e) {
    this.switchTab(e.currentTarget.dataset.action);
  },

  /** 日历点选某天：本地重算当天详情 */
  onDayTap: function (e) {
    var date = e.currentTarget.dataset.date;
    var selectable = e.currentTarget.dataset.selectable;
    if (!selectable || !date || !this._attendanceRaw) return;
    this._picked = this._picked === date ? null : date;
    var p = theme.getPalette(this.data.themeKey);
    this.setData({
      attendance: hideMonth(V.prepareAttendance(this._attendanceRaw, p, this._picked))
    });
  },

  onMonthPrev: function () {
    if (this.data.loading) return;
    var month = F.shiftMonth(this.data.month, -1);
    this.setData({ month: month, monthLabel: F.monthLabel(month) });
    this.load();
  },

  onMonthNext: function () {
    if (this.data.loading) return;
    var month = F.shiftMonth(this.data.month, 1);
    this.setData({ month: month, monthLabel: F.monthLabel(month) });
    this.load();
  },

  /** 绩效/加班：跳到「绩效与加班」页（2026-12-18 新增；班长仅能看加班） */
  openRecords: function () {
    var empId = this.data.empId;
    if (!empId) return;
    var t = this.data.target || {};
    wx.navigateTo({
      url: '/pages/records/index?empId=' + encodeURIComponent(empId) +
        '&name=' + encodeURIComponent(t.name || '') +
        '&position=' + encodeURIComponent(t.position || '') +
        '&department=' + encodeURIComponent(t.department || '')
    });
  },

  /** 紧急信息：打开弹窗并按需拉取（2026-12-15 新增，仅管理岗可见入口） */
  openEmergency: function () {
    if (!store.isAdmin()) return;
    this.setData({ emergencyOpen: true });
    this.loadEmergency();
  },

  closeEmergency: function () {
    this.setData({ emergencyOpen: false });
  },

  /** 阻止弹窗内容区点击冒泡到遮罩关闭 */
  noop: function () {},

  loadEmergency: function () {
    var self = this;
    var token = store.getToken();
    var empId = this.data.empId;
    if (!token || !empId) return;
    var seq = (this._emSeq || 0) + 1;
    this._emSeq = seq;
    this.setData({ emergencyLoading: true, emergencyErr: '' });
    req.adminApi.emergency(token, empId).then(function (info) {
      if (seq !== self._emSeq) return;
      var rows = buildEmergencyRows(info);
      // 回写头部姓名/岗位/部门（以员工快照为准，列表页带入的可能为空）
      var patch = {
        emergencyRows: rows,
        emergencyLoading: false,
        emergencyErr: ''
      };
      if (info && info.name) {
        var target = {
          name: info.name,
          position: info.position || self.data.target.position,
          department: info.department || self.data.target.department
        };
        patch.target = target;
        patch.deptLine = buildDept(target, empId);
      }
      self._emergencyText = buildEmergencyText(rows);
      self.setData(patch);
    }).catch(function (err) {
      if (seq !== self._emSeq) return;
      if (req.isSessionDead(err)) return;
      self.setData({
        emergencyLoading: false,
        emergencyErr: req.friendlyError(err, '紧急信息加载失败')
      });
    });
  },

  /** 一键复制紧急信息（缺失项输出「—」，排版与电脑端一致） */
  copyEmergency: function () {
    var text = this._emergencyText || '';
    var rows = this.data.emergencyRows || [];
    if (!text && rows.length) text = buildEmergencyText(rows);
    if (!text) {
      wx.showToast({ title: '暂无紧急信息可复制', icon: 'none' });
      return;
    }
    wx.setClipboardData({
      data: text,
      success: function () {
        wx.showToast({ title: '紧急信息已复制', icon: 'success' });
      },
      fail: function () {
        wx.showToast({ title: '复制失败，请长按文字手动复制', icon: 'none' });
      }
    });
  },

  goBack: function () {
    if (getCurrentPages().length > 1) {
      wx.navigateBack();
    } else {
      wx.switchTab({ url: '/pages/people/index' });
    }
  }
});
