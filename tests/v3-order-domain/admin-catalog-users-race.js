const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

async function check(name, service, imageField) {
  const file = path.join(__dirname, "../../admin-web/src/views", name + ".vue");
  const script = fs.readFileSync(file, "utf8").split("<script setup>")[1].split("</script>")[0]
    .replace(/^import .*;\s*$/gm, "");
  const requests = [];
  const images = [];
  const context = {
    ref: (value) => ({ value }), reactive: (value) => value,
    useRoute: () => ({ query: {} }), useRouter: () => ({ replace() {} }), onMounted() {},
    [service]: () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
    resolveCloudFileUrl: () => new Promise((resolve) => images.push(resolve)),
    friendlyError: (error) => error.message,
  };
  vm.createContext(context);
  vm.runInContext(script + "\nthis.page = { load, rows, loading, loadError, total };", context);
  const page = context.page;
  const first = page.load();
  requests[0].resolve({ list: [{ _id: "old", [imageField]: "cloud://old" }], total: 1 });
  await Promise.resolve();
  const second = page.load();
  requests[1].resolve({ list: [{ _id: "new" }], total: 1 });
  await second;
  images[0]("https://example.invalid/old");
  await first;
  assert.strictEqual(page.rows.value[0]._id, "new", name + " ignored stale image response");
  const failed = page.load();
  requests[2].reject(new Error("网络错误"));
  await failed;
  assert.strictEqual(page.rows.value.length, 0);
  assert.strictEqual(page.total.value, 0);
  assert.strictEqual(page.loadError.value, "网络错误");
  assert.strictEqual(page.loading.value, false);
}

(async () => {
  await check("ProductsPage", "listProducts", "coverImage");
  await check("UsersPage", "getUsers", "avatarUrl");
  console.log("Admin product and user lists handle stale image responses and errors");
})().catch((error) => { console.error(error); process.exitCode = 1; });
