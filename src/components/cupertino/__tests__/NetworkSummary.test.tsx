import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { useHomeRoutes, useHomeSpeeds } from "@/hooks/useHomeRoutes";
import { useThemeSettings } from "@/hooks/useThemeSettings";
import { homeRoutesSchema, type HomeRoutes } from "@/services/homeRoutes";
import { homeSpeedsSchema, type HomeSpeeds } from "@/services/homeSpeeds";
import type { PingOverviewItem } from "@/types/komari";
import { DEFAULT_THEME_SETTINGS } from "@/utils/themeSettings";
import { NetworkSummary } from "../NetworkSummary";

vi.mock("@/hooks/useHomeRoutes", () => ({
  useHomeRoutes: vi.fn(),
  useHomeSpeeds: vi.fn(),
}));
vi.mock("@/hooks/useThemeSettings", () => ({ useThemeSettings: vi.fn() }));

const uuid = "node";
const at = "2026-11-26T00:00:00Z";
const ping: PingOverviewItem = {
  client: uuid, isAssigned: true, lastValue: 170, values: [], samples: [], max: 170, loss: 1.6,
  taskSummaries: [
    { taskId: 1, name: "电信", target: "192.0.2.1", lastValue: 170, loss: 1.6, sampleCount: 1, hasSamples: true },
    { taskId: 2, name: "联通 IPv6", target: "2001:db8::1", lastValue: 210, loss: 0, sampleCount: 1, hasSamples: true },
  ],
};
const retainedRoutes = homeRoutesSchema.parse({
  available: true,
  nodes: { [uuid]: { "4": [{ carrier: "电信", forward: { label: "电信骨干", asns: [], at, samples: 1, state: "ok" }, return: null }], "6": [] } },
});
const retainedSpeeds = homeSpeedsSchema.parse({
  available: true, access: "public", published: [uuid], display: true,
  nodes: { [uuid]: { "4": { reportId: "report", plannedAt: at, at, family: "4", state: "ok", cities: [] }, "6": null } },
});

function renderSummary(routes?: HomeRoutes, speeds?: HomeSpeeds) {
  vi.mocked(useHomeRoutes).mockReturnValue({ data: routes, isPending: false, isError: false, displayTimeZone: "UTC" });
  vi.mocked(useHomeSpeeds).mockReturnValue({ data: speeds, displayTimeZone: "UTC" });
  vi.mocked(useThemeSettings).mockReturnValue({
    ...DEFAULT_THEME_SETTINGS,
    homepagePingBindings: { 1: [uuid], 2: [uuid] },
    showPingChart: true,
    isReady: true, isLoading: false, isError: false,
  });
  return renderToStaticMarkup(<MemoryRouter><NetworkSummary uuid={uuid} ping={ping} denseView="compact" /></MemoryRouter>);
}

describe("Crystal card observation columns", () => {
  it("keeps the empty notice and Ping cells when the service is unavailable", () => {
    const html = renderSummary();
    expect(html).toContain("暂无线路观测；可在工作室配置网络观测。");
    expect(html.match(/class="crystal-quality"/g)).toHaveLength(2);
    expect(html).not.toMatch(/class="crystal-(route|speed)-pair"/);
    expect(html).toContain('style="grid-template-columns:minmax(0, 20%) minmax(0, 38fr)"');
  });

  it("ignores stale results when the current configuration removes the node", () => {
    const html = renderSummary({ ...retainedRoutes, configuredFamilies: {} }, { ...retainedSpeeds, configuredFamilies: {} });
    expect(html).not.toMatch(/class="crystal-(route|speed)-pair"/);
    expect(html).not.toContain("电信骨干");
    expect(html.match(/class="crystal-network-row"/g)).toHaveLength(2);
  });

  it("shows route and speed cells only for the configured address family, even before results exist", () => {
    const html = renderSummary({ ...retainedRoutes, nodes: {}, configuredFamilies: { [uuid]: ["4"] } },
      { ...retainedSpeeds, nodes: {}, configuredFamilies: { [uuid]: ["6"] } });
    expect(html.match(/class="crystal-route-pair"/g)).toHaveLength(1);
    expect(html.match(/class="crystal-speed-pair"/g)).toHaveLength(1);
    expect(html).toContain('data-family="4" data-carrier="电信" style="grid-template-columns:minmax(0, 20%) minmax(0, 21fr) minmax(0, 38fr)"');
    expect(html).toContain('data-family="6" data-carrier="联通" style="grid-template-columns:minmax(0, 20%) minmax(0, 38fr) minmax(0, 19fr)"');
  });

  it("accepts observed data from older services that omit the configuration map", () => {
    const html = renderSummary(retainedRoutes, retainedSpeeds);
    expect(html).toContain("电信骨干");
    expect(html.match(/class="crystal-route-pair"/g)).toHaveLength(1);
    expect(html.match(/class="crystal-speed-pair"/g)).toHaveLength(1);
  });
});
