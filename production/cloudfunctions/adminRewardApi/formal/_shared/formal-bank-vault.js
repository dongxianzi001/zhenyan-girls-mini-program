// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { createCipheriv, createDecipheriv, randomBytes } = require("node:crypto");
const { walletError } = require("./wallet-service");

function bankVaultKey() {
  const raw = process.env.V3_FORMAL_BANK_CARD_KEY;
  if (!/^[0-9a-f]{64}$/i.test(raw || "")) {
    throw walletError("BANK_CARDS_UNAVAILABLE", "银行卡管理暂未开放");
  }
  return Buffer.from(raw, "hex");
}

function sealBankAccount(account, context) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", bankVaultKey(), iv);
  cipher.setAAD(Buffer.from(JSON.stringify(context)));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(account), "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((value) => value.toString("base64")).join(".");
}

function openBankAccount(encrypted, context) {
  const key = bankVaultKey();
  try {
    const [iv, tag, data] = encrypted.split(".").map((value) => Buffer.from(value, "base64"));
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(Buffer.from(JSON.stringify(context)));
    decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8"));
  } catch (_) {
    throw walletError("BANK_CARD_SCOPE_INVALID", "银行卡资料暂不可用");
  }
}

module.exports = { bankVaultKey, sealBankAccount, openBankAccount };
