const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const source = fs.readFileSync("miniprogram/pages/payment/index.js", "utf8");
class FixedDate extends Date { static now() { return Date.parse("2026-12-31T16:05:00Z"); } }
let page;
vm.runInNewContext(source, { Date: FixedDate, Page(value) { page = value; }, require() { return {}; } });
page.setData = (patch) => Object.assign(page.data, patch);
page.loadPaymentInfo = () => {};
page.onLoad({ orderId: "test" });
assert.strictEqual(page.data.paymentDate, "2027-01-01");
assert.strictEqual(page.data.paymentTime, "00:05");
console.log("Payment default matches the submitted Beijing timezone");
