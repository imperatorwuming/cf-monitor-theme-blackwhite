import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { buildDefaultReportDrafts, defaultNetworkFamilies, enableDefaultReports, weeklyRouteSpeedFeature } from "../reportDefaults";
import { reportCatalog, reportModules, runReportSuite, saveReportSuite, type ReportSuite } from "../reportObservatory";

vi.mock("../reportObservatory", { spy: true });

const require = createRequire(import.meta.url);
const { ENDPOINTS } = require("../../../network-observatory/plugin/src/report-catalog.js");
const { normalizeSuite, planSlots } = require("../../../network-observatory/plugin/src/report-model.js");
const node = { uuid: "00000000-0000-4000-8000-000000000001", name: "Example", group: "US", ip: "192.0.2.1", ipv6: "2001:db8::1" };
const catalog = { endpoints: ENDPOINTS, suites: [] as ReportSuite[], revision: 6, modules: [...reportModules], features: [weeklyRouteSpeedFeature] };

describe("default network plans", () => {
  it("preselects CF inventory families and supplies an IPv4 fallback", () => {
    expect(defaultNetworkFamilies(node)).toEqual(["4", "6"]);
    expect(defaultNetworkFamilies({ ip: "", ipv6: node.ipv6 })).toEqual(["6"]);
    expect(defaultNetworkFamilies({ ip: "", ipv6: "" })).toEqual(["4"]);
  });

  it("creates native-compatible weekly schedules from the shipped endpoint catalog", () => {
    const drafts = buildDefaultReportDrafts(catalog, node, ["4", "6"], false);
    expect(drafts).toHaveLength(2);
    for (const [index, draft] of drafts.entries()) {
      const suite = normalizeSuite(draft);
      const family = index === 0 ? "4" : "6";
      expect(suite.clients).toEqual([node.uuid]);
      expect(suite.inherit).toBe(false);
      expect(suite.trafficAccepted).toBe(false);
      expect(suite.modules.map((module: { module: string }) => module.module)).toEqual(["routes", "ip-quality", "media-unlock"]);
      expect(suite.modules).toEqual(expect.arrayContaining(draft.modules.map(module => expect.objectContaining({ family, timing: module.timing }))));
      const { jobs } = planSlots({ endpoints: {}, inventory: [node], reportResources: [], probes: {} }, suite, suite.modules[0], node.uuid, node.uuid);
      expect(jobs).toHaveLength(3);
      expect(jobs.every((job: { operation: string; executor: string }) => job.operation === "route" && job.executor === "node:" + node.uuid)).toBe(true);
    }
  });

  it("observes paused and inherited plans and enrolls only missing modules", () => {
    const [existing] = buildDefaultReportDrafts(catalog, node, ["4"], false);
    const previous = { ...existing, id: node.uuid, catalogVersion: "test", inherit: true, groups: [node.group], clients: [], enabled: false };
    const withExisting = { ...catalog, suites: [previous] };
    expect(buildDefaultReportDrafts(withExisting, node, ["4"], false)).toEqual([]);
    const [draft] = buildDefaultReportDrafts(withExisting, node, ["4"], true);
    expect(draft.trafficAccepted).toBe(true);
    expect(draft.modules).toHaveLength(1);
    expect(draft.modules[0]).toMatchObject({ module: "china-speed", seconds: 5, streams: [1], maxTrafficMiB: 32 });
    expect(draft.modules[0].endpoints).toHaveLength(3);
    expect(normalizeSuite(draft).modules[0].maxTrafficMiB).toBe(32);
  });

  it("uses daily routes and keeps weekly speed disabled until the service supports it", () => {
    const [draft] = buildDefaultReportDrafts({ ...catalog, features: [] }, node, ["4"], true);
    const suite = normalizeSuite(draft);
    expect(suite.modules[0].timing).toMatchObject({ type: "daily" });
    expect(suite.modules.map((module: { module: string }) => module.module)).toEqual(["routes", "ip-quality", "media-unlock"]);
  });

  it("carries revisions forward and still queues a saved plan if a later save conflicts", async () => {
    vi.mocked(reportCatalog).mockResolvedValueOnce({ ...catalog, inventory: [node] } as Awaited<ReturnType<typeof reportCatalog>>);
    vi.mocked(saveReportSuite).mockResolvedValueOnce({ suite: { id: "saved-a" }, revision: 7 });
    vi.mocked(saveReportSuite).mockRejectedValueOnce(new Error("配置已变化"));
    vi.mocked(runReportSuite).mockResolvedValueOnce({});
    await expect(enableDefaultReports(node.uuid, ["4", "6"], false)).resolves.toEqual({ saved: 1, saveError: "配置已变化", runErrors: [] });
    expect(saveReportSuite).toHaveBeenNthCalledWith(1, expect.objectContaining({ revision: 6 }));
    expect(saveReportSuite).toHaveBeenNthCalledWith(2, expect.objectContaining({ revision: 7 }));
    expect(runReportSuite).toHaveBeenCalledExactlyOnceWith("saved-a", undefined, [node.uuid]);
  });
});
