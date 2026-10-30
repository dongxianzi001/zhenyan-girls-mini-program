const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const CLOUD_ROOT = path.join(ROOT, "cloudfunctions");
const TEST_ENV_ID = "zhenyan-test-d2grtc0azb3718b06";
const PROD_ENV_ID = "cloud1-d0gg4j781065160fc";
const COMMAND_TIMEOUT_MS = 30 * 60 * 1000;

const FUNCTION_NAMES = Object.freeze([
  "userApi", "productApi", "addressApi", "homeConfigApi",
  "referralApi", "replacementApi", "businessApi", "orderApi", "walletApi",
  "adminAuthApi", "adminUserApi", "adminProductApi", "adminHomeConfigApi",
  "adminAgentApi", "adminSettingsApi", "adminOrderApi", "adminRewardApi"
]);

const FORBIDDEN_FUNCTION_NAMES = Object.freeze([
  "shared", "initDatabase", "quickstartFunctions", "login", "initTestEnvironment"
]);

const PRECHECKS = Object.freeze([
  ["run", "sync:cloud-shared"],
  ["run", "check:cloud-shared"],
  ["test"]
]);

function createError(code, message, details) {
  const error = new Error(message);
  error.code = code;
  if (details) error.details = details;
  return error;
}

function assertNoArguments(args) {
  if (args.length) {
    throw createError("TEST_DEPLOY_ARGUMENTS_NOT_ALLOWED", "测试云函数部署脚本不接受环境、force或其他命令行参数");
  }
}

function assertFixedEnvironment(targetEnvId) {
  if (targetEnvId !== TEST_ENV_ID || targetEnvId === PROD_ENV_ID) {
    throw createError("TEST_DEPLOY_ENVIRONMENT_MISMATCH", "部署目标不是固定测试环境，操作已拒绝");
  }
}

function assertDeploymentManifest(functionNames) {
  const duplicates = functionNames.filter((name, index) => functionNames.indexOf(name) !== index);
  const forbidden = functionNames.filter((name) => FORBIDDEN_FUNCTION_NAMES.includes(name));
  if (duplicates.length || forbidden.length) {
    throw createError("INVALID_TEST_DEPLOY_MANIFEST", "测试部署清单包含重复或禁止部署的函数");
  }
}

function assertFunctionDirectories(functionNames, fsApi = fs) {
  const missing = [];
  for (const name of functionNames) {
    const directory = path.join(CLOUD_ROOT, name);
    if (!fsApi.existsSync(path.join(directory, "index.js"))) missing.push(`${name}/index.js`);
    if (!fsApi.existsSync(path.join(directory, "package.json"))) missing.push(`${name}/package.json`);
  }
  if (missing.length) {
    throw createError("CLOUD_FUNCTION_DIRECTORY_INCOMPLETE", `云函数目录不完整：${missing.join(", ")}`, { missing });
  }
}

function redactSecrets(value) {
  return String(value || "").replace(
    /(TENCENTCLOUD_(?:SECRETID|SECRETKEY|SESSIONTOKEN)|SECRET(?:_?ID|_?KEY)?|API[_ -]?KEY)\s*[=:]\s*[^\s,}]+/gi,
    "$1=[REDACTED]"
  );
}

function sanitizeCommandOutput(value) {
  return redactSecrets(value).replace(/\r/g, "").trim().split("\n").slice(-8).join("\n").slice(0, 1200);
}

function appendBounded(current, chunk, limit = 128 * 1024) {
  const combined = current + String(chunk || "");
  return combined.length > limit ? combined.slice(-limit) : combined;
}

function runProcess(command, args, options = {}) {
  const spawnImpl = options.spawnImpl || spawn;
  const timeoutMs = options.timeoutMs || COMMAND_TIMEOUT_MS;
  const stdoutWriter = options.stdoutWriter || ((value) => process.stdout.write(value));
  const stderrWriter = options.stderrWriter || ((value) => process.stderr.write(value));

  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnImpl(command, args, {
        cwd: options.cwd,
        env: process.env,
        shell: false,
        stdio: [options.interactive ? "inherit" : "ignore", "pipe", "pipe"],
        windowsHide: false
      });
    } catch (error) {
      reject(createError("COMMAND_START_FAILED", `命令未能启动：${command}`, { summary: sanitizeCommandOutput(error.message) }));
      return;
    }

    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (child && typeof child.kill === "function") child.kill();
    }, timeoutMs);

    if (child.stdout) child.stdout.on("data", (chunk) => {
      stdout = appendBounded(stdout, chunk);
      if (options.echo !== false) stdoutWriter(redactSecrets(chunk));
    });
    if (child.stderr) child.stderr.on("data", (chunk) => {
      stderr = appendBounded(stderr, chunk);
      if (options.echo !== false) stderrWriter(redactSecrets(chunk));
    });

    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(createError("COMMAND_START_FAILED", `命令未能启动：${command}`, { summary: sanitizeCommandOutput(error.message) }));
    });

    // close fires only after the process exits and its stdio streams close.
    child.once("close", (exitCode, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (timedOut) {
        reject(createError("COMMAND_TIMEOUT", `命令执行超时：${command}`, { exitCode, signal, summary: sanitizeCommandOutput(stderr || stdout) }));
        return;
      }
      resolve({ exitCode, signal, stdout, stderr });
    });
  });
}

function assertSafeCmdToken(value, label) {
  if (!/^[A-Za-z0-9_.:-]+$/.test(String(value || ""))) {
    throw createError("UNSAFE_WINDOWS_COMMAND_TOKEN", `${label}包含不安全字符`);
  }
  return String(value);
}

function buildWindowsCommand(command, args) {
  const safeCommand = assertSafeCmdToken(command, "命令");
  const safeArgs = args.map((arg) => assertSafeCmdToken(arg, "命令参数"));
  return ["call", safeCommand].concat(safeArgs).join(" ");
}

function commandInvocation(command, args, platform = process.platform) {
  if (platform !== "win32") return { command, args: args.slice() };
  return {
    command: "cmd.exe",
    args: ["/d", "/s", "/c", buildWindowsCommand(command, args)]
  };
}

async function executeCommand(command, args, options) {
  const invocation = commandInvocation(command, args, options.platform);
  return runProcess(invocation.command, invocation.args, options);
}

function deployArguments(functionName) {
  if (!FUNCTION_NAMES.includes(functionName)) {
    throw createError("UNKNOWN_TEST_DEPLOY_FUNCTION", "函数不在固定测试部署白名单中");
  }
  return ["fn", "deploy", functionName, "-e", TEST_ENV_ID, "--install-dependency", "true"];
}

function listArguments() {
  return ["fn", "list", "--json", "--limit", "100", "-e", TEST_ENV_ID];
}

function parseFunctionListJson(output) {
  const clean = String(output || "").replace(/\u001b\[[0-9;]*m/g, "").trim();
  const starts = [];
  for (let index = clean.indexOf("["); index >= 0; index = clean.indexOf("[", index + 1)) starts.push(index);
  for (let index = starts.length - 1; index >= 0; index -= 1) {
    try {
      const parsed = JSON.parse(clean.slice(starts[index]));
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item && item.name || "").trim()).filter(Boolean);
      }
    } catch (error) {
      // CloudBase CLI may print a short banner before its JSON payload.
    }
  }
  throw createError("TEST_CLOUD_FUNCTION_VERIFY_INVALID_JSON", "无法解析CloudBase CLI函数列表JSON");
}

async function runChecked(command, args, options, failureCode, failureMessage) {
  const result = await executeCommand(command, args, options);
  if (result.exitCode !== 0) {
    throw createError(failureCode, failureMessage, {
      exitCode: result.exitCode,
      signal: result.signal,
      summary: sanitizeCommandOutput(result.stderr || result.stdout)
    });
  }
  return result;
}

async function deployTestCloudFunctions(options = {}) {
  const log = options.log || console.log;
  const args = options.args || process.argv.slice(2);
  const platform = options.platform || process.platform;
  const processOptions = {
    spawnImpl: options.spawnImpl,
    stdoutWriter: options.stdoutWriter,
    stderrWriter: options.stderrWriter,
    timeoutMs: options.timeoutMs,
    platform
  };

  assertNoArguments(args);
  assertFixedEnvironment(TEST_ENV_ID);
  assertDeploymentManifest(FUNCTION_NAMES);
  assertFunctionDirectories(FUNCTION_NAMES, options.fsApi || fs);

  await runChecked(
    platform === "win32" ? "where.exe" : "which",
    [platform === "win32" ? "tcb.cmd" : "tcb"],
    Object.assign({}, processOptions, { cwd: ROOT, echo: false }),
    "TCB_CLI_NOT_FOUND",
    "未找到 CloudBase CLI，请先执行：npm.cmd install -g @cloudbase/cli"
  );

  for (const precheck of PRECHECKS) {
    log(`[PRECHECK] npm ${precheck.join(" ")}`);
    await runChecked(
      platform === "win32" ? "npm.cmd" : "npm",
      precheck,
      Object.assign({}, processOptions, { cwd: ROOT, interactive: false }),
      "TEST_DEPLOY_PRECHECK_FAILED",
      `部署前检查失败：npm ${precheck.join(" ")}`
    );
  }

  const successful = [];
  for (let index = 0; index < FUNCTION_NAMES.length; index += 1) {
    const name = FUNCTION_NAMES[index];
    const number = String(index + 1).padStart(2, "0");
    const label = `[${number}/${FUNCTION_NAMES.length}] ${name}`;
    const cwd = path.join(CLOUD_ROOT, name);
    log(label);
    log(`TEST ENV: ${TEST_ENV_ID}`);
    log(`CWD: ${path.relative(ROOT, cwd).replace(/\\/g, "/")}`);
    log("DEPLOYING...");
    try {
      await runChecked(
        platform === "win32" ? "tcb.cmd" : "tcb",
        deployArguments(name),
        Object.assign({}, processOptions, { cwd, interactive: true }),
        "TEST_CLOUD_FUNCTION_DEPLOY_FAILED",
        `测试云函数部署失败：${name}`
      );
      successful.push(name);
      log(`${label} SUCCESS`);
    } catch (error) {
      log(`${label} FAILED`);
      log(`EXIT CODE: ${error.details && error.details.exitCode !== undefined ? error.details.exitCode : "NOT_STARTED"}`);
      log(`ERROR: ${error.details && error.details.summary ? error.details.summary : error.message}`);
      error.successful = successful.slice();
      error.failedFunction = name;
      throw error;
    }
  }

  const listResult = await runChecked(
    platform === "win32" ? "tcb.cmd" : "tcb",
    listArguments(),
    Object.assign({}, processOptions, { cwd: ROOT, interactive: false, echo: false }),
    "TEST_CLOUD_FUNCTION_VERIFY_FAILED",
    "测试环境云函数列表验证失败"
  );
  const deployedNames = parseFunctionListJson(listResult.stdout);
  const missing = FUNCTION_NAMES.filter((name) => !deployedNames.includes(name));
  if (missing.length) {
    throw createError("TEST_CLOUD_FUNCTION_VERIFY_FAILED", `测试环境缺少云函数：${missing.join(", ")}`, { missing });
  }

  log(`成功：${successful.length}`);
  log("失败：0");
  log(`TEST ENV：${TEST_ENV_ID}`);
  return { success: true, testEnvId: TEST_ENV_ID, successful, failed: [] };
}

if (require.main === module) {
  deployTestCloudFunctions().catch((error) => {
    console.error(`[${error.code || "TEST_DEPLOY_FAILED"}] ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  TEST_ENV_ID, PROD_ENV_ID, FUNCTION_NAMES, FORBIDDEN_FUNCTION_NAMES, PRECHECKS,
  assertNoArguments, assertFixedEnvironment, assertDeploymentManifest, assertFunctionDirectories,
  redactSecrets, sanitizeCommandOutput, runProcess, buildWindowsCommand, commandInvocation,
  deployArguments, listArguments, parseFunctionListJson, deployTestCloudFunctions
};
