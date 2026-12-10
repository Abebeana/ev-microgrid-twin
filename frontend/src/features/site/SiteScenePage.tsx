import { Button } from '@/shared/ui/button'
import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { DoubleSide, type Group, type Mesh, type MeshStandardMaterial, type PerspectiveCamera } from 'three'
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { Html, OrbitControls, RoundedBox, useGLTF } from '@react-three/drei'
import { useIsFetching } from '@tanstack/react-query'
import { BatteryCharging, Focus, Maximize2, Minimize2, PlugZap, Sun, Wind } from '@/shared/icons/Icons8'
import { formatPercent, formatPower, formatSiteTime, type Wallbox } from '@/shared/api/contracts'
import { useTwin } from '@/shared/state/twin-context'
import { TimeSeries } from '@/shared/charts/Visuals'
import { WallboxPowerMap } from '@/features/charging/WallboxPowerMap'
import { chartColors } from '@/shared/theme/palette'
import './Site.css'

type View = 'overview' | 'solar' | 'battery' | string
const xs = [-12, -4, 4, 12]
const mint = '#73bf69'

function stateOf(box: Wallbox) {
  if (box.error_code && box.error_code !== 'NoError') return 'fault'
  if (box.power_kw == null) return 'unavailable'
  return box.power_kw > 0.25 ? 'charging' : 'idle'
}
function stateText(box: Wallbox) {
  return { fault: 'Fault', unavailable: 'No data', charging: 'Charging', idle: 'Idle' }[stateOf(box)]
}
function positionFor(view: View, boxes: Wallbox[]): [number, number, number] {
  const i = boxes.findIndex(box => box.id === view)
  if (i >= 0) return [xs[i % 4], 1.3, i < 4 ? -3 : 3]
  if (view === 'battery') return [19, 1.5, 0]
  if (view === 'solar') return [0, 5, -7]
  if (view === 'wind') return [-19, 7, -10]
  if (view === 'grid') return [-19.7, 1.5, 0]
  return [2, 1.2, 0]
}
function pointCamera(camera: PerspectiveCamera, position: [number, number, number], target: [number, number, number], width: number) {
  camera.position.set(...position)
  camera.lookAt(...target)
  camera.fov = width < 600 ? 58 : 42
  camera.updateProjectionMatrix()
}
function CameraRig({ view, boxes }: { view: View; boxes: Wallbox[] }) {
  const { camera, size } = useThree()
  const [targetX, targetY, targetZ] = positionFor(view, boxes)
  const selectedIndex = boxes.findIndex(box => box.id === view)
  useEffect(() => {
    const pos: [number, number, number] = selectedIndex >= 0 ? [targetX + 6, 7, targetZ + (selectedIndex < 4 ? -13 : 13)] : view === 'solar' ? [15, 17, 10] : view === 'battery' ? [28, 10, 15] : view === 'wind' ? [-29, 13, -2] : view === 'grid' ? [-30, 8, 9] : [30, 27, 33]
    pointCamera(camera as PerspectiveCamera, pos, [targetX, targetY, targetZ], size.width)
  }, [camera, view, selectedIndex, size.width, targetX, targetY, targetZ])
  return <OrbitControls key={view} target={[targetX, targetY, targetZ]} enableDamping minDistance={7} maxDistance={82} maxPolarAngle={Math.PI * 0.48} />
}
function Canopy({ z, solar, ghost }: { z: number; solar: number | null; ghost: boolean }) {
  return <group position={[0, 0, z]}>
    {[-15.7, -5.2, 5.2, 15.7].map(x => <group key={x}>
      <mesh position={[x, 2.5, z < 0 ? 3.5 : -3.5]} castShadow><boxGeometry args={[0.22, 5, 0.22]} /><meshStandardMaterial color="#91a9ae" metalness={0.8} roughness={0.3} /></mesh>
      <mesh position={[x, 0.09, z < 0 ? 3.5 : -3.5]}><boxGeometry args={[0.65, 0.18, 0.65]} /><meshStandardMaterial color="#62747a" /></mesh>
    </group>)}
    {!ghost && <mesh position={[0, 5.05, 0]} castShadow><boxGeometry args={[34.7, 0.17, 8.1]} /><meshStandardMaterial color="#3b5663" metalness={0.72} roughness={0.28} /></mesh>}
    {!ghost && [-3.8, 0, 3.8].map(beam => <mesh key={beam} position={[0, 4.81, beam]} castShadow><boxGeometry args={[34.5, 0.18, 0.12]} /><meshStandardMaterial color="#84979b" metalness={0.68} roughness={0.42} /></mesh>)}
    {!ghost && Array.from({ length: 12 }, (_, i) => Array.from({ length: 3 }, (_, j) => <group key={i + '-' + j} position={[-15.55 + i * 2.83, 5.17, -2.55 + j * 2.55]}>
      <mesh><boxGeometry args={[2.67, 0.07, 2.35]} /><meshStandardMaterial color="#0b2332" metalness={0.54} roughness={0.23} emissive={solar != null && solar > 0.1 ? '#0a2d39' : '#000000'} emissiveIntensity={0.6} /></mesh>
      <mesh position={[0, 0.039, 0]}><boxGeometry args={[2.57, 0.006, 2.25]} /><meshStandardMaterial color="#16405a" metalness={0.7} roughness={0.2} /></mesh>
      {[-0.6, 0, 0.6].map(dx => <mesh key={dx} position={[dx, 0.045, 0]}><boxGeometry args={[0.012, 0.008, 2.17]} /><meshBasicMaterial color="#6aa3ae" transparent opacity={0.55} /></mesh>)}
    </group>))}
    {!ghost && <mesh position={[0, 4.98, z < 0 ? 4.02 : -4.02]}><boxGeometry args={[34.4, 0.12, 0.14]} /><meshStandardMaterial color="#8d9fa3" metalness={0.65} roughness={0.4} /></mesh>}
  </group>
}
function Model({ url, tint, materialName }: { url: string; tint?: string; materialName?: string }) {
  const { scene } = useGLTF(url, '/draco/')
  const model = useMemo(() => {
    const copy = scene.clone(true)
    copy.traverse(node => {
      const mesh = node as Mesh
      if (!mesh.isMesh) return
      mesh.castShadow = true
      mesh.receiveShadow = true
      if (tint && !Array.isArray(mesh.material) && mesh.material.name === materialName) {
        const material = mesh.material.clone() as MeshStandardMaterial
        material.color.set(tint)
        material.metalness = materialName === 'WHITE' ? 0.08 : 0.25
        material.roughness = materialName === 'WHITE' ? 0.62 : 0.42
        if (materialName === 'WHITE') material.side = DoubleSide
        mesh.material = material
      }
    })
    return copy
  }, [scene, tint, materialName])
  return <primitive object={model} />
}
function Car({ x, z, index }: { x: number; z: number; index: number }) {
  const paint = ['#b9c2c1', '#647781', '#d2d6d1', '#3f535e'][index % 4]
  return <group position={[x, 0.05, z]} rotation={[0, z > 0 ? Math.PI : 0, 0]}>
    <Suspense fallback={null}><Model url="/models/cybertruck.glb" tint={paint} materialName="Body" /></Suspense>
  </group>
}
function Charger({ box, index, chosen, choose }: { box: Wallbox; index: number; chosen: boolean; choose: (id: string) => void }) {
  const x = xs[index % 4], z = index < 4 ? -3 : 3
  const state = stateOf(box)
  const color = state === 'fault' ? chartColors.error : state === 'charging' ? mint : state === 'idle' ? chartColors.accent : '#7d818c'
  const click = (event: ThreeEvent<MouseEvent>) => { event.stopPropagation(); choose(box.id) }
  return <group position={[x, 0, z]} onClick={click} onPointerOver={() => { document.body.style.cursor = 'pointer' }} onPointerOut={() => { document.body.style.cursor = '' }}>
    <mesh position={[0, 0.025, 0]} rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[0.7, chosen ? 0.84 : 0.77, 48]} /><meshBasicMaterial color={color} transparent opacity={chosen ? 1 : 0.72} /></mesh>
    {chosen && <mesh position={[0, 0.022, 0]} rotation={[-Math.PI / 2, 0, 0]}><circleGeometry args={[0.7, 48]} /><meshBasicMaterial color={color} transparent opacity={0.15} depthWrite={false} /></mesh>}
    <RoundedBox args={[0.77, 2.15, 0.6]} radius={0.12} smoothness={3} position={[0, 1.16, 0]} castShadow><meshPhysicalMaterial color="#d6e5e2" metalness={0.35} roughness={0.27} clearcoat={0.8} /></RoundedBox>
    <mesh position={[0, 1.58, index < 4 ? 0.311 : -0.311]}><boxGeometry args={[0.44, 0.55, 0.024]} /><meshStandardMaterial color="#0b2531" emissive="#0b3440" emissiveIntensity={0.5} /></mesh>
    <mesh position={[0, 2.31, 0]}><boxGeometry args={[0.56, 0.055, 0.47]} /><meshStandardMaterial color={color} emissive={color} emissiveIntensity={chosen ? 0.8 : 0.35} /></mesh>
    <mesh position={[0.55, 0.6, 0]}><torusGeometry args={[0.35, 0.03, 8, 24, Math.PI * 1.5]} /><meshStandardMaterial color="#172027" roughness={0.9} /></mesh>
    {[-0.68, 0.68].map(dx => <group key={dx} position={[dx, 0.47, index < 4 ? 0.5 : -0.5]}>
      <mesh castShadow><cylinderGeometry args={[0.1, 0.1, 0.94, 12]} /><meshStandardMaterial color="#e2b65c" roughness={0.66} /></mesh>
      <mesh position={[0, 0.24, 0]}><cylinderGeometry args={[0.105, 0.105, 0.13, 12]} /><meshStandardMaterial color="#273237" roughness={0.7} /></mesh>
    </group>)}
    <mesh position={[0, 1.1, 0]}><boxGeometry args={[1.7, 2.3, 1.7]} /><meshBasicMaterial visible={false} /></mesh>
    <Html position={[0, 2.86, 0]} center distanceFactor={17} style={{ pointerEvents: 'none' }}><div className={'site-3d-label ' + (chosen ? 'selected ' : '') + state}><i />{box.id}{chosen && <b>{box.power_kw == null ? '—' : box.power_kw.toFixed(2) + ' kW'}</b>}</div></Html>
  </group>
}
function BatteryUnit({ soc, chosen, choose }: { soc: number | null; chosen: boolean; choose: () => void }) {
  const fill = Math.max(0, Math.min(100, soc ?? 0)) / 100
  return <group position={[19.5, 0, 0]} onClick={event => { event.stopPropagation(); choose() }} onPointerOver={() => { document.body.style.cursor = 'pointer' }} onPointerOut={() => { document.body.style.cursor = '' }}>
    <mesh position={[0, 0.14, 0]}><boxGeometry args={[4.3, 0.28, 4.8]} /><meshStandardMaterial color="#60747b" /></mesh>
    <RoundedBox args={[3.7, 3.5, 3.9]} radius={0.14} smoothness={3} position={[0, 2.04, 0]} castShadow><meshPhysicalMaterial color="#cbdad8" metalness={0.45} roughness={0.32} /></RoundedBox>
    {[-0.86, 0.86].map(x => <mesh key={x} position={[x, 2, 1.985]}><boxGeometry args={[1.55, 3.06, 0.035]} /><meshStandardMaterial color="#8fa8ad" metalness={0.6} roughness={0.34} /></mesh>)}
    <mesh position={[0, 3.56, 2.01]}><boxGeometry args={[2.7, 0.13, 0.04]} /><meshBasicMaterial color="#1b343d" /></mesh>
    <mesh position={[-1.35 + 1.35 * fill, 3.56, 2.04]}><boxGeometry args={[Math.max(0.01, 2.7 * fill), 0.13, 0.04]} /><meshBasicMaterial color={mint} /></mesh>
    <mesh position={[0, 2, 0]}><boxGeometry args={[4.3, 4, 4.5]} /><meshBasicMaterial visible={false} /></mesh>
    <Html position={[0, 4.52, 0]} center distanceFactor={18} style={{ pointerEvents: 'none' }}><div className={'site-3d-label ' + (chosen ? 'selected' : '')}>BESS <b>{soc == null ? '—' : soc.toFixed(1) + '%'}</b></div></Html>
  </group>
}
function WindTurbine({ power, speed, chosen, choose }: { power: number; speed: number; chosen: boolean; choose: () => void }) {
  const rotor = useRef<Group>(null)
  useFrame((_, delta) => { if (rotor.current && speed > 1) rotor.current.rotation.z -= delta * Math.min(1.7, speed * 0.12) })
  return <group position={[-19, 0, -10]} onClick={event => { event.stopPropagation(); choose() }} onPointerOver={() => { document.body.style.cursor = 'pointer' }} onPointerOut={() => { document.body.style.cursor = '' }}>
    <mesh position={[0, 0.15, 0]} castShadow><cylinderGeometry args={[1.1, 1.25, 0.3, 24]} /><meshStandardMaterial color="#afb6b0" roughness={0.86} /></mesh>
    <Suspense fallback={null}><Model url="/models/wind-tower.glb" tint="#d7ddd9" materialName="WHITE" /></Suspense>
    <group ref={rotor} position={[0, 10.79, 0]}><Suspense fallback={null}><Model url="/models/wind-rotor.glb" tint="#d7ddd9" materialName="WHITE" /></Suspense></group>
    <Html position={[0, 15.2, 0]} center distanceFactor={20} style={{ pointerEvents: 'none' }}><div className={'site-3d-label ' + (chosen ? 'selected' : '')}>WT1 · MODELED <b>{power.toFixed(1)} kW · {speed.toFixed(1)} m/s</b></div></Html>
  </group>
}
function GridEquipment({ grid, chosen, choose }: { grid: number; chosen: boolean; choose: () => void }) {
  return <group position={[-19.7, 0, 0]} onClick={event => { event.stopPropagation(); choose() }} onPointerOver={() => { document.body.style.cursor = 'pointer' }} onPointerOut={() => { document.body.style.cursor = '' }}>
    <mesh position={[0, 0.12, 0]} receiveShadow><boxGeometry args={[4.2, 0.24, 3.6]} /><meshStandardMaterial color="#b7b8b0" roughness={0.9} /></mesh>
    <Suspense fallback={null}><Model url="/models/transformer.glb" tint="#87918f" materialName="body" /></Suspense>
    <Html position={[0, 3.5, 0]} center distanceFactor={18} style={{ pointerEvents: 'none' }}><div className={'site-3d-label ' + (chosen ? 'selected' : '')}>TX · PCC MODELED <b>{grid >= 0 ? '+' : ''}{grid.toFixed(1)} kW</b></div></Html>
  </group>
}
function Scene({ boxes, solar, soc, wind, windSpeed, grid, view, choose, xray }: { boxes: Wallbox[]; solar: number | null; soc: number | null; wind: number; windSpeed: number; grid: number; view: View; choose: (view: View) => void; xray: boolean }) {
  return <Canvas shadows dpr={[1, 1.6]} camera={{ position: [30, 27, 33], fov: 42, near: 0.1, far: 180 }} gl={{ antialias: true, alpha: true }}>
    <color attach="background" args={['#a7b8bf']} /><fog attach="fog" args={['#a7b8bf', 78, 155]} />
    <ambientLight intensity={0.55} color="#dce8ec" /><hemisphereLight intensity={1.3} color="#f4f5ed" groundColor="#6b7770" />
    <directionalLight position={[-22, 34, 22]} intensity={2.75} color="#fff5df" castShadow shadow-mapSize={[2048, 2048]} shadow-camera-left={-42} shadow-camera-right={42} shadow-camera-top={38} shadow-camera-bottom={-38} shadow-normalBias={0.035} />
    <mesh position={[0, -0.68, 0]} receiveShadow><boxGeometry args={[110, 0.3, 100]} /><meshStandardMaterial color="#8b9683" roughness={1} /></mesh>
    <mesh position={[0, -0.35, 0]} receiveShadow><boxGeometry args={[49, 0.7, 32]} /><meshStandardMaterial color="#a5a8a0" roughness={0.94} /></mesh>
    <mesh position={[0, -0.035, 0]} receiveShadow><boxGeometry args={[47.6, 0.06, 30.6]} /><meshStandardMaterial color="#414b4e" roughness={0.98} /></mesh>
    {[-14.8, 14.8].map(z => <mesh key={z} position={[0, 0.025, z]} receiveShadow><boxGeometry args={[47, 0.09, 0.3]} /><meshStandardMaterial color="#bebfb6" roughness={0.88} /></mesh>)}
    {[-23.5, 23.5].map(x => <mesh key={x} position={[x, 0.025, 0]} receiveShadow><boxGeometry args={[0.3, 0.09, 30]} /><meshStandardMaterial color="#bebfb6" roughness={0.88} /></mesh>)}
    {Array.from({ length: 9 }, (_, i) => <mesh key={i} position={[-19.2 + i * 4.8, 0.008, 0]}><boxGeometry args={[2.4, 0.014, 0.08]} /><meshBasicMaterial color="#d3d0b7" /></mesh>)}
    {xs.map(x => <group key={x}>{[-7, 7].map(z => <group key={z}>
      <mesh position={[x - 3.35, 0.016, z]}><boxGeometry args={[0.07, 0.014, 7.2]} /><meshBasicMaterial color="#dadbd2" /></mesh>
      <mesh position={[x, 0.09, z < 0 ? -11.1 : 11.1]} castShadow><boxGeometry args={[2.3, 0.16, 0.24]} /><meshStandardMaterial color="#b9bbb2" roughness={0.84} /></mesh>
    </group>)}</group>)}
    {[-12, 12].map(z => <mesh key={z} position={[0, 0.014, z]}><boxGeometry args={[36.5, 0.012, 0.06]} /><meshBasicMaterial color="#dadbd2" /></mesh>)}
    {[[-21.7, -12.8], [21.7, -12.8], [-21.7, 12.8], [21.7, 12.8]].map(([x, z]) => <group key={x + ':' + z} position={[x, 0, z]}>
      <mesh position={[0, 2.6, 0]} castShadow><cylinderGeometry args={[0.07, 0.1, 5.2, 10]} /><meshStandardMaterial color="#67767a" metalness={0.55} roughness={0.48} /></mesh>
      <mesh position={[0, 5.22, 0]}><boxGeometry args={[0.9, 0.12, 0.42]} /><meshStandardMaterial color="#c7c7ba" metalness={0.25} roughness={0.5} /></mesh>
    </group>)}
    <Canopy z={-7} solar={solar} ghost={xray} /><Canopy z={7} solar={solar} ghost={xray} />
    {boxes.map((box, i) => <Charger key={box.id} box={box} index={i} chosen={view === box.id} choose={choose} />)}
    {boxes.map((box, i) => box.power_kw != null && box.power_kw > 0.25 ? <Car key={box.id} x={xs[i % 4]} z={i < 4 ? -7.3 : 7.3} index={i} /> : null)}
    <BatteryUnit soc={soc} chosen={view === 'battery'} choose={() => choose('battery')} />
    <WindTurbine power={wind} speed={windSpeed} chosen={view === 'wind'} choose={() => choose('wind')} />
    <GridEquipment grid={grid} chosen={view === 'grid'} choose={() => choose('grid')} />
    <CameraRig view={view} boxes={boxes} />
  </Canvas>
}
function Trend() {
  const { trend } = useTwin()
  return <div className="site-trend"><TimeSeries
    labels={trend.points.map(point => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date(point.site_time)))}
    times={trend.times}
    series={[
      { name: 'Solar PV · measured', values: trend.points.map(point => point.solar_kw), color: chartColors.solar, area: true },
      { name: 'EV demand · measured', values: trend.points.map(point => point.observed_charging_kw), color: chartColors.ev },
      { name: 'Wind · modeled', values: trend.points.map(point => point.wind_kw), color: chartColors.wind, dashed: true },
    ]}
    height={240}
    zoom
  /></div>
}
export function SiteScenePage() {
  const { snapshot, site, trend, selectBox, hours, setHours } = useTwin()
  const [view, setView] = useState<View>('overview')
  const [xray, setXray] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const stageRef = useRef<HTMLElement>(null)
  const updating = useIsFetching({ queryKey: ['twin-live'] }) > 0
  const boxes = snapshot.wallboxes
  const selected = boxes.find(box => box.id === view)
  const chooseView = (next: View) => { setView(next); setXray(boxes.some(box => box.id === next)) }
  useEffect(() => {
    if (!expanded) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onFullscreenChange = () => {
      if (document.fullscreenElement !== stageRef.current) setExpanded(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.fullscreenElement) setExpanded(false)
    }
    document.addEventListener('fullscreenchange', onFullscreenChange)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('fullscreenchange', onFullscreenChange)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [expanded])
  const toggleFullscreen = async () => {
    const stage = stageRef.current
    if (!stage) return
    if (expanded) {
      if (document.fullscreenElement === stage) {
        try { await document.exitFullscreen() } catch { /* CSS fallback still closes */ }
      }
      setExpanded(false)
    } else {
      setExpanded(true)
      try { await stage.requestFullscreen?.() } catch { /* Keep the full-viewport fallback */ }
    }
  }
  return <div className="site-work">
    <section ref={stageRef} className={`site-stage${expanded ? ' site-stage-expanded' : ''}`} aria-label="EV charging station">
      <Scene boxes={boxes} solar={snapshot.solar_kw} soc={snapshot.battery_soc_pct} wind={snapshot.wind_kw} windSpeed={snapshot.wind_speed_mps} grid={snapshot.grid_net_kw} view={view} choose={chooseView} xray={xray} />
      <div className="site-stage-bar">
        <div className="site-view-controls" role="group" aria-label="Camera">
          <Button aria-pressed={view === 'overview'} onClick={() => chooseView('overview')}>Overview</Button>
          <Button aria-pressed={view === 'solar'} onClick={() => chooseView('solar')}><Sun size={14} /> Solar</Button>
          <Button aria-pressed={view === 'wind'} onClick={() => chooseView('wind')}><Wind size={14} /> Wind</Button>
          <Button aria-pressed={view === 'battery'} onClick={() => chooseView('battery')}><BatteryCharging size={14} /> Storage</Button>
          <Button aria-pressed={view === 'grid'} onClick={() => chooseView('grid')}><PlugZap size={14} /> Grid</Button>
          <Button aria-pressed={xray} onClick={() => setXray(!xray)}><Focus size={14} /> X-ray</Button>
        </div>
        {updating && <span className="site-updating" role="status">Updating</span>}
        <div className="site-readout">
          <span>PV <strong>{formatPower(snapshot.solar_kw)}</strong></span>
          <span>Wind <strong>{formatPower(snapshot.wind_kw)}</strong></span>
          <span>Grid <strong>{formatPower(snapshot.grid_net_kw)}</strong></span>
          <span>EV <strong>{formatPower(snapshot.observed_charging_kw)}</strong></span>
          <span>SoC <strong>{formatPercent(snapshot.battery_soc_pct)}</strong></span>
          <span>Chargers <strong>{snapshot.observed_wallboxes}/{snapshot.total_wallboxes}</strong></span>
        </div>
      </div>
      <div className="site-stage-hint">Drag to orbit · Scroll to zoom · Vehicles illustrate charging activity</div>
      <button className="site-fullscreen-button" type="button" onClick={toggleFullscreen} aria-label={expanded ? 'Exit full screen' : 'Enter full screen'} aria-pressed={expanded} title={expanded ? 'Exit full screen' : 'Enter full screen'}>
        {expanded ? <Minimize2 size={20} aria-hidden="true" /> : <Maximize2 size={20} aria-hidden="true" />}
      </button>
    </section>
    <div className="site-split">
      <div className="site-power-map"><WallboxPowerMap boxes={boxes} onSelect={chooseView} /></div>
      <aside className="site-inspector">{selected ? <><h2>{selected.id}</h2><div className="site-inspector-power">{formatPower(selected.power_kw)}</div><span className={'site-inspector-state ' + stateOf(selected)}>{stateText(selected)}</span><dl><div><dt>Vendor</dt><dd>{selected.vendor ?? '—'}</dd></div><div><dt>Model</dt><dd>{selected.model ?? '—'}</dd></div><div><dt>Status</dt><dd>{selected.status_stale ? selected.status + ' · stale' : selected.status}</dd></div><div><dt>Power sample</dt><dd>{formatSiteTime(selected.power_site_time)}</dd></div><div><dt>Samples</dt><dd>{selected.power_sample_count}</dd></div><div><dt>Error</dt><dd>{selected.error_code && selected.error_code !== 'NoError' ? selected.error_code : '—'}</dd></div></dl><Button className="site-inspect-link" onClick={() => selectBox(selected.id)}>Inspect</Button></> : view === 'wind' ? <><h2>Wind turbine · modeled</h2><div className="site-inspector-power">{formatPower(snapshot.wind_kw)}</div><dl><div><dt>Wind speed</dt><dd>{snapshot.wind_speed_mps.toFixed(1)} m/s</dd></div><div><dt>Capacity factor</dt><dd>{snapshot.wind_capacity_factor_pct.toFixed(1)}%</dd></div><div><dt>Rated power</dt><dd>{site.config.wind_model?.rated_power_kw} kW</dd></div></dl></> : view === 'grid' ? <><h2>Utility PCC · modeled</h2><div className="site-inspector-power">{snapshot.grid_net_kw.toFixed(2)} kW</div><dl><div><dt>State</dt><dd>{snapshot.grid_status}</dd></div><div><dt>Voltage / frequency</dt><dd>{snapshot.grid_voltage_kv} kV · {snapshot.grid_frequency_hz} Hz</dd></div><div><dt>Buy price</dt><dd>€{snapshot.buy_eur_per_kwh.toFixed(3)}/kWh</dd></div></dl></> : view === 'battery' ? <><h2>Storage</h2><div className="site-inspector-power">{formatPercent(snapshot.battery_soc_pct)}</div><dl><div><dt>Temperature</dt><dd>{snapshot.battery_temp_c == null ? '—' : snapshot.battery_temp_c.toFixed(1) + ' °C'}</dd></div><div><dt>Capacity</dt><dd>{site.config.battery_capacity_kwh} kWh</dd></div><div><dt>Max power</dt><dd>{site.config.battery_max_power_kw} kW</dd></div></dl></> : view === 'solar' ? <><h2>Solar</h2><div className="site-inspector-power">{formatPower(snapshot.solar_kw)}</div><dl><div><dt>Samples</dt><dd>{snapshot.solar_samples}</dd></div><div><dt>Twin time</dt><dd>{formatSiteTime(snapshot.site_time)}</dd></div></dl></> : <><h2>Station</h2><div className="site-inspector-power">{snapshot.active_sessions}<small> sessions</small></div><dl><div><dt>Reporting</dt><dd>{snapshot.observed_wallboxes}/{snapshot.total_wallboxes}</dd></div><div><dt>PV samples</dt><dd>{snapshot.solar_samples}</dd></div></dl></>}</aside>
    </div>
    <section className="site-trend-section"><div className="site-range" role="group" aria-label="Trend range">{[6, 24, 72].map(value => <Button key={value} aria-pressed={hours === value} onClick={() => setHours(value)}>{value}h</Button>)}</div>{trend.points.length ? <Trend /> : <p>No measurements.</p>}</section>
  </div>
}
