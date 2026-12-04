const referralService = require("../../services/referral");
const userService = require("../../services/user");
const { formatDateTime } = require("../../utils/date");
const { levelText } = require("../../config/business");

const INVITE_ERROR_MESSAGES = {
  INVALID_REQUEST: "邀请码无效，请核对后重试",
  REFERRAL_INVITE_INVALID: "邀请码无效，请核对后重试",
  REFERRAL_SELF_NOT_ALLOWED: "不能填写自己的邀请码",
  REFERRAL_INVITE_CHANGED: "邀请码对应的会员已变化，请重新验证",
  V3_REFERRAL_CYCLE: "此邀请码会形成循环推荐，请核对后重试",
  REFERRAL_ALREADY_BOUND: "推荐关系已绑定，无法修改",
  INVITE_WINDOW_CLOSED: "首次收货时没有推荐记录。若曾提前提交邀请码，请联系客服核对。",
  REFERRAL_RECEIPT_REVIEW_REQUIRED: "已收货但推荐记录需要核对，请联系客服。",
  REFERRAL_INVITE_INACTIVE: "该推荐人当前不可参与新的推广绑定",
  PARTICIPANT_INACTIVE: "当前账号已退出，不能填写邀请码"
};

function showInviteError(message) {
  wx.showModal({ title: "无法记录邀请码", content: message, showCancel: false });
}

function unavailableInviteMessage(info) {
  if (info.referrer || info.inviteUnavailableReason === "BOUND") return "推荐关系已绑定，无法修改";
  if (info.receiptReferralStatus === "RECEIPT_REVIEW_REQUIRED") return INVITE_ERROR_MESSAGES.REFERRAL_RECEIPT_REVIEW_REQUIRED;
  if (info.inviteUnavailableReason === "WINDOW_CLOSED") return INVITE_ERROR_MESSAGES.INVITE_WINDOW_CLOSED;
  if (info.inviteUnavailableReason === "ACCOUNT_INACTIVE") return "当前账号不可建立推荐关系，请联系平台核对";
  return "当前不可填写邀请码，请联系平台核对";
}

function withTimeout(request, timeoutMessage) {
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(timeoutMessage), { code: "REQUEST_TIMEOUT" })), 12000);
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
    inviteCodeInput: "",
    verifiedInvite: null,
    inviteVerifying: false,
    inviteError: "",
    inviteSubmitting: false,
    inviteCheckPending: false
  },
  onLoad(options) {
    const inviteCode = referralService.normalizeInviteCode(options && options.inviteCode);
    if (inviteCode) {
      this.sharedInviteRequest = getApp().acceptInviteFromOptions({ query: { inviteCode } })
        || Promise.resolve({ errorCode: "REFERRAL_INVITE_INVALID" });
    }
  },
  onShow() {
    if (!this.loadedAt || Date.now() - this.loadedAt > 30000) return this.loadReferralData({ silent: true });
  },
  loadReferralData(options) {
    if (this.loadingPromise) {
      return this.loadingPromise;
    }
    const silent = options && options.silent === true && this.data.hasLoaded;
    const revision = this.referralRevision || 0;
    const pendingInvites = getApp().globalData && getApp().globalData.v3ManualInviteRequests;
    const pendingAtStart = !!(pendingInvites && pendingInvites.size);
    const inviteRevision = getApp().globalData && getApp().globalData.v3ManualInviteRevision || 0;
    if (!silent) this.setData({ loading: true, error: "" });
    const userReady = userService.ensureCurrentUserReady();
    const request = withTimeout(userReady.then(async () => {
      const invite = this.sharedInviteRequest && await this.sharedInviteRequest;
      const info = await referralService.getMyReferralInfo();
      return { info, invite };
    }), "推荐信息加载超时，请重试").then(({ info, invite }) => {
      if (revision !== (this.referralRevision || 0)) return;
      if (info.referrer) info.referrer.boundAtText = formatDateTime(info.referrer.boundAt);
      if (info.candidate?.identityLevel) info.candidate.levelText = levelText(info.candidate.identityLevel);
      if (info.referrer) {
        try { wx.removeStorageSync("BEAUTY_REFERRAL_CANDIDATE_V1"); }
        catch (error) { console.warn("[referral] local candidate cleanup failed"); }
      }
      this.loadedAt = Date.now();
      const pendingNow = getApp().globalData && getApp().globalData.v3ManualInviteRequests;
      const checked = !pendingAtStart && !(pendingNow && pendingNow.size)
        && inviteRevision === (getApp().globalData && getApp().globalData.v3ManualInviteRevision || 0);
      const inviteError = invite && invite.errorCode;
      this.setData({ info, loading: false, hasLoaded: true, error: "",
        sharedInviteError: inviteError && info.canAcceptInvite && !info.candidate
          ? (INVITE_ERROR_MESSAGES[inviteError] || "暂未确认邀请码是否已记录，请刷新后核对") : "",
        inviteCheckPending: checked ? false : this.data.inviteCheckPending });
    }).catch((error) => {
      if (revision !== (this.referralRevision || 0)) return;
      this.setData({ loading: false, error: error.message || "加载失败，请稍后重试" });
    });
    this.loadingPromise = request;
    return request.finally(() => {
      if (this.loadingPromise === request) this.loadingPromise = null;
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
    const app = getApp();
    const globalData = app.globalData || (app.globalData = {});
    let request = globalData.v3InviteQrRequest;
    if (!request) {
      request = Promise.resolve().then(() => referralService.getMyInviteQrCode());
      globalData.v3InviteQrRequest = request;
      request.then(() => { if (globalData.v3InviteQrRequest === request) globalData.v3InviteQrRequest = null; },
        () => { if (globalData.v3InviteQrRequest === request) globalData.v3InviteQrRequest = null; });
    }
    return withTimeout(request, "二维码加载超时，请重试").then((result) => {
      const fileID = result.fileID || "";
      this.setData({ inviteQrFileId: fileID });
      if (fileID) wx.previewImage({ urls: [fileID] });
    }).catch((error) => wx.showToast({ title: error.message || "二维码生成失败", icon: "none" })).finally(() => this.setData({ qrLoading: false }));
  },
  onInviteCodeInput(event) {
    if (this.data.inviteSubmitting) return;
    this.inviteVerification = null;
    this.setData({ inviteCodeInput: referralService.normalizeInviteCode(event.detail.value), verifiedInvite: null,
      inviteVerifying: false, inviteError: "" });
  },
  verifyInviteCode() {
    if (!this.data.info.canAcceptInvite || this.data.inviteVerifying || this.data.inviteSubmitting || this.data.inviteCheckPending) return;
    const inviteCode = referralService.normalizeInviteCode(this.data.inviteCodeInput);
    if (!/^[A-Z0-9]{8,12}$/.test(inviteCode)) {
      this.setData({ inviteError: "请输入 8 至 12 位有效邀请码" });
      return;
    }
    const check = Promise.resolve().then(() => referralService.verifyInvite(inviteCode));
    this.inviteVerification = check;
    this.setData({ inviteVerifying: true, verifiedInvite: null, inviteError: "" });
    return withTimeout(check, "验证超时，请重试").then(({ candidate }) => {
      if (this.inviteVerification !== check) return;
      if (!candidate?.referrerUserId || !candidate.identityLevel) throw new Error("暂时无法核对邀请人资料，请重试");
      this.setData({ verifiedInvite: { ...candidate, code: inviteCode, levelText: levelText(candidate.identityLevel) } });
    }).catch((error) => {
      if (this.inviteVerification === check) {
        this.setData({ inviteError: INVITE_ERROR_MESSAGES[error.code] || error.message || "验证失败，请重试" });
        if (["INVITE_WINDOW_CLOSED", "REFERRAL_ALREADY_BOUND", "REFERRAL_RECEIPT_REVIEW_REQUIRED"].includes(error.code)) this.loadReferralData();
      }
    }).finally(() => {
      if (this.inviteVerification === check) {
        this.inviteVerification = null;
        this.setData({ inviteVerifying: false });
      }
    });
  },
  submitInviteCode() {
    if (this.data.inviteSubmitting) return;
    if (this.data.inviteCheckPending) {
      wx.showModal({ title: "请先核对推荐关系", content: "请刷新推荐关系后再操作。", showCancel: false });
      return;
    }
    if (!this.data.info.canAcceptInvite) {
      showInviteError(unavailableInviteMessage(this.data.info));
      return;
    }
    const inviteCode = referralService.normalizeInviteCode(this.data.inviteCodeInput);
    const verifiedInvite = this.data.verifiedInvite;
    if (!verifiedInvite || verifiedInvite.code !== inviteCode) {
      wx.showToast({ title: "请先验证邀请码", icon: "none" });
      return;
    }
    const app = getApp();
    const globalData = app.globalData || (app.globalData = {});
    const pending = globalData.v3ManualInviteRequests || (globalData.v3ManualInviteRequests = new Set());
    if (Array.from(pending).some((entry) => entry.code !== inviteCode)) {
      wx.showModal({ title: "请先核对推荐关系", content: "上一邀请码请求仍在处理中，请暂勿更换邀请码。", showCancel: false });
      return;
    }
    this.setData({ inviteSubmitting: true });
    const entry = { code: inviteCode };
    globalData.v3ManualInviteRevision = (globalData.v3ManualInviteRevision || 0) + 1;
    pending.add(entry);
    const operation = Promise.resolve().then(() => referralService.acceptInvite(inviteCode, verifiedInvite.referrerUserId));
    operation.then(() => pending.delete(entry), () => pending.delete(entry));
    return withTimeout(operation, "记录结果暂不确定，请刷新推荐关系核对").then((result) => {
      this.referralRevision = (this.referralRevision || 0) + 1;
      this.loadingPromise = null;
      const candidate = result && result.candidate;
      if (app.globalData && referralService.normalizeInviteCode(app.globalData.pendingInviteCode) === inviteCode) app.globalData.pendingInviteCode = "";
      this.setData({
        "info.candidate": candidate ? { ...candidate, levelText: levelText(candidate.identityLevel) } : this.data.info.candidate,
        loading: false,
        sharedInviteError: "",
        inviteCheckPending: false,
        verifiedInvite: null,
        inviteCodeInput: ""
      });
      wx.showModal({
        title: "邀请码已记录",
        content: "符合条件的订单确认收货时正式绑定推荐关系",
        showCancel: false
      });
    }).catch((error) => {
      if (error && (error.code === "REQUEST_TIMEOUT" || error.code === "INTERNAL_ERROR" || error.referralStage === "CALL_FUNCTION_FAILED")) {
        this.loadedAt = 0;
        this.setData({ inviteCheckPending: true });
        wx.showModal({ title: "记录结果待确认", content: "请求可能已记录，请刷新推荐关系核对。", showCancel: false });
      } else {
        this.setData({ verifiedInvite: null });
        showInviteError(INVITE_ERROR_MESSAGES[error && error.code] || error && error.message || "邀请码记录失败，请稍后重试");
        if (["INVITE_WINDOW_CLOSED", "REFERRAL_ALREADY_BOUND", "REFERRAL_RECEIPT_REVIEW_REQUIRED"].includes(error?.code)) this.loadReferralData();
      }
    }).finally(() => this.setData({ inviteSubmitting: false }));
  },
  onShareAppMessage() {
    const inviteCode = this.data.info.inviteCode;
    return {
      title: "邀请你一起发现臻选美妆",
      path: inviteCode ? "/pages/referral/index?inviteCode=" + encodeURIComponent(inviteCode) : "/pages/home/index"
    };
  },
  openDirectMembers() { wx.navigateTo({ url: "/pages/team-members/index?scope=direct" }); }
});
