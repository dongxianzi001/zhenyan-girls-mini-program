const { createHash } = require("node:crypto");
const { sealBankAccount, openBankAccount } = require("./_shared/formal-bank-vault");
const { formalCloudFile } = require("./_shared/v3-formal-order-runtime");

const maxBytes = 2 * 1024 * 1024;
const digest = (value) => createHash("sha256").update(value).digest("hex");
const folder = (row) => `v3-withdrawal-proof/${digest(row._id).slice(0, 24)}/`;
const aad = (row) => ["withdraw-payment-proof", row.userId, row._id];
const prefix = "ENCRYPTED_WX_FILE:";

function failure() {
  throw Object.assign(new Error("请上传不超过 2MB 的 JPG 或 PNG 打款回单"), {
    code: "INVALID_PAYMENT_PROOF_IMAGE", isBusinessError: true
  });
}

function proofRef(row) {
  const value = row.evidenceRef;
  if (typeof value !== "string" || !value.startsWith(prefix)) return "";
  const fileId = value.slice(prefix.length);
  if (!formalCloudFile(fileId)) return "";
  const filePath = fileId.slice(fileId.indexOf("/", "cloud://".length) + 1);
  return filePath.startsWith(folder(row)) && /^[a-f0-9]{32}\.enc$/.test(filePath.slice(folder(row).length)) ? fileId : "";
}

function parseImage(base64, mimeType) {
  if (typeof base64 !== "string" || !base64 || base64.length > Math.ceil(maxBytes / 3) * 4
    || !["image/jpeg", "image/png"].includes(mimeType)) failure();
  const bytes = Buffer.from(base64, "base64");
  const header = mimeType === "image/jpeg" ? "ffd8ff" : "89504e470d0a1a0a";
  if (bytes.length > maxBytes || !bytes.toString("hex", 0, header.length / 2).startsWith(header)) failure();
  return { bytes, image: { base64: bytes.toString("base64"), mimeType } };
}

async function storePayoutProof(cloud, row, base64, mimeType) {
  const { bytes, image } = parseImage(base64, mimeType);
  const path = `${folder(row)}${digest(bytes).slice(0, 32)}.enc`;
  if (row.status === "PAID") {
    if (proofRef(row).endsWith("/" + path)) return row.evidenceRef;
    failure();
  }
  if (!["PAYING", "PAYMENT_FAILED"].includes(row.status)) failure();
  const sealed = sealBankAccount(image, aad(row));
  const uploaded = await cloud.uploadFile({ cloudPath: path, fileContent: Buffer.from(sealed, "utf8") });
  const evidenceRef = prefix + uploaded.fileID;
  if (!proofRef({ ...row, evidenceRef }) || evidenceRef.length > 200) failure();
  return evidenceRef;
}

async function readPayoutProof(cloud, row) {
  const fileID = proofRef(row);
  if (row.status !== "PAID" || !fileID) failure();
  const result = await cloud.downloadFile({ fileID });
  const image = openBankAccount(result.fileContent.toString("utf8"), aad(row));
  const { bytes } = parseImage(image?.base64, image?.mimeType);
  if (!fileID.endsWith(`/${folder(row)}${digest(bytes).slice(0, 32)}.enc`)) failure();
  return image;
}

module.exports = { proofRef, storePayoutProof, readPayoutProof };
