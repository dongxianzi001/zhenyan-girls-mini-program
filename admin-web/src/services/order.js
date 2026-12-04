import { callCloudFunction } from "./cloud";
const call = (action, data) => callCloudFunction("adminOrderApi", Object.assign({ action }, data));
export const listOrders = (options) => call("listOrders", options);
export const registerUnpaidAcceptance = () => call("registerUnpaidAcceptance");
export const getOrder = (orderId) => call("getOrder", { orderId });
export const listAfterSalesNotes = (orderId, page) => call("listV3AfterSalesNotes", { orderId, page });
export const addAfterSalesNote = (orderId, note, requestId) => call("addV3AfterSalesNote", { orderId, note, requestId });
export const confirmPayment = (orderId, paymentReviewVersion) => call("confirmPayment", { orderId, paymentReviewVersion });
export const confirmFormalPayment = (payload) => call("confirmFormalPayment", payload);
export const rejectPaymentDeclaration = (orderId, reason, paymentReviewVersion) => call("rejectPaymentDeclaration", { orderId, reason, paymentReviewVersion });
export const rejectFormalPaymentDeclaration = (orderId, reason, paymentReviewVersion) =>
  call("rejectFormalPaymentDeclaration", { orderId, reason, paymentReviewVersion });
export const shipOrder = (data) => call("shipOrder", data);
export const processV3DueReceipt = (orderId) => call("processV3DueReceipt", { orderId });
export const listPendingV3Tasks = (options) => call("listPendingV3Tasks", options);
export const approveRefund = (orderId, remark) => call("approveRefund", { orderId, remark });
export const rejectRefund = (orderId, remark) => call("rejectRefund", { orderId, remark });
export const confirmRefunded = (orderId, remark) => call("confirmRefunded", { orderId, remark });
export const uploadPaymentQr = (fileBase64, mimeType, v3Settings) => call("uploadPaymentQr", { fileBase64, mimeType, v3Settings });
