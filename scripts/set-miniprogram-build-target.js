const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const TARGET_FILE = path.join(ROOT, "miniprogram", "config", "build-target.js");
const environment = require(path.join(ROOT, "miniprogram", "config", "environment.js"));
const targets = require(path.join(ROOT, "miniprogram", "config", "environment-targets.js"));
const VALID_TARGETS = ["development", "production-review", "production-release"];
const requestedTarget = String(process.argv[2] || "").trim();

function fail(message) { throw new Error(message); }

if (!VALID_TARGETS.includes(requestedTarget)) {
  console.error(`[miniprogram-build-target] invalid target: ${requestedTarget || "<empty>"}`);
  process.exit(1);
}

const content = [
  "// Keep the checked-in default on development. Use the build-target script",
  "// for local packaging, then run miniprogram:restore-development.",
  `const BUILD_TARGET = "${requestedTarget}";`,
  "",
  "module.exports = { BUILD_TARGET };",
  ""
].join("\n");
try {
  if (targets.TEST_CLOUDBASE_ENV_ID !== "zhenyan-test-d2grtc0azb3718b06") fail("unexpected TEST CloudBase environment");
  if (targets.PRODUCTION_CLOUDBASE_ENV_ID !== "cloud1-d0gg4j781065160fc") fail("unexpected production CloudBase environment");
  const formal = requestedTarget === "production-release";
  const args = process.argv.slice(3);
  if (formal && (args.length !== 1 || args[0] !== `--env-id=${targets.PRODUCTION_CLOUDBASE_ENV_ID}`)) {
    fail("production-release requires the exact production --env-id");
  }
  if (!formal && args.length) fail("unexpected build target options");

  for (const version of ["develop", "trial", "release", "unknown"]) {
    const testRuntime = requestedTarget !== "production-review" && ["develop", "trial"].includes(version);
    const expected = formal && ["trial", "release"].includes(version) ? targets.PRODUCTION_CLOUDBASE_ENV_ID
      : testRuntime ? targets.TEST_CLOUDBASE_ENV_ID : "";
    const resolved = environment.resolveCloudEnvironment(version, undefined, requestedTarget);
    if (resolved.envId !== expected || resolved.valid !== Boolean(expected)) fail(`unexpected environment for ${version}`);
  }
  fs.writeFileSync(TARGET_FILE, content, "utf8");
  console.log(`Local build target: ${requestedTarget}. No cloud or publishing operation was performed.`);
  if (formal) console.log("Restore TEST development with npm run miniprogram:restore-development after packaging.");
  else if (requestedTarget === "production-review") console.log("Cloud access is disabled for this target.");
} catch (error) {
  console.error(`[miniprogram-build-target] ${error.message || error}`);
  process.exitCode = 1;
}
