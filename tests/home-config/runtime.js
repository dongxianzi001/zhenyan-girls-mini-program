const assert = require("node:assert/strict");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const vm = require("node:vm");

const entry = require.resolve("../../cloudfunctions/homeConfigApi/index.js");
const requireFromEntry = createRequire(entry);
const code = fs.readFileSync(entry, "utf8");
const testEnv = "zhenyan-test-d2grtc0azb3718b06";
const prodEnv = "cloud1-d0gg4j781065160fc";
const request = { action: "getHomeConfig" };

function fixture(env, rows) {
  const exports = {};
  let reads = 0;
  const sdk = {
    DYNAMIC_CURRENT_ENV: Symbol("runtime environment"),
    init(options) { assert.equal(options.env, this.DYNAMIC_CURRENT_ENV); },
    database() {
      return {
        collection(name) {
          assert.equal(name, "homeConfigs");
          return {
            where(filter) {
              assert.equal(filter.enabled, true);
              return {
                limit(count) {
                  assert.equal(count, 1);
                  return { async get() { reads++; return { data: rows }; } };
                }
              };
            }
          };
        }
      };
    }
  };
  vm.runInNewContext(code, {
    exports,
    process: { env },
    require: (name) => name === "wx-server-sdk" ? sdk : requireFromEntry(name)
  }, { filename: entry });
  return { call: exports.main, reads: () => reads };
}

async function run() {
  const publicConfig = { hero: { title: "运营首页" }, internalNote: "private fixture" };
  const formalEnv = { TCB_ENV: prodEnv, V3_FORMAL_ORDER_RELEASE: "enabled" };
  const formal = fixture(formalEnv, [publicConfig]);
  const result = await formal.call(request, { namespace: prodEnv });
  assert.equal(result.success, true);
  assert.equal(result.data.hero.title, publicConfig.hero.title);
  assert.equal(Object.hasOwn(result.data, "internalNote"), false);
  assert.equal((await formal.call({ action: "updateHomeConfig" }, { namespace: prodEnv })).code, "INVALID_ACTION");
  assert.equal(formal.reads(), 1);

  const test = fixture({ TCB_ENV: testEnv }, []);
  const testResult = await test.call(request, { namespace: testEnv });
  assert.equal(testResult.success, true);
  assert.equal(testResult.data.hero.title, "臻颜少女");
  assert.equal(test.reads(), 1);

  const deniedCases = [
    [{ TCB_ENV: prodEnv }, prodEnv],
    [{ V3_FORMAL_ORDER_RELEASE: "enabled" }, prodEnv],
    [formalEnv, testEnv],
    [{ ...formalEnv, SCF_NAMESPACE: testEnv }, prodEnv],
    [{ TCB_ENV: "unrelated", V3_FORMAL_ORDER_RELEASE: "enabled" }, "unrelated"]
  ];
  for (const [env, namespace] of deniedCases) {
    const denied = fixture(env, [publicConfig]);
    assert.equal((await denied.call({ ...request, envId: prodEnv }, { namespace })).code, "TEST_ENVIRONMENT_REQUIRED");
    assert.equal(denied.reads(), 0);
  }
  console.log("Home config runtime: TEST fallback, formal public read and fail-closed isolation passed");
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
