import type { DemoStreamStatus, Graph, Site, Snapshot, Trend } from '@/shared/api/contracts'

export function trendWindow(status: DemoStreamStatus, hours: number): Trend {
  if (!status.latest) return { hours, bin_minutes: hours === 6 ? 5 : hours === 24 ? 15 : 30, points: [], times: [] }
  const count = Math.ceil(hours * 4)
  const points = status.history.slice(-count)
  const firstSequence = Math.max(0, status.accepted - points.length)
  return {
    hours,
    bin_minutes: hours === 6 ? 5 : hours === 24 ? 15 : 30,
    points,
    times: points.map((_, index) => firstSequence + index),
  }
}

export function liveGraph(site: Site, snapshot: Snapshot): Graph {
  const assets = site.config.assets
  const counts = Object.fromEntries(['solar', 'wind', 'battery', 'grid'].map(kind => [kind, assets.filter(asset => asset.kind === kind).length]))
  const bus = assets.find(asset => asset.kind === 'bus')!
  const nodes: Graph['nodes'] = assets.map(asset => ({
    id: `asset:${asset.id}`,
    kind: asset.kind,
    name: asset.name,
    value: asset.kind === 'solar' && counts.solar === 1 ? snapshot.solar_kw
      : asset.kind === 'wind' && counts.wind === 1 ? snapshot.wind_kw
        : asset.kind === 'battery' && counts.battery === 1 ? snapshot.battery_soc_pct
          : asset.kind === 'grid' && counts.grid === 1 ? snapshot.grid_net_kw : null,
    wallbox_id: null,
  }))
  nodes.push(...snapshot.wallboxes.map(box => ({ id: `wallbox:${box.id}`, kind: 'charger' as const, name: box.id, value: box.power_kw, wallbox_id: box.id })))
  const edges = assets.filter(asset => asset.connected_to).map(asset => ({ source: `asset:${asset.id}`, target: `asset:${asset.connected_to}` }))
  edges.push(...snapshot.wallboxes.map(box => ({ source: `asset:${bus.id}`, target: `wallbox:${box.id}` })))
  return {
    nodes,
    edges,
    note: 'Latest validated MQTT frame; measured PV, battery SoC and EV stay separate from modeled wind and utility exchange',
  }
}
