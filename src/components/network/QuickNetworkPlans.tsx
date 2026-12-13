import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { NodeSwitcher } from "@/components/instance/NodeSwitcher";
import { nativeCatalog } from "@/services/nativeObservatory";
import { reportCatalog } from "@/services/reportObservatory";
import { buildDefaultReportDrafts, defaultNetworkFamilies, defaultSpeedMiBPerFamily, enableDefaultReports, weeklyRouteSpeedFeature, type NetworkFamily } from "@/services/reportDefaults";

type Catalog = Awaited<ReturnType<typeof reportCatalog>>;
type Points = Awaited<ReturnType<typeof nativeCatalog>>;

export function QuickNetworkPlans({ catalog, points, uuid }: { catalog: Catalog; points?: Points; uuid?: string }) {
  const [selected, setSelected] = useState<string>();
  const node = catalog.inventory.find(node => node.uuid === (uuid ?? selected ?? catalog.inventory[0]?.uuid));
  return (
    <div className="report-coverage-preview quick-network-plans">
      <strong>默认网络检测</strong>
      {!uuid && <NodeSwitcher nodes={catalog.inventory} currentUuid={node?.uuid ?? ""} onSelect={setSelected} label="应用到 VPS" />}
      {node ? <QuickNetworkPlanOptions key={node.uuid} catalog={catalog} node={node} points={points} /> : <p>等待网络观测服务同步 VPS 清单。</p>}
    </div>
  );
}

function QuickNetworkPlanOptions({ catalog, node, points }: { catalog: Catalog; node: Catalog["inventory"][number]; points?: Points }) {
  const client = useQueryClient();
  const [selection, setSelection] = useState<NetworkFamily[]>();
  const [speed, setSpeed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ message: string; error?: boolean }>();
  const families = selection ?? defaultNetworkFamilies(node);
  const worker = points?.workers["node:" + node.uuid];
  const ready = !!worker && points?.registeredNodes.includes(node.uuid);
  const hasMissingModules = buildDefaultReportDrafts(catalog, node, families, speed).length > 0;
  const weeklySpeedAvailable = catalog.features.includes(weeklyRouteSpeedFeature);
  async function enable() {
    setBusy(true);
    setResult(undefined);
    try {
      const { saved, saveError, runErrors } = await enableDefaultReports(node.uuid, families, speed);
      const message = saved ? `已启用 ${saved} 个方案。` : "所选地址族已有关联方案。";
      const errors = [
        saveError && `可重试启用。 ${saveError}`,
        runErrors.length > 0 && `首轮检测排队遇到错误，可在已保存方案中重新运行。 ${runErrors.join("。")}`,
      ].filter(Boolean);
      setResult({ message: [
        saved || !errors.length ? message : "",
        saved && !runErrors.length ? "探测器会在同步时领取首轮检测。" : "",
        ...errors,
      ].filter(Boolean).join(""), error: errors.length > 0 });
    } catch (error) {
      setResult({ message: error instanceof Error ? error.message : String(error), error: true });
    } finally {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["report-catalog"] }),
        client.invalidateQueries({ queryKey: ["report-rounds"] }),
        client.invalidateQueries({ queryKey: ["home-carrier-routes"] }),
        client.invalidateQueries({ queryKey: ["home-carrier-speeds"] }),
      ]);
      setBusy(false);
    }
  }
  return (
    <>
      <p>定期测量三网回程、IP 质量和流媒体及 AI 解锁。启用后安排首轮检测。</p>
      <div className="network-actions" role="group" aria-label="默认检测地址族">
        {(["4", "6"] as const).map(family => <label className="network-check" key={family}>
          <input type="checkbox" checked={families.includes(family)} disabled={busy}
            onChange={e => setSelection(e.target.checked ? [...families, family] : families.filter(item => item !== family))} />
          IPv{family}
        </label>)}
      </div>
      <label className="network-check">
        <input type="checkbox" checked={speed && weeklySpeedAvailable} disabled={busy || !weeklySpeedAvailable} onChange={e => setSpeed(e.target.checked)} />
        每周三网测速
      </label>
      <small>{weeklySpeedAvailable
        ? `每个地址族每轮最多 ${defaultSpeedMiBPerFamily} MiB 应用载荷，协议开销另计。测速点可用性以运行结果为准。`
        : "升级网络观测服务即可启用每周测速。"}</small>
      <div className="network-actions">
        <button type="button" disabled={busy || !ready || !hasMissingModules} onClick={() => void enable()}>
          {busy ? "正在启用…" : "启用默认检测"}
        </button>
        {points && !ready && <a href={`#/?view=theme-manage&section=network&panel=agents&nodes=${encodeURIComponent(node.uuid)}`}>先接入 VPS 探测器</a>}
        {!points && <small>等待探测器状态。</small>}
        {ready && families.length > 0 && !hasMissingModules && <small>所选检测已有方案配置。</small>}
      </div>
      {result && <p role={result.error ? "alert" : "status"}>{result.message}</p>}
    </>
  );
}
