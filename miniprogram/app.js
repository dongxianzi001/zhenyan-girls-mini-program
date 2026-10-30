const userService = require("./services/user");
const referralService = require("./services/referral");
const productService = require("./services/product");
const cartService = require("./services/cart");
const environmentConfig = require("./config/environment");
const cloudRuntime = require("./utils/cloud");

function extractInviteCode(options) {
  const query = options && options.query || {};
  if (query.inviteCode) {
    return String(query.inviteCode).trim();
  }
  const scene = decodeURIComponent(String(options && options.scene || ""));
  const matched = scene.match(/(?:^|[?&])inviteCode=([^&]+)/i);
  if (matched) {
    return decodeURIComponent(matched[1]).trim();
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
      return data;
    });
  },
  onShow(options) {
    cartService.updateTabBarBadge();
    if (!this.globalData || !this.globalData.cloudEnvironment || !this.globalData.cloudEnvironment.valid) return;
    this.acceptInviteFromOptions(options);
  },
  acceptInviteFromOptions(options) {
    const inviteCode = extractInviteCode(options);
    if (!inviteCode || this.inviteAcceptingCode === inviteCode) {
      return;
    }
    this.inviteAcceptingCode = inviteCode;
    const ready = this.ensureCurrentUserReady();
    ready.then((userData) => {
      if (!userData) {
        return null;
      }
      return referralService.acceptInvite(inviteCode);
    }).then((result) => {
      if (result && result.candidate) {
        wx.setStorageSync("BEAUTY_REFERRAL_CANDIDATE_V1", {
          referrerUserId: result.candidate.referrerUserId,
          receivedAt: Date.now()
        });
      }
    }).catch((error) => {
      if (!error || error.code !== "REFERRAL_ALREADY_BOUND") {
        console.warn("[referral] accept invite failed", error && error.code);
      }
    }).finally(() => {
      this.inviteAcceptingCode = "";
    });
  }
});
