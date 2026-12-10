import { Button } from '@/shared/ui/button'
import { Background, Controls, Position, ReactFlow, type Edge, type Node } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { type Graph, formatPercent, formatPower } from '@/shared/api/contracts'
import { useTwin } from '@/shared/state/twin-context'
import { chartColors } from '@/shared/theme/palette'
import { DetailRows } from '@/shared/components/Primitives'
import { Donut, VisualDetails, VizPanel } from '@/shared/charts/Visuals'
import { visualColors } from '@/shared/theme/palette'
import { DistributionBar, StatusMark } from '@/shared/components/MetricVisuals'

function nodeValue(node: Graph['nodes'][number]): string {
  if (node.kind === 'solar' || node.kind === 'wind' || node.kind === 'charger') return formatPower(node.value)
  if (node.kind === 'grid') return `${node.value == null ? 'Unavailable' : `${node.value >= 0 ? '+' : ''}${node.value.toFixed(2)} kW net`}`
  if (node.kind === 'battery') return formatPercent(node.value)
  if (node.kind === 'bus') return '400 V hybrid AC bus'
  return 'Configured asset'
}

export function AssetGraphPage() {
  const { graph, selectBox, site, navigate, askAssistant } = useTwin()
  const styles = getComputedStyle(document.documentElement)
  const upstream = graph.nodes.filter(node => node.kind !== 'charger' && node.kind !== 'bus')
  const boxes = graph.nodes.filter(node => node.kind === 'charger')
  const bus = graph.nodes.find(node => node.kind === 'bus')
  const openNode = (node: Graph['nodes'][number]) => {
    if (node.wallbox_id) selectBox(node.wallbox_id)
    else if (node.kind === 'solar') navigate('/solar')
    else if (node.kind === 'wind') navigate('/wind')
    else if (node.kind === 'grid') navigate('/grid')
    else if (node.kind === 'battery') navigate('/battery')
    else if (node.kind === 'bus') navigate('/electrical')
  }
  const nodes: Node[] = graph.nodes.map(node => {
    const upstreamIndex = upstream.findIndex(asset => asset.id === node.id)
    const boxIndex = boxes.findIndex(box => box.id === node.id)
    const position = upstreamIndex >= 0 ? { x: 20, y: upstreamIndex * 110 }
      : node.id === bus?.id ? { x: 320, y: Math.max(80, (Math.max(upstream.length, boxes.length) - 1) * 38) }
      : { x: 640, y: boxIndex * 78 }
    const accent = node.kind === 'solar' ? chartColors.solar : node.kind === 'wind' ? chartColors.wind : node.kind === 'grid' ? chartColors.gridImport : node.kind === 'battery' ? chartColors.battery : node.kind === 'bus' ? chartColors.accent : chartColors.ev
    return { id: node.id, position, sourcePosition: Position.Right, targetPosition: Position.Left, data: { label: <div className="graph-node"><strong>{node.name}</strong><span>{nodeValue(node)}</span></div> }, style: { background: 'var(--panel-2)', color: 'var(--text)', border: `1px solid ${accent}`, borderRadius: 4, minWidth: 155, boxShadow: 'none' } }
  })
  const edges: Edge[] = graph.edges.map(edge => ({ id: `${edge.source}-${edge.target}`, source: edge.source, target: edge.target, animated: true, style: { stroke: styles.getPropertyValue('--accent').trim(), strokeWidth: 1.4 } }))
  const kinds = Array.from(new Set(graph.nodes.map(node => node.kind)))
  return <>
    <section className="graph-overview" aria-label="Topology summary"><DistributionBar label="Entity types" items={kinds.map((kind, index) => ({ name: kind, value: graph.nodes.filter(node => node.kind === kind).length, color: visualColors[index % visualColors.length] }))} /><div className="graph-overview-links"><strong>{graph.edges.length}</strong><span>connections</span></div><StatusMark label={`${site.wallboxes.length} wallboxes · live topology`} tone="good" /></section>
    <div className="viz-layout">
      <VizPanel title="Live asset ontology" eyebrow="Select a node to drill into the twin" className="viz-span-9" action={<Button className="action-button" onClick={() => askAssistant('Explain this graph')}>Explain this graph</Button>}>
        <div className="graph-canvas"><ReactFlow nodes={nodes} edges={edges} fitView minZoom={0.35} onNodeClick={(_, item) => { const selected = graph.nodes.find(node => node.id === item.id); if (selected) openNode(selected) }}><Background gap={24} color={styles.getPropertyValue('--border').trim()} /><Controls /></ReactFlow></div>
        <VisualDetails label="Browse graph assets as a list"><div className="graph-asset-list">{graph.nodes.map(node => node.kind === 'other' ? <div key={node.id}>{node.name}<span>{nodeValue(node)}</span></div> : <Button key={node.id} onClick={() => openNode(node)}>{node.name}<span>{nodeValue(node)}</span></Button>)}</div></VisualDetails>
      </VizPanel>
      <div className="viz-span-3 viz-side-stack">
        <VizPanel title="Entity mix" eyebrow="Node types"><Donut data={kinds.map((kind, index) => ({ name: kind, value: graph.nodes.filter(node => node.kind === kind).length, color: visualColors[index % visualColors.length] }))} centerValue={String(graph.nodes.length)} centerLabel="entities" height={230} /></VizPanel>
        <VizPanel title="Topology contract" eyebrow="Twin configuration"><DetailRows rows={[{ label: 'Configured assets', value: site.config.assets.length }, { label: 'Solar assets', value: site.config.assets.filter(asset => asset.kind === 'solar').length }, { label: 'Battery assets', value: site.config.assets.filter(asset => asset.kind === 'battery').length }, { label: 'Connected wallboxes', value: site.wallboxes.length }, { label: 'Grid node', value: 'Modeled PCC' }, { label: 'Wind node', value: 'Modeled turbine' }]} /><Button className="action-button" onClick={() => navigate('/stream')}>Inspect current stream graph</Button></VizPanel>
      </div>
    </div>
  </>
}
