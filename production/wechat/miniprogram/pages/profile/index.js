const userService = require("../../services/user");
const cloud = require("../../utils/cloud");
const { withTimeout } = require("../../utils/timeout");

Page({
  data: { loading: true, saving: false, savingSlow: false, uploadingAvatar: false, error: "", form: { nickname: "", phone: "", avatarUrl: "" } },
  onLoad() { this.loadProfile(); },
  onUnload() { clearTimeout(this.saveTimer); },
  loadProfile() {
    const revision = this.profileRevision = (this.profileRevision || 0) + 1;
    this.setData({ loading: true, error: "" });
    return withTimeout(userService.getProfile(), 12000).then((result) => {
      if (revision !== this.profileRevision) return;
      const user = result.user || {};
      this.originalPhone = String(user.phone || "");
      this.setData({ loading: false, form: { nickname: user.nickname || "", phone: user.phone || "", avatarUrl: user.avatarUrl || "" } });
    }).catch((error) => { if (revision === this.profileRevision) this.setData({ loading: false, error: error.message || "资料加载失败" }); });
  },
  retry() { return this.loadProfile(); },
  onNicknameInput(event) { this.setData({ "form.nickname": event.detail.value }); },
  onPhoneInput(event) { this.setData({ "form.phone": event.detail.value }); },
  chooseAvatar(event) {
    const avatarUrl = event.detail && event.detail.avatarUrl;
    if (!avatarUrl || this.data.uploadingAvatar || this.data.saving) return;
    this.setData({ uploadingAvatar: true });
    wx.showLoading({ title: "上传中" });
    withTimeout(cloud.uploadFile({ cloudPath: `user-avatars/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`, filePath: avatarUrl }), 30000).then((result) => {
      if (!result || !result.fileID) throw new Error("上传未返回文件标识");
      this.setData({ "form.avatarUrl": result.fileID });
    }).catch(() => wx.showToast({ title: "头像上传失败", icon: "none" })).finally(() => { this.setData({ uploadingAvatar: false }); wx.hideLoading(); });
  },
  save() {
    if (this.data.saving || this.data.loading || this.data.error) return;
    if (this.data.uploadingAvatar) return wx.showToast({ title: "头像上传中，请稍候", icon: "none" });
    const nickname = String(this.data.form.nickname || "").trim();
    const rawPhone = String(this.data.form.phone || "");
    const phone = rawPhone.trim();
    const phoneChanged = rawPhone !== this.originalPhone;
    if (!nickname) return wx.showToast({ title: "请填写昵称", icon: "none" });
    if (phoneChanged && phone && !/^1\d{10}$/.test(phone)) return wx.showToast({ title: "请输入正确手机号", icon: "none" });
    this.setData({ saving: true, savingSlow: false });
    this.saveTimer = setTimeout(() => this.setData({ savingSlow: true }), 12000);
    const profile = { nickname, avatarUrl: this.data.form.avatarUrl || "" };
    if (phoneChanged) profile.phone = phone;
    return userService.updateProfile(profile).then(() => {
      clearTimeout(this.saveTimer);
      this.setData({ savingSlow: false });
      wx.showToast({ title: "资料已保存", icon: "success" });
      setTimeout(() => wx.navigateBack({ fail: () => this.setData({ saving: false }) }), 500);
    }).catch((error) => {
      clearTimeout(this.saveTimer);
      this.setData({ saving: false, savingSlow: false });
      wx.showToast({ title: error.message || "保存失败", icon: "none" });
    });
  }
});
