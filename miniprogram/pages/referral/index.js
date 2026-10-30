const referralService = require("../../services/referral");
const userService = require("../../services/user");
const { formatDateTime } = require("../../utils/date");

const INVITE_ERROR_MESSAGES = {
  INVALID_REQUEST: "邀请码无效，请核对后重试",
  REFERRAL_INVITE_INVALID: "邀请码无效，请核对后重试",
  REFERRAL_SELF_NOT_ALLOWED: "不能填写自己的邀请码",
  REFERRAL_ALREADY_BOUND: "推荐关系已绑定，无法修改",
  INVITE_WINDOW_CLOSED: "您的推荐关系确认期已结束，无法再填写邀请码",
  REFERRAL_INVITE_INACTIVE: "该推荐人当前不可参与新的推广绑定",
  PARTICIPANT_INACTIVE: "当前账号已退出，不能填写邀请码"
};

function showInviteError(message) {
  wx.showModal({ title: "无法记录邀请码", content: message, showCancel: false });
}

function withTimeout(request, timeoutMessage) {
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(timeoutMessage)), 12000);
  });
  return Promise.race([request, timeout]).finally(() => clearTimeout(timer));
}

Page({
  data: {
    loading: true,
    hasLoaded: false,
    error: "",
    info: {
      inviteCode: "",
      referrer: null,
      candidate: null,
      canAcceptInvite: false,
      directCount: 0
    },
    qrLoading: false,
    inviteQrFileId: "",
    inviteDialogVisible: false,
    inviteCodeInput: "",
    inviteSubmitting: false
  },
  onShow() {
    if (!this.loadedAt || Date.now() - this.loadedAt > 30000) this.loadReferralData({ silent: true });
  },
  loadReferralData(options) {
    if (this.loadingPromise) {
      return this.loadingPromise;
    }
    const silent = options && options.silent === true && this.data.hasLoaded;
    if (!silent) this.setData({ loading: true, error: "" });
    const userReady = userService.ensureCurrentUserReady();
    const request = withTimeout(userReady.then(() => referralService.getMyReferralInfo()), "推荐信息加载超时，请重试").then((info) => {
      if (info.referrer) info.referrer.boundAtText = formatDateTime(info.referrer.boundAt);
      if (info.candidate) info.candidate.expiresAtText = formatDateTime(info.candidate.expiresAt);
      if (info.referrer) {
        wx.removeStorageSync("BEAUTY_REFERRAL_CANDIDATE_V1");
      }
      this.loadedAt = Date.now();
      this.setData({ info, loading: false, hasLoaded: true, error: "" });
    }).catch((error) => {
      this.setData({ loading: false, error: error.message || "加载失败，请稍后重试" });
    });
    this.loadingPromise = request;
    return request.finally(() => {
      this.loadingPromise = null;
    });
  },
  copyInviteCode() {
    const inviteCode = this.data.info.inviteCode;
    if (!inviteCode) {
      return;
    }
    wx.setClipboardData({ data: inviteCode });
  },
  loadInviteQrCode() {
    if (this.data.qrLoading) return;
    if (this.data.inviteQrFileId) return wx.previewImage({ urls: [this.data.inviteQrFileId] });
    this.setData({ qrLoading: true });
    referralService.getMyInviteQrCode().then((result) => {
      const fileID = result.fileID || "";
      this.setData({ inviteQrFileId: fileID });
      if (fileID) wx.previewImage({ urls: [fileID] });
    }).catch((error) => wx.showToast({ title: error.message || "二维码生成失败", icon: "none" })).finally(() => this.setData({ qrLoading: false }));
  },
  openInviteDialog() {
    if (!this.data.info.canAcceptInvite) {
      showInviteError(this.data.info.referrer ? "推荐关系已绑定，无法修改" : "您的推荐关系确认期已结束，无法再填写邀请码");
      return;
    }
    this.setData({ inviteDialogVisible: true, inviteCodeInput: "" });
  },
  closeInviteDialog() {
    if (!this.data.inviteSubmitting) this.setData({ inviteDialogVisible: false, inviteCodeInput: "" });
  },
  onInviteCodeInput(event) {
    this.setData({ inviteCodeInput: referralService.normalizeInviteCode(event.detail.value) });
  },
  submitInviteCode() {
    if (this.data.inviteSubmitting) return;
    if (!this.data.info.canAcceptInvite) {
      showInviteError(this.data.info.referrer ? "推荐关系已绑定，无法修改" : "您的推荐关系确认期已结束，无法再填写邀请码");
      return;
    }
    const inviteCode = referralService.normalizeInviteCode(this.data.inviteCodeInput);
    if (!inviteCode) {
      wx.showToast({ title: "请输入邀请码", icon: "none" });
      return;
    }
    this.setData({ inviteSubmitting: true });
    referralService.acceptInvite(inviteCode).then((result) => {
      const candidate = result && result.candidate;
      if (candidate) candidate.expiresAtText = formatDateTime(candidate.expiresAt);
      this.setData({
        "info.candidate": candidate || this.data.info.candidate,
        inviteDialogVisible: false,
        inviteCodeInput: ""
      });
      wx.showModal({
        title: "邀请码已记录",
        content: "首次付款审核通过后将正式绑定推荐关系",
        showCancel: false
      });
    }).catch((error) => {
      showInviteError(INVITE_ERROR_MESSAGES[error.code] || error.message || "邀请码记录失败，请稍后重试");
    }).finally(() => this.setData({ inviteSubmitting: false }));
  },
  stopPropagation() {},
  onShareAppMessage() {
    const inviteCode = this.data.info.inviteCode;
    return {
      title: "邀请你一起发现臻选美妆",
      path: inviteCode ? "/pages/home/index?inviteCode=" + encodeURIComponent(inviteCode) : "/pages/home/index"
    };
  },
  openDirectMembers() { wx.navigateTo({ url: "/pages/team-members/index?scope=direct" }); }
});
