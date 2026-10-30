const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const cloudRoot = path.join(root, "cloudfunctions");
const sharedRoot = path.join(cloudRoot, "shared");
const checkOnly = process.argv.includes("--check");
const generatedHeader = "// AUTO-GENERATED FROM cloudfunctions/shared\n// DO NOT EDIT DIRECTLY\n\n";
const localSharedPattern = /require\s*\(\s*["'](?:\.\/|(?:\.\.\/)+)_shared\/([^"']+)["']\s*\)/g;
const sharedDependencyPattern = /require\s*\(\s*["']\.\/([^"']+)["']\s*\)/g;
const forbiddenPattern = /require\s*\(\s*["'](?:\.\/)?(?:\.\.\/)+shared\//;

function listJsFiles(directory, ignoredNames) {
  const files = [];
  if (!fs.existsSync(directory)) return files;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (ignoredNames.has(entry.name)) continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...listJsFiles(fullPath, ignoredNames));
    else if (entry.isFile() && entry.name.endsWith(".js")) files.push(fullPath);
  }
  return files;
}

function normalizeModulePath(value) {
  const normalized = value.replace(/\\/g, "/").replace(/\.js$/, "");
  if (!normalized || normalized.startsWith("../") || path.isAbsolute(normalized)) {
    throw new Error(`Invalid shared module path: ${value}`);
  }
  return normalized + ".js";
}

function sourceContent(relativePath) {
  const filePath = path.resolve(sharedRoot, relativePath);
  if (!filePath.startsWith(sharedRoot + path.sep) || !fs.existsSync(filePath)) {
    throw new Error(`Shared source not found: cloudfunctions/shared/${relativePath}`);
  }
  return fs.readFileSync(filePath, "utf8");
}

function collectDependencies(relativePath, collected) {
  if (collected.has(relativePath)) return;
  const content = sourceContent(relativePath);
  collected.add(relativePath);
  sharedDependencyPattern.lastIndex = 0;
  let match;
  while ((match = sharedDependencyPattern.exec(content))) {
    const dependency = normalizeModulePath(path.posix.join(path.posix.dirname(relativePath), match[1]));
    if (fs.existsSync(path.join(sharedRoot, dependency))) collectDependencies(dependency, collected);
  }
}

function getFunctionDirectories() {
  return fs.readdirSync(cloudRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "shared")
    .map((entry) => path.join(cloudRoot, entry.name));
}

function getRequiredModules(functionDirectory) {
  const required = new Set();
  const files = listJsFiles(functionDirectory, new Set(["node_modules", "_shared"]));
  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    if (forbiddenPattern.test(content)) {
      throw new Error(`${path.relative(root, file)} still requires cloudfunctions/shared outside its deployment directory`);
    }
    localSharedPattern.lastIndex = 0;
    let match;
    while ((match = localSharedPattern.exec(content))) {
      collectDependencies(normalizeModulePath(match[1]), required);
    }
  }
  return required;
}

function expectedContent(relativePath) {
  return generatedHeader + sourceContent(relativePath);
}

function assertGenerated(functionDirectory, required) {
  const targetRoot = path.join(functionDirectory, "_shared");
  const actualFiles = listJsFiles(targetRoot, new Set()).map((file) => path.relative(targetRoot, file).replace(/\\/g, "/"));
  const expectedFiles = Array.from(required).sort();
  if (actualFiles.sort().join("|") !== expectedFiles.join("|")) {
    throw new Error(`${path.relative(root, targetRoot)} is missing, stale, or contains unexpected generated modules`);
  }
  for (const relativePath of expectedFiles) {
    const targetPath = path.join(targetRoot, relativePath);
    if (fs.readFileSync(targetPath, "utf8") !== expectedContent(relativePath)) {
      throw new Error(`${path.relative(root, targetPath)} is out of sync`);
    }
  }
}

function writeGenerated(functionDirectory, required) {
  const targetRoot = path.resolve(functionDirectory, "_shared");
  if (!targetRoot.startsWith(cloudRoot + path.sep) || path.basename(targetRoot) !== "_shared") {
    throw new Error(`Refusing to replace unsafe path: ${targetRoot}`);
  }
  if (fs.existsSync(targetRoot)) fs.rmSync(targetRoot, { recursive: true, force: true });
  if (!required.size) return;
  for (const relativePath of Array.from(required).sort()) {
    const targetPath = path.join(targetRoot, relativePath);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, expectedContent(relativePath), "utf8");
  }
}

const summary = [];
for (const functionDirectory of getFunctionDirectories()) {
  const required = getRequiredModules(functionDirectory);
  if (checkOnly) assertGenerated(functionDirectory, required);
  else writeGenerated(functionDirectory, required);
  if (required.size) summary.push(`${path.basename(functionDirectory)}: ${Array.from(required).sort().join(", ")}`);
}

console.log(checkOnly ? "Cloud shared deployment copies are valid." : "Cloud shared deployment copies synchronized.");
summary.forEach((line) => console.log(`- ${line}`));
