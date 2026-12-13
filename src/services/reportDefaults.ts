import { reportCatalog, runReportSuite, saveReportSuite, type ReportDraft, type ReportModuleConfig, type ReportTiming } from "./reportObservatory";

type Catalog = Awaited<ReturnType<typeof reportCatalog>>;
type InventoryNode = Catalog["inventory"][number];
export type NetworkFamily = "4" | "6";

const timezone = "Asia/Shanghai";
const destinations = [
  { region: "pek", city: "北京", asn: 4134, carrier: "电信" },
  { region: "sha", city: "上海", asn: 4837, carrier: "联通" },
  { region: "can", city: "广州", asn: 9808, carrier: "移动" },
];
const speedMiBPerTarget = 32;
export const defaultSpeedMiBPerFamily = destinations.length * speedMiBPerTarget;
export const weeklyRouteSpeedFeature = "weekly-route-speed";

export function defaultNetworkFamilies(node: Pick<InventoryNode, "ip" | "ipv6">): NetworkFamily[] {
  if (node.ipv6) return node.ip ? ["4", "6"] : ["6"];
  return ["4"];
}

export function buildDefaultReportDrafts(
  catalog: Pick<Catalog, "endpoints" | "features" | "modules" | "suites" | "revision">,
  node: Pick<InventoryNode, "uuid" | "name" | "group">,
  families: NetworkFamily[],
  speed: boolean,
): ReportDraft[] {
  const configured = catalog.suites
    .filter(suite => suite.clients.includes(node.uuid) || (suite.inherit && suite.groups.includes(node.group)))
    .flatMap(suite => suite.modules);
  const knownEndpoints = new Set(catalog.endpoints.map(endpoint => endpoint.id));
  const weekly = catalog.features.includes(weeklyRouteSpeedFeature);
  return [...new Set(families)].flatMap(family => {
    const ipv4 = family === "4";
    const inputs = [
      { module: "routes", preset: "china-routes", weekdays: ipv4 ? [1, 4] : [2, 5], time: "02:30",
        endpoints: destinations.map(({ region, asn }) => `route:${region}_ipv${family}_${asn}`) },
      { module: "ip-quality", preset: "ip-quality", weekdays: [ipv4 ? 3 : 6], time: "02:30" },
      { module: "media-unlock", preset: "media-unlock", weekdays: [ipv4 ? 3 : 6], time: "03:30" },
      { module: "china-speed", preset: "china-public", weekdays: [ipv4 ? 6 : 7], time: "22:00",
        endpoints: destinations.map(({ city, carrier }) => `taier:${city}:${carrier}`) },
    ] satisfies Array<{ module: ReportModuleConfig["module"]; preset: string; weekdays: number[]; time: string; endpoints?: string[] }>;
    const modules: ReportModuleConfig[] = [];
    for (const input of inputs) {
      const isSpeed = input.module === "china-speed";
      if ((isSpeed && (!speed || !weekly)) || !catalog.modules.includes(input.module)) continue;
      if (configured.some(module => module.module === input.module && [family, "auto"].includes(module.family))) continue;
      const endpoints = (input.endpoints ?? []).filter(id => knownEndpoints.has(id));
      if (input.endpoints && !endpoints.length) continue;
      const timing: ReportTiming = input.module === "routes" && !weekly
        ? { type: "daily", times: [ipv4 ? "02:30" : "05:30"], timezone }
        : { type: "rules", rules: [{ type: "weekly", weekdays: input.weekdays, time: input.time, timezone }] };
      modules.push({
        module: input.module, preset: input.preset, endpoints, family, protocols: ["tcp"], sources: [], publicSources: false,
        seconds: isSpeed ? 5 : 10, warmupSeconds: isSpeed ? 0 : 2, streams: [1],
        ...(isSpeed ? { maxTrafficMiB: speedMiBPerTarget } : {}),
        enabled: true, nextAt: 0,
        timing,
      });
    }
    return modules.length ? [{
      name: `${node.name} · 默认网络检测 IPv${family}`,
      clients: [node.uuid], groups: [], inherit: false, enabled: true, modules,
      trafficAccepted: modules.some(module => module.module === "china-speed"),
      revision: catalog.revision,
    }] : [];
  });
}

export async function enableDefaultReports(uuid: string, families: NetworkFamily[], speed: boolean) {
  const catalog = await reportCatalog();
  const node = catalog.inventory.find(item => item.uuid === uuid);
  if (!node) throw new Error("此 VPS 已不在网络观测服务的节点清单中");
  const drafts = buildDefaultReportDrafts(catalog, node, families, speed);
  let revision = catalog.revision;
  const created = [];
  let saveError = "";
  for (const draft of drafts) {
    try {
      const saved = await saveReportSuite({ ...draft, revision });
      revision = saved.revision;
      created.push(saved.suite);
    } catch (error) {
      saveError = error instanceof Error ? error.message : String(error);
      break;
    }
  }
  const runs = await Promise.allSettled(created.map(suite => runReportSuite(suite.id, undefined, [uuid])));
  return {
    saved: created.length,
    saveError,
    runErrors: runs.flatMap(result => result.status === "rejected" ? [String(result.reason?.message ?? result.reason)] : []),
  };
}
