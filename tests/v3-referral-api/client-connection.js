const assert = require("assert");
const Module = require("module");

let mode = "network";
const original = Module.prototype.require;
let referral;
try {
  Module.prototype.require = function (name) {
    if (name === "../utils/cloud") return { callFunction: () => mode === "network"
      ? Promise.reject(new Error("connection lost"))
      : Promise.resolve({ result: { success: false, code: "REFERRAL_INVITE_INVALID", message: "邀请码无效" } }) };
    if (name === "./user") return { ensureCurrentUserReady: () => Promise.resolve() };
    return original.apply(this, arguments);
  };
  referral = require("../../miniprogram/services/referral");
} finally { Module.prototype.require = original; }

(async () => {
  await assert.rejects(referral.acceptInvite("ABCDEFGH"), { referralStage: "CALL_FUNCTION_FAILED" });
  mode = "business";
  await assert.rejects(referral.acceptInvite("ABCDEFGH"), (error) => error.code === "REFERRAL_INVITE_INVALID" && !error.referralStage);
  console.log("Referral distinguishes connection failure from business rejection");
})().catch((error) => { console.error(error); process.exitCode = 1; });
