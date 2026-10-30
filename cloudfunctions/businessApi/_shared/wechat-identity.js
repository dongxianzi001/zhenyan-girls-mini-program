// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

function resolveWechatOpenId(cloud, createError) {
  const context = cloud && typeof cloud.getWXContext === "function" ? cloud.getWXContext() : null;
  const openid = context && typeof context.OPENID === "string" ? context.OPENID.trim() : "";
  if (!openid) {
    throw createError("WECHAT_IDENTITY_NOT_AVAILABLE", "未获取到可信的微信用户身份，请重新进入小程序后重试");
  }
  return openid;
}

function assertWechatUserIdentity(user, openid, createError) {
  if (!user || user.openid !== openid) {
    throw createError("USER_IDENTITY_MISMATCH", "用户身份校验失败，请重新进入小程序后重试");
  }
  return user;
}

module.exports = { resolveWechatOpenId, assertWechatUserIdentity };
