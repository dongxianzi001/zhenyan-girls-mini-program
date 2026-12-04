const businessApi = require("./business");
const { createBusinessPreview } = require("../dev-fixtures/business-preview");
const previewConfig = require("../config/ui-preview");

let cachedScenario = "";
let cachedPreview = null;

function selectBusinessDataSource(envVersion, enabled, scenario) {
  if (!previewConfig.isUiPreviewAllowed(envVersion, enabled)) return businessApi;
  if (!cachedPreview || cachedScenario !== scenario) {
    cachedScenario = scenario;
    cachedPreview = createBusinessPreview(scenario || "mature");
  }
  return cachedPreview;
}

function currentSource() {
  const state = previewConfig.getUiPreviewState();
  return selectBusinessDataSource(state.available ? "develop" : "", state.enabled, state.scenario);
}

function invoke(method, options) { return currentSource()[method](options); }
function getMyDashboard() { return invoke("getMyDashboard"); }
function listMyDirectMembers(options) { return invoke("listMyDirectMembers", options); }
function listMyTeamMembers(options) { return invoke("listMyTeamMembers", options); }
function getMyTeamMemberDetail(options) { return invoke("getMyTeamMemberDetail", options); }
function listMyTeamOrders(options) { return invoke("listMyTeamOrders", options); }
function setUiPreviewScenario(scenario) { cachedPreview = null; cachedScenario = ""; return previewConfig.setUiPreviewScenario(scenario); }

module.exports = {
  getMyDashboard,
  listMyDirectMembers,
  listMyTeamMembers,
  getMyTeamMemberDetail,
  listMyTeamOrders,
  getUiPreviewState: previewConfig.getUiPreviewState,
  setUiPreviewScenario,
  selectBusinessDataSource
};
