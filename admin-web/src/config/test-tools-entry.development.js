import { defineAsyncComponent } from "vue";
import { adminEnvironment } from "./environment";
import { isTestToolsEnvironment } from "./test-tools-policy";

const enabled = isTestToolsEnvironment(adminEnvironment);

export const testToolRoutes = enabled
  ? [{ path: "settings/test-tools", component: () => import("../views/TestToolsPage.vue"), meta: { testOnly: true } }]
  : [];

export const testToolsMenuItem = enabled
  ? defineAsyncComponent(() => import("../components/TestToolsMenuItem.vue"))
  : null;
