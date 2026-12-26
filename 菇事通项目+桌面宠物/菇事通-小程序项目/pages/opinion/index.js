var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var auth = require('../../utils/auth.js');
var req = require('../../utils/request.js');

Page({
  data: {
    themeKey: 'default',
    themeStyle: '',
    content: '',
    anonymous: false,
    images: [],
    files: [],
    submitting: false
  },
  onLoad: function () {
    if (!auth.requireLogin()) return;
  },
  onShow: function () {
    theme.applyPageTheme(this, store.getThemeKey());
  },
  onContentInput: function (e) {
    this.setData({ content: e.detail.value });
  },
  toggleAnonymous: function () {
    this.setData({ anonymous: !this.data.anonymous });
  },
  chooseImages: function () {
    var self = this;
    var remain = 2 - this.data.images.length;
    if (remain <= 0) return;
    wx.chooseMedia({
      count: remain,
      mediaType: ['image'],
      sourceType: ['camera', 'album'],
      success: function (res) {
        var add = (res.tempFiles || []).map(function (f) { return f.tempFilePath; });
        self.setData({ images: self.data.images.concat(add).slice(0, 2) });
      }
    });
  },
  chooseFiles: function () {
    var self = this;
    var remain = 2 - this.data.files.length;
    if (remain <= 0) return;
    wx.chooseMessageFile({
      count: remain,
      type: 'file',
      success: function (res) {
        var add = (res.tempFiles || []).map(function (f) { return { name: f.name, path: f.path }; });
        self.setData({ files: self.data.files.concat(add).slice(0, 2) });
      }
    });
  },
  removeImage: function (e) {
    var index = Number(e.currentTarget.dataset.index);
    var images = this.data.images.slice();
    images.splice(index, 1);
    this.setData({ images: images });
  },
  removeFile: function (e) {
    var index = Number(e.currentTarget.dataset.index);
    var files = this.data.files.slice();
    files.splice(index, 1);
    this.setData({ files: files });
  },
  submit: function () {
    var self = this;
    var text = this.data.content.trim();
    if (text.length < 2) {
      wx.showModal({ title: '提示', content: '请填写投诉建议内容', showCancel: false });
      return;
    }
    var user = store.getUser() || {};
    var payload = {
      content: text,
      anonymous: this.data.anonymous,
      images: this.data.images,
      files: this.data.files.map(function (f) { return f.path; })
    };
    // 勾选匿名后不再上传任何身份字段
    if (!this.data.anonymous) {
      payload.name = user.name || '';
      payload.empId = user.employeeId || '';
      payload.dept = user.department || '';
      payload.position = user.position || '';
    }
    this.setData({ submitting: true });
    req.uploadOpinion(payload).then(function () {
      wx.showModal({
        title: '提交成功',
        content: '已提交至意见箱，感谢您的反馈',
        showCancel: false,
        success: function () { wx.navigateBack(); }
      });
    }).catch(function (err) {
      wx.showModal({ title: '提交失败', content: req.friendlyError(err, '请稍后重试'), showCancel: false });
    }).then(function () {
      self.setData({ submitting: false });
    });
  }
});
