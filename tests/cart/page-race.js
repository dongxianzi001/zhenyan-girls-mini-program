const assert = require("assert");
const Module = require("module");
let page;
let cart = [{ productId: "A", quantity: 1, priceFen: 1000, selected: true }];
const requests = [];
let saves = 0;
const cartService = {
  getCart: () => cart.map((item) => ({ ...item })),
  saveCart: (items) => { saves += 1; cart = items; }
};
const productService = {
  validateCart: () => new Promise((resolve, reject) => requests.push({ resolve, reject }))
};
global.Page = (definition) => { page = definition; };
global.wx = {};
const originalRequire = Module.prototype.require;
try {
  Module.prototype.require = function (name) {
    if (name === "../../services/cart") return cartService;
    if (name === "../../services/product") return productService;
    return originalRequire.apply(this, arguments);
  };
  require("../../miniprogram/pages/cart/index.js");
} finally { Module.prototype.require = originalRequire; }
page.setData = function (data) { Object.assign(this.data, data); };
const available = { items: [{ productId: "A", available: true, product: { priceFen: 1000, stock: 5 } }] };
const unavailable = { items: [{ productId: "A", available: false }] };

async function main() {
  const old = page.refreshCart();
  const current = page.refreshCart();
  requests[1].resolve(available);
  await current;
  requests[0].resolve(unavailable);
  await old;
  assert.strictEqual(page.data.cart[0].available, true);
  assert.strictEqual(saves, 0);
  assert.strictEqual(cart[0].selected, true);

  const pending = page.refreshCart();
  page.checkout();
  assert.strictEqual(page.data.checkoutLoading, false);
  cart = [];
  await page.refreshCart();
  requests[2].resolve(unavailable);
  await pending;
  assert.deepStrictEqual(cart, []);
  assert.strictEqual(page.data.isEmpty, true);
  assert.strictEqual(page.data.cartLoading, false);

  cart = [{ productId: "A", quantity: 1, priceFen: 1000, selected: true }];
  const hidden = page.refreshCart();
  page.onHide();
  requests[3].resolve(unavailable);
  await hidden;
  assert.strictEqual(cart[0].selected, true);
  assert.strictEqual(saves, 0);
  console.log("Cart ignores stale validations and blocks checkout during refresh");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
