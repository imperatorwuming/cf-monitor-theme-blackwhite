import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { observatoryFetch } from "@/services/cfTransport";
import { diagnosticNodesSchema, ipLocationType } from "@/services/homeDiagnostics";
import { getReportRound } from "@/services/reportObservatory";
import { DiagnosticRoundReport } from "../DiagnosticRoundReport";

vi.mock("@/services/cfTransport", () => ({ observatoryFetch: vi.fn() }));

const at = "2026-12-01T00:00:00Z";
async function renderRound(module: string, fields: Record<string, unknown>, archived = false) {
  const data = { kind: module, state: "partial", ...fields };
  const common = { target: "", direction: "", options: { family: "6" }, source: {}, completedAt: at };
  vi.mocked(observatoryFetch).mockResolvedValueOnce(Response.json({
    id: "round", nodeUuid: "node", suiteId: "suite", schema: 3, module, state: "partial", catalogVersion: "1",
    plannedAt: at, startedAt: at, completedAt: at, detailAvailable: !archived,
    counts: { expected: 1, completed: 1, ok: 0, partial: 1, failed: 0, missing: 0, cancelled: 0 },
    parameters: { module, family: "6", endpoints: [], protocols: [], sources: [], publicSources: false,
      seconds: 0, warmupSeconds: 0, streams: [], enabled: true, timing: { type: "interval", minutes: 60 }, nextAt: 0 },
    slots: [{ ...common, id: "slot", jobId: "job", state: data.state, missingReason: "", endpoint: null,
      metrics: archived ? data : undefined }],
    measurements: archived ? [] : [{ ...common, id: "job", roundId: "round", slotId: "slot", nodeUuid: "node",
      operation: module, pairId: "", executor: "node", startedAt: at, data }],
  }));
  return renderToStaticMarkup(<DiagnosticRoundReport round={await getReportRound("node", "round")} />);
}

it("compares registration and use only when both countries were observed", async () => {
  expect(ipLocationType({ registered: "US", used: "US" })).toBe("原生IP");
  expect(ipLocationType({ registered: "US" })).toBe("未知");
  expect(ipLocationType()).toBe("未知");
  const html = await renderRound("ip-quality", { ipLocation: { registered: "GB", used: "US" }, providers: {} });
  expect(html).toContain("MaxMind · 广播IP · 注册地 GB · 使用地 US");
  const lite = await renderRound("ip-quality", { ipMode: "lite", ipLocation: { used: "JP" } }, true);
  expect(lite).toContain("IPinfo Lite · 未知 · 注册地 — · 使用地 JP");
});

it("shows the twelve services, distinguishes reachability from region hints and retains evidence", async () => {
  const services = { Claude: { status: "reachable" }, Gemini: { status: "region", region: "JP" },
    MetaAI: { status: "blocked" }, Spotify: { status: "unlocked", mode: "dns" }, InstagramAudio: { status: "blocked" } };
  const mediaEvidence = { Gemini: { service: { status: "failed" }, regionRestriction: services.Gemini } };
  const node = diagnosticNodesSchema.parse({ node: { "media-unlock": { "6": { at, state: "partial", services } } } });
  expect(node.node["media-unlock"]?.["6"]?.services).toEqual(services);
  for (const archived of [false, true]) {
    const html = await renderRound("media-unlock", { services, mediaEvidence }, archived);
    expect(html.split("<details>")[0].match(/scope="row"/g)).toHaveLength(12);
    for (const value of ["IPv6", "Claude", "可访问", "Gemini", "仅地区", "Meta AI", "Spotify", "IGAudio",
      "服务直接检测", "检测失败", "RegionRestrictionCheck", "查看各来源的判定依据"]) expect(html).toContain(value);
  }
});

it("renders older results and inconclusive checks without assuming access", async () => {
  const legacy = await renderRound("media-unlock", { services: { Netflix: { status: "partial" }, Youtube: { status: "blocked" } },
    mediaEvidence: { Youtube: { regionRestriction: { status: "blocked", region: "CN" } } } }, true);
  expect(legacy).toContain("部分解锁");
  expect(legacy).toContain("中国");
  expect(legacy).toContain("Claude</th><td>暂无结果");
  const failed = await renderRound("media-unlock", { state: "failed", mediaEvidence: { Claude: { service: { status: "unknown" } } } });
  expect(failed).toContain("Claude</th><td>未能确认");
  expect(failed).not.toContain("<td>解锁</td>");
});
