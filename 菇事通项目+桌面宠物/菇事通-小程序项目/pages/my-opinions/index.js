var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var auth = require('../../utils/auth.js');
var req = require('../../utils/request.js');
var F = require('../../utils/format.js');
var C = require('../../utils/constants.js');

Page({
  data: {
    themeKey: 'default',
    themeStyle: '',
    list: [],
    loading: true,
    error: ''
  },
  onLoad: function () {
    if (!auth.requireLogin()) return;
  },
  onShow: function () {
    theme.applyPageTheme(this, store.getThemeKey());
    this.load();
  },
  load: function () {
    var self = this;
    var user = store.getUser() || {};
    if (!user.employeeId) {
      this.setData({ loading: false, error: '当前账号缺少工号，无法查询' });
      return;
    }
    this.setData({ loading: true, error: '' });
    // 匿名记录由服务端按登录工号（JWT）重算隐藏指纹找回，不再依赖本机回执
    req.desktopRequest('/opinion/my', {
      header: { Authorization: 'Bearer ' + store.getToken() }
    }).then(function (json) {
      var list = (json && json.list) || [];
      self.setData({
        list: list.map(function (m) {
          var st = C.OPINION_STATUS[m.status] || { label: m.status, color: '#9CA3AF' };
          var attachments = [];
          if ((m.images || []).length) attachments.push((m.images || []).length + ' 张图片');
          if ((m.files || []).length) attachments.push((m.files || []).length + ' 个文件');
          var replyTitle = '文员回复';
          if (m.handledBy) replyTitle += ' · ' + m.handledBy;
          if (m.handledAt) replyTitle += ' · ' + F.formatTimeCN(m.handledAt);
          return {
            id: m.id,
            timeText: F.formatTimeCN(m.createdAt),
            statusText: st.label,
            statusColor: st.color,
            statusBg: '#F3F4F6',
            content: m.content || '',
            attachmentText: attachments.join(' · '),
            reply: m.handleNote || '',
            replyTitle: replyTitle
          };
        })
      });
    }).catch(function (err) {
      self.setData({ error: req.friendlyError(err, '加载失败') });
    }).then(function () {
      self.setData({ loading: false });
    });
  }
});
