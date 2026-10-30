const userService = require("../../services/user");
const cloud = require("../../utils/cloud");

Page({
  data: { loading: true, saving: false, error: "", form: { nickname: "", phone: "", avatarUrl: "" } },
  onLoad() { this.loadProfile(); },
  loadProfile() {
    this.setData({ loading: true, error: "" });
    return userService.getProfile().then((result) => {
      const user = result.user || {};
      this.setData({ loading: false, form: { nickname: user.nickname || "", phone: user.phone || "", avatarUrl: user.avatarUrl || "" } });
    }).catch((error) => this.setData({ loading: false, error: error.message || "资料加载失败" }));
  },
  retry() { return this.loadProfile(); },
  onNicknameInput(event) { this.setData({ "form.nickname": event.detail.value }); },
  onPhoneInput(event) { this.setData({ "form.phone": event.detail.value }); },
  chooseAvatar(event) {
    const avatarUrl = event.detail && event.detail.avatarUrl;
    if (!avatarUrl) return;
    wx.showLoading({ title: "上传中" });
    cloud.uploadFile({ cloudPath: `user-avatars/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`, filePath: avatarUrl }).then((result) => {
      this.setData({ "form.avatarUrl": result.fileID });
    }).catch(() => wx.showToast({ title: "头像上传失败", icon: "none" })).finally(() => wx.hideLoading());
  },
  save() {
    if (this.data.saving) return;
    const nickname = String(this.data.form.nickname || "").trim();
    const phone = String(this.data.form.phone || "").trim();
    if (!nickname) return wx.showToast({ title: "请填写昵称", icon: "none" });
    if (phone && !/^1\d{10}$/.test(phone)) return wx.showToast({ title: "请输入正确手机号", icon: "none" });
    this.setData({ saving: true });
    userService.updateProfile({ nickname, phone, avatarUrl: this.data.form.avatarUrl || "" }).then(() => {
      wx.showToast({ title: "资料已保存", icon: "success" });
      setTimeout(() => wx.navigateBack(), 500);
    }).catch((error) => wx.showToast({ title: error.message || "保存失败", icon: "none" })).finally(() => this.setData({ saving: false }));
  }
});
