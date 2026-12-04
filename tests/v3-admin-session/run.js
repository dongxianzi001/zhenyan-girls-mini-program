const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function deferred() {
  let resolve;
  const promise = new Promise((complete) => { resolve = complete; });
  return { promise, resolve };
}

async function main() {
  const file = path.join(__dirname, "../../admin-web/src/stores/admin-session.js");
  const script = fs.readFileSync(file, "utf8").replace(/^import .*$/gm, "").replace(/^export /gm, "");
  const status = deferred();
  const logout = deferred();
  const user = { username: "fixture" };
  let userReads = 0;
  let statusReads = 0;
  let logoutCalls = 0;
  let statusReply = status.promise;
  const context = {
    reactive: (value) => value,
    getSessionUser: async () => { userReads++; return user; },
    getAdminStatus: () => { statusReads++; return statusReply; },
    logout: () => { logoutCalls++; return logout.promise; }
  };
  vm.runInNewContext(script + "\nthis.api = { adminSession, clearAdminSession, refreshAdminSession };", context);
  const { adminSession, clearAdminSession, refreshAdminSession } = context.api;

  let concurrentFinished = false;
  const first = refreshAdminSession();
  const concurrent = refreshAdminSession().then(() => { concurrentFinished = true; });
  await new Promise(setImmediate);
  assert.equal(userReads, 1);
  assert.equal(statusReads, 1);
  assert.equal(concurrentFinished, false, "both route guards must await the server decision");
  status.resolve({ isAdmin: true });
  await Promise.all([first, concurrent]);
  assert.equal(adminSession.isAdmin, true);

  const lateStatus = deferred();
  statusReply = lateStatus.promise;
  const pendingRefresh = refreshAdminSession();
  await new Promise(setImmediate);
  const pendingLogout = clearAdminSession();
  const duplicateLogout = clearAdminSession();
  assert.equal(adminSession.isAdmin, false);
  assert.equal(adminSession.user, null);
  const duringLogout = refreshAdminSession();
  lateStatus.resolve({ isAdmin: true });
  await pendingRefresh;
  assert.equal(adminSession.isAdmin, false, "a response from before logout must not restore the local session");
  assert.equal(userReads, 2);
  assert.equal(logoutCalls, 1);
  logout.resolve();
  await Promise.all([pendingLogout, duplicateLogout, duringLogout]);
  assert.equal(adminSession.loading, false);
  assert.equal(adminSession.isAdmin, false);

  statusReply = Promise.resolve({ isAdmin: false });
  await refreshAdminSession();
  assert.equal(adminSession.user, user);
  assert.equal(adminSession.isAdmin, false);
  console.log("Admin session waits for authorization and discards responses from before logout");
}

async function testLoginSubmission() {
  const file = path.join(__dirname, "../../admin-web/src/views/LoginPage.vue");
  const component = fs.readFileSync(file, "utf8");
  const script = component.split("<script setup>")[1].split("</script>")[0].replace(/^import .*$/gm, "");
  const first = deferred();
  let loginCalls = 0;
  let statusCalls = 0;
  const redirects = [];
  const errors = [];
  const adminSession = {};
  const context = {
    reactive: value => value,
    ref: value => ({ value }),
    useRouter: () => ({ replace: async (route) => { redirects.push(route); } }),
    useRoute: () => ({ query: {} }),
    ElMessage: { warning() {}, error: (message) => errors.push(message) },
    login: () => { loginCalls++; return first.promise; },
    getAdminStatus: async () => { statusCalls++; return { isAdmin: true }; },
    clearAdminSession: async () => { Object.assign(adminSession, { checked: true, user: null, isAdmin: false }); },
    adminSession
  };
  vm.runInNewContext(script + "\nthis.api = { form, loading, submit };", context);
  const { form, loading, submit } = context.api;
  form.username = "fixture-admin";
  form.password = "fixture-password";
  const submission = submit();
  const duplicate = submit();
  assert.equal(loginCalls, 1, "only one sign-in request may be in flight");
  first.resolve({ username: form.username });
  await Promise.all([submission, duplicate]);
  assert.equal(statusCalls, 1);
  assert.equal(adminSession.isAdmin, true);
  assert.deepEqual(redirects, ["/"]);
  assert.equal(loading.value, false);
  assert.match(component, /native-type="submit"/);
  assert.doesNotMatch(component, /(?:@keyup\.enter|@click)="submit"/);

  context.getAdminStatus = async () => { throw Error("authorization unavailable"); };
  await submit();
  assert.equal(adminSession.isAdmin, false);
  assert.equal(adminSession.user, null);
  assert.equal(errors.at(-1), "authorization unavailable");
  assert.deepEqual(redirects, ["/"]);
  console.log("Admin login submits once and keeps failed authorization signed out");
}

main().then(testLoginSubmission).catch((error) => { console.error(error); process.exitCode = 1; });
