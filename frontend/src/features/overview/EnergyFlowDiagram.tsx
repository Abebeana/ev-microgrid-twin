import { Button } from '@/shared/ui/button'
import { ArrowUpRight, BatteryCharging, PlugZap, Sun, Wind, Zap } from '@/shared/icons/Icons8'
import { formatPercent, formatPower } from '@/shared/api/contracts'
import { useTwin } from '@/shared/state/twin-context'

export function EnergyFlow() {
  const { snapshot, site, navigate } = useTwin()
  const balance = snapshot.observed_charging_kw == null ? null : snapshot.renewable_supply_kw - snapshot.observed_charging_kw
  return <div className="flow-viz" aria-label="Hybrid microgrid: measured solar and EV demand, modeled wind and grid exchange">
    <svg className="flow-viz-links" viewBox="0 0 800 300" preserveAspectRatio="none" aria-hidden="true">
      <path d="M220 48 C310 48 300 118 365 135" />
      <path d="M220 126 C300 126 310 135 365 140" />
      <path d="M220 222 C310 222 300 158 365 145" />
      <path d="M435 140 C510 140 510 62 585 62" />
      <path d="M435 140 L585 200" />
      <circle cx="290" cy="99" r="4" /><circle cx="527" cy="140" r="4" />
    </svg>
    <Button onClick={() => navigate('/solar')} className="flow-viz-node solar"><span className="flow-viz-icon"><Sun size={20} /></span><span>SOLAR · MEASURED<strong>{formatPower(snapshot.solar_kw)}</strong><small>{snapshot.solar_samples} source samples</small></span><ArrowUpRight size={14} /></Button>
    <Button onClick={() => navigate('/wind')} className="flow-viz-node wind"><span className="flow-viz-icon"><Wind size={20} /></span><span>WIND · MODELED<strong>{formatPower(snapshot.wind_kw)}</strong><small>{snapshot.wind_speed_mps.toFixed(1)} m/s · {snapshot.wind_capacity_factor_pct.toFixed(0)}% capacity</small></span><ArrowUpRight size={14} /></Button>
    <Button onClick={() => navigate('/battery')} className="flow-viz-node storage"><span className="flow-viz-icon"><BatteryCharging size={20} /></span><span>BATTERY · MEASURED SOC<strong>{formatPercent(snapshot.battery_soc_pct)}</strong><small>{site.config.battery_capacity_kwh} kWh · {site.config.battery_max_power_kw} kW envelope</small></span><ArrowUpRight size={14} /></Button>
    <div className="flow-viz-bus"><div><Zap size={26} /></div><strong>400 V AC BUS</strong><span>GRID CONNECTED</span></div>
    <Button onClick={() => navigate('/grid')} className="flow-viz-node utility"><span className="flow-viz-icon"><PlugZap size={20} /></span><span>UTILITY · MODELED<strong>{snapshot.grid_status === 'exporting' ? '−' : ''}{formatPower(Math.abs(snapshot.grid_net_kw))}</strong><small>{snapshot.grid_status} · {snapshot.grid_frequency_hz.toFixed(1)} Hz</small></span><ArrowUpRight size={14} /></Button>
    <Button onClick={() => navigate('/chargers')} className="flow-viz-node demand"><span className="flow-viz-icon"><Zap size={20} /></span><span>EV DEMAND · MEASURED<strong>{formatPower(snapshot.observed_charging_kw)}</strong><small>{snapshot.observed_wallboxes}/{snapshot.total_wallboxes} wallboxes reporting</small></span><ArrowUpRight size={14} /></Button>
    <div className="flow-viz-balance"><span>RENEWABLE COVERAGE</span><strong className={balance != null && balance >= 0 ? 'positive' : ''}>{snapshot.observed_charging_kw == null ? 'No data' : `${snapshot.renewable_self_sufficiency_pct.toFixed(1)}%`}</strong><span>{balance == null ? 'EV demand unavailable' : `${balance >= 0 ? '+' : ''}${balance.toFixed(2)} kW renewable balance`}</span></div>
  </div>
}
