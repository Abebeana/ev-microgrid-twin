import { PlugZap } from '@/shared/icons/Icons8'
import { Button } from '@/shared/ui/button'
import { formatPercent } from '@/shared/api/contracts'
import { useTwin } from '@/shared/state/twin-context'
import { KeyNumbers } from '@/shared/components/Primitives'
import { WallboxPowerMap } from '@/features/charging/WallboxPowerMap'
import { Gauge, VizPanel } from '@/shared/charts/Visuals'
import { StatusMark } from '@/shared/components/MetricVisuals'
import { EnergyFlow } from '@/features/overview/EnergyFlowDiagram'
import { PowerFlowStudy } from './PowerFlowStudy'

export function ElectricalTopologyPage() {
  const { snapshot, selectBox, site, askAssistant } = useTwin()
  return <><KeyNumbers /><div className="viz-layout">
    <VizPanel title="Hybrid electrical one-line" eyebrow="400 V AC · sources, storage, utility, and demand" className="viz-span-8" action={<Button className="action-button" onClick={() => askAssistant('Explain the current power flow')}>Explain this one-line</Button>}><EnergyFlow /></VizPanel>
    <VizPanel title="Physical envelope" eyebrow="Configured limits" className="viz-span-4"><div className="viz-gauges"><Gauge value={snapshot.battery_soc_pct} label="SoC" displayValue={formatPercent(snapshot.battery_soc_pct)} /><div className="configured-limit"><PlugZap size={24} /><strong>{site.config.battery_max_power_kw} kW</strong><span>Inverter limit</span><StatusMark label="Configured" tone="neutral" /></div></div><div className="viz-chip-row"><span className="viz-chip good">100 kW import</span><span className="viz-chip info">50 kW export</span><span className="viz-chip info">{site.config.battery_capacity_kwh} kWh storage</span></div></VizPanel>
    <PowerFlowStudy />
    <VizPanel title="Wallbox power map" eyebrow="Measured charger power · select a wallbox to inspect" className="viz-span-12"><WallboxPowerMap boxes={snapshot.wallboxes} onSelect={selectBox} /></VizPanel>
  </div></>
}
