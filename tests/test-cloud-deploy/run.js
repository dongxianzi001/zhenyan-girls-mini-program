const assert = require("assert");
const path = require("path");
const { EventEmitter } = require("events");

const ROOT = path.resolve(__dirname, "..", "..");
const deploy = require(path.join(ROOT, "scripts", "deploy-test-cloudfunctions"));
const tests = [];
function test(name, run) { tests.push({ name, run }); }

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => setImmediate(() => child.emit("close", null, "SIGTERM"));
  return child;
}

function autoSpawn(calls, decide) {
  return (command, args, options) => {
    const child = fakeChild();
    const call = { command, args: args.slice(), options, child };
    calls.push(call);
    const spec = decide ? decide(call) || {} : {};
    if (spec.manual) return child;
    setImmediate(() => {
      if (spec.error) return child.emit("error", spec.error);
      if (spec.stdout) child.stdout.emit("data", spec.stdout);
      if (spec.stderr) child.stderr.emit("data", spec.stderr);
      child.emit("close", spec.exitCode === undefined ? 0 : spec.exitCode, spec.signal || null);
    });
    return child;
  };
}

function commandLine(call) { return String(call.args[3] || ""); }
function successfulSpawn(calls) {
  return autoSpawn(calls, (call) => commandLine(call).includes("fn list")
    ? { stdout: `CloudBase CLI 3.8.1\n${JSON.stringify(deploy.FUNCTION_NAMES.map((name) => ({ name, status: "Active" })))}` }
    : {});
}
const quiet = { stdoutWriter() {}, stderrWriter() {} };

test("prechecks never rewrite shared deployment files", () => {
  const scripts = require(path.join(ROOT, "package.json")).scripts;
  assert.strictEqual(scripts.pretest, "npm run check:cloud-shared");
  assert(!deploy.PRECHECKS.some((args) => args.includes("sync:cloud-shared")));
  assert(deploy.PRECHECKS.some((args) => args.includes("check:cloud-shared")));
});

test("1 child process that cannot start never succeeds", async () => {
  await assert.rejects(
    deploy.runProcess("cmd.exe", [], Object.assign({ spawnImpl: autoSpawn([], () => ({ error: new Error("spawn failed") })) }, quiet)),
    (error) => error.code === "COMMAND_START_FAILED"
  );
});

test("2 non-zero exit is not marked SUCCESS", async () => {
  const calls = []; const logs = [];
  const spawnImpl = autoSpawn(calls, (call) => commandLine(call).includes("fn deploy userApi")
    ? { exitCode: 7, stderr: "deploy rejected" } : {});
  await assert.rejects(deploy.deployTestCloudFunctions({ spawnImpl, log: (value) => logs.push(value), args: [], platform: "win32", ...quiet }));
  assert(!logs.includes("[01/17] userApi SUCCESS"));
  assert(logs.includes("[01/17] userApi FAILED"));
});

test("3 emitted spawn error never succeeds", async () => {
  const calls = []; const logs = [];
  const spawnImpl = autoSpawn(calls, (call) => commandLine(call).includes("fn deploy userApi")
    ? { error: new Error("ENOENT") } : {});
  await assert.rejects(deploy.deployTestCloudFunctions({ spawnImpl, log: (value) => logs.push(value), args: [], platform: "win32", ...quiet }));
  assert(!logs.some((line) => line.endsWith("userApi SUCCESS")));
});

test("4 success waits for the real close event", async () => {
  const calls = []; let resolved = false;
  const pending = deploy.runProcess("cmd.exe", ["/c", "test"], Object.assign({ spawnImpl: autoSpawn(calls, () => ({ manual: true })) }, quiet))
    .then(() => { resolved = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(resolved, false);
  calls[0].child.emit("close", 0, null);
  await pending;
  assert.equal(resolved, true);
});

test("5 Windows commands use cmd.exe with shell false", async () => {
  const calls = [];
  await deploy.runProcess("cmd.exe", ["/d", "/s", "/c", "call tcb.cmd --version"], Object.assign({ spawnImpl: autoSpawn(calls) }, quiet));
  assert.equal(calls[0].options.shell, false);
  assert.deepStrictEqual(calls[0].args.slice(0, 3), ["/d", "/s", "/c"]);
});

test("6 each deploy keeps the concrete function cwd", async () => {
  const calls = [];
  await deploy.deployTestCloudFunctions({ spawnImpl: successfulSpawn(calls), log() {}, args: [], platform: "win32", ...quiet });
  const functionCalls = calls.filter((call) => commandLine(call).includes("fn deploy"));
  assert.equal(functionCalls.length, 17);
  functionCalls.forEach((call, index) => {
    assert.equal(call.options.cwd, path.join(ROOT, "cloudfunctions", deploy.FUNCTION_NAMES[index]));
    assert(!commandLine(call).includes("--dir"));
  });
});

test("7 every deploy explicitly targets fixed TEST", async () => {
  const calls = [];
  await deploy.deployTestCloudFunctions({ spawnImpl: successfulSpawn(calls), log() {}, args: [], platform: "win32", ...quiet });
  calls.filter((call) => commandLine(call).includes("fn deploy")).forEach((call) => {
    assert(commandLine(call).includes(`-e ${deploy.TEST_ENV_ID}`));
    assert(!commandLine(call).includes(deploy.PROD_ENV_ID));
  });
});

test("8 PROD target cannot be injected", () => {
  assert.throws(() => deploy.assertFixedEnvironment(deploy.PROD_ENV_ID), /部署目标不是固定测试环境/);
  assert.throws(() => deploy.deployArguments(deploy.PROD_ENV_ID), /不在固定测试部署白名单/);
});

test("9 extra CLI arguments are rejected", () => {
  assert.throws(() => deploy.assertNoArguments(["--env", deploy.PROD_ENV_ID]), /不接受环境/);
  assert.throws(() => deploy.assertNoArguments(["--force"]), /不接受环境/);
});

test("10 existing userApi is redeployed normally", async () => {
  const calls = [];
  const result = await deploy.deployTestCloudFunctions({ spawnImpl: successfulSpawn(calls), log() {}, args: [], platform: "win32", ...quiet });
  assert(result.successful.includes("userApi"));
  assert(calls.some((call) => commandLine(call).includes("fn deploy userApi")));
});

test("11 final verification is JSON and TEST-only", () => {
  const args = deploy.listArguments();
  assert(args.includes("--json")); assert(args.includes("--limit"));
  assert.equal(args[args.indexOf("-e") + 1], deploy.TEST_ENV_ID);
  assert(!args.includes(deploy.PROD_ENV_ID));
});

test("12 fn list parser ignores banners ANSI and table spacing", () => {
  const output = `CloudBase CLI 3.8.1\n\u001b[32mstatus\u001b[0m\n${JSON.stringify([{ name: "userApi" }, { name: "productApi" }])}`;
  assert.deepStrictEqual(deploy.parseFunctionListJson(output), ["userApi", "productApi"]);
  assert.throws(() => deploy.parseFunctionListJson("userApi       Nodejs18 Active"), /无法解析/);
});

test("13 stdout and stderr are redacted before display", async () => {
  const displayed = [];
  const spawnImpl = autoSpawn([], () => ({
    stdout: "TENCENTCLOUD_SECRETID=private-id\n",
    stderr: "TENCENTCLOUD_SECRETKEY=private-key\nTENCENTCLOUD_SESSIONTOKEN=private-token\n"
  }));
  await deploy.runProcess("cmd.exe", [], {
    spawnImpl,
    stdoutWriter: (value) => displayed.push(value), stderrWriter: (value) => displayed.push(value)
  });
  const output = displayed.join("");
  assert(!output.includes("private-id")); assert(!output.includes("private-key")); assert(!output.includes("private-token"));
});

test("14 first failed function stops all later deploys", async () => {
  const calls = [];
  const spawnImpl = autoSpawn(calls, (call) => commandLine(call).includes("fn deploy addressApi")
    ? { exitCode: 9, stderr: "failed" } : {});
  await assert.rejects(deploy.deployTestCloudFunctions({ spawnImpl, log() {}, args: [], platform: "win32", ...quiet }));
  const deployed = calls.filter((call) => commandLine(call).includes("fn deploy")).map(commandLine);
  assert.equal(deployed.length, 3); assert(deployed[2].includes("addressApi"));
  assert(!calls.some((call) => commandLine(call).includes("fn list")));
});

test("15 forbidden functions remain outside the fixed manifest", () => {
  ["shared", "initDatabase", "quickstartFunctions", "login", "initTestEnvironment"].forEach((name) => assert(!deploy.FUNCTION_NAMES.includes(name)));
});

(async () => {
  let passed = 0;
  for (const item of tests) {
    await item.run(); passed += 1; console.log(`PASS ${item.name}`);
  }
  console.log(`Test cloud deployment tests passed: ${passed}`);
})().catch((error) => { console.error(error); process.exitCode = 1; });
