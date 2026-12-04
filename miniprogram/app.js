const userService = require("./services/user");
const productService = require("./services/product");
const cartService = require("./services/cart");
const environmentConfig = require("./config/environment");
const cloudRuntime = require("./utils/cloud");
const referralService = require("./services/referral");

function extractInviteCode(options) {
  const query = options && options.query || {};
  if (query.inviteCode) {
    return String(query.inviteCode).trim();
  }
  let scene;
  try { scene = decodeURIComponent(String(query.scene || options && options.scene || "")); }
  catch (error) { return ""; }
  const matched = scene.match(/(?:^|[?&])inviteCode=([^&]+)/i);
  if (matched) {
    try { return decodeURIComponent(matched[1]).trim(); }
    catch (error) { return ""; }
  }
  return /^[A-Z0-9]{8,12}$/i.test(scene) ? scene.trim() : "";
}

App({
  onLaunch(options) {
    const cloudEnvironment = environmentConfig.resolveCurrentEnvironment();
    this.globalData = {
      env: cloudEnvironment.envId,
      envVersion: cloudEnvironment.envVersion,
      cloudEnvironment,
      storefrontConfig: productService.DEFAULT_STOREFRONT_CONFIG
    };

    if (!wx.cloud) {
      this.cloudReadyPromise = cloudRuntime.initCloudOnce(cloudEnvironment);
      console.error("请使用 2.2.3 或以上基础库以使用云开发能力");
      return;
    }

    if (!cloudEnvironment.valid) {
      this.cloudReadyPromise = cloudRuntime.initCloudOnce(cloudEnvironment);
      console.error("[environment]", cloudEnvironment.errorCode);
      if (cloudEnvironment.envVersion === "develop") {
        wx.showModal({ title: "测试环境未配置", content: cloudEnvironment.errorCode, showCancel: false });
      }
      return;
    }

    this.cloudReadyPromise = cloudRuntime.initCloudOnce(cloudEnvironment);

    cartService.updateTabBarBadge();

    this.storefrontReadyPromise = productService.getStorefrontConfig().then((config) => {
      this.globalData.storefrontConfig = config;
      return config;
    }).catch(() => this.globalData.storefrontConfig);

    this.ensureCurrentUserReady().catch((error) => {
      console.warn("[user] ensureUser failed", error && error.code);
    });
    this.acceptInviteFromOptions(options);
  },
  ensureCurrentUserReady() {
    return userService.ensureCurrentUserReady().then((data) => {
      const user = data && (data.user || data);
      this.globalData.inviteCode = String(user && user.inviteCode || "");
      // A later successful bootstrap should resume a pending shared invite
      // even if the user never backgrounds the app after a network failure.
      if (this.globalData.pendingInviteCode && !this.inviteInFlight) this.acceptInviteFromOptions({});
      return data;
    });
  },
  onShow(options) {
    cartService.updateTabBarBadge();
    if (!this.globalData || !this.globalData.cloudEnvironment || !this.globalData.cloudEnvironment.valid) return;
    this.acceptInviteFromOptions(options);
  },
  acceptInviteFromOptions(options) {
    const inviteCode = extractInviteCode(options) || this.globalData.pendingInviteCode || "";
    if (!/^[A-Z0-9]{8,12}$/i.test(inviteCode)) return;
    const normalized = inviteCode.toUpperCase();
    this.globalData.pendingInviteCode = normalized;
    if (!this.globalData.cloudEnvironment || !this.globalData.cloudEnvironment.valid) return;
    if (this.inviteInFlight === normalized) return this.invitePromise;
    if (this.inviteInFlight) {
      return this.invitePromise.then(() => this.inviteInFlight === normalized ? this.invitePromise : undefined);
    }
    this.inviteInFlight = normalized;
    this.invitePromise = this.ensureCurrentUserReady().then(() => referralService.acceptSharedInvite(normalized)).then((result) => {
      if (this.globalData.pendingInviteCode === normalized) this.globalData.pendingInviteCode = "";
      return result;
    }).catch((error) => {
      // Retry transient failures on a later show; discard permanently unusable codes.
      if (["REFERRAL_ALREADY_BOUND", "INVITE_WINDOW_CLOSED", "REFERRAL_RECEIPT_REVIEW_REQUIRED",
        "REFERRAL_SELF_NOT_ALLOWED", "REFERRAL_INVITE_INVALID"].includes(error && error.code)
        && this.globalData.pendingInviteCode === normalized) this.globalData.pendingInviteCode = "";
      console.warn("[referral] shared invite not recorded", error && error.code);
      return { errorCode: error && error.code || "INTERNAL_ERROR" };
    }).finally(() => {
      this.inviteInFlight = "";
      this.invitePromise = null;
      // A different shared code may have arrived while this request was in flight.
      if (this.globalData.pendingInviteCode && this.globalData.pendingInviteCode !== normalized) {
        this.acceptInviteFromOptions({});
      }
    });
    return this.invitePromise;
  }
});
