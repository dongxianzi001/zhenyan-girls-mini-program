const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const path = require("path");

const source = fs.readFileSync(path.join(__dirname, "../../cloudfunctions/adminProductApi/index.js"), "utf8");
const method = source.slice(source.indexOf("async function enrichSales("), source.indexOf("async function listProducts("));
const orders = [
  { _id: "v3-paid", economicDomain: "V3", status: "PAID", items: [{ productId: "new", quantity: 2 }, { productId: "new", quantity: 1 }] },
  { _id: "old-paid", status: "PAID", items: [{ productId: "new", quantity: 4 }, { productId: "old", quantity: 2 }] },
  { _id: "old-shipped", economicDomain: "V2", status: "SHIPPED", items: [{ productId: "old", quantity: 3 }] },
  { _id: "unpaid", economicDomain: "V3", status: "PAYMENT_REVIEW", items: [{ productId: "new", quantity: 8 }] }
];
const command = { in: (values) => values, aggregate: { sum: (value) => value } };
const db = { collection() { return { aggregate() {
  let selected = orders, ids = [];
  const pipeline = {
    match(query) {
      if (query.status) selected = selected.filter((order) => query.status.includes(order.status) && (!query.economicDomain || query.economicDomain === order.economicDomain));
      else ids = query["items.productId"];
      return pipeline;
    },
    unwind() { return pipeline; }, group() { return pipeline; },
    async end() {
      const totals = {};
      for (const order of selected) for (const id of ids) {
        const items = order.items.filter((item) => item.productId === id);
        if (!items.length) continue;
        const total = totals[id] ||= { _id: id, quantityCount: 0, orderCount: 0 };
        total.orderCount += 1;
        total.quantityCount += items.reduce((sum, item) => sum + item.quantity, 0);
      }
      return { list: Object.values(totals) };
    }
  };
  return pipeline;
} }; } };
const sandbox = { db, command, SALES_STATUSES: ["PAID", "SHIPPED", "RECEIVED"], PRODUCT_TYPE: { PACKAGE: "PACKAGE" }, normalizeProductType: (type) => type };
vm.createContext(sandbox);
vm.runInContext(`${method}\nthis.enrichSales = enrichSales;`, sandbox);
(async () => {
  const result = await sandbox.enrichSales([{ _id: "new", economicDomain: "V3", productType: "PACKAGE" }, { _id: "old", productType: "SINGLE" }]);
  assert.strictEqual(result[0].salesCount, 1);
  assert.strictEqual(result[1].salesCount, 5);
  console.log("Admin product sales domain tests passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
