import { lazy, type ComponentType } from 'react'
import { Battery, Boxes, Cable, ChartNoAxesCombined, CircleGauge, CircuitBoard, ClipboardCheck, Cpu, FlaskConical, GitBranch, LayoutDashboard, PanelTop, Radio, SlidersHorizontal, Sun, TriangleAlert, Wind } from '@/shared/icons/Icons8'

const OverviewPage = lazy(() => import('@/features/overview/OverviewPage').then(module => ({ default: module.OverviewPage })))
const SiteScenePage = lazy(() => import('@/features/site/SiteScenePage').then(module => ({ default: module.SiteScenePage })))
const ElectricalTopologyPage = lazy(() => import('@/features/electrical/ElectricalTopologyPage').then(module => ({ default: module.ElectricalTopologyPage })))
const GridConnectionPage = lazy(() => import('@/features/electrical/GridConnectionPage').then(module => ({ default: module.GridConnectionPage })))
const ChargerFleetPage = lazy(() => import('@/features/charging/ChargerFleetPage').then(module => ({ default: module.ChargerFleetPage })))
const ChargerDetailsPage = lazy(() => import('@/features/charging/ChargerDetailsPage').then(module => ({ default: module.ChargerDetailsPage })))
const SolarProductionPage = lazy(() => import('@/features/generation/SolarProductionPage').then(module => ({ default: module.SolarProductionPage })))
const WindGenerationPage = lazy(() => import('@/features/generation/WindGenerationPage').then(module => ({ default: module.WindGenerationPage })))
const BatteryStatePage = lazy(() => import('@/features/storage/BatteryStatePage').then(module => ({ default: module.BatteryStatePage })))
const AlarmTriagePage = lazy(() => import('@/features/alarms/AlarmTriagePage').then(module => ({ default: module.AlarmTriagePage })))
const TelemetryStreamPage = lazy(() => import('@/features/streaming/TelemetryStreamPage').then(module => ({ default: module.TelemetryStreamPage })))
const AssetGraphPage = lazy(() => import('@/features/topology/AssetGraphPage').then(module => ({ default: module.AssetGraphPage })))
const ForecastsPage = lazy(() => import('@/features/forecasting/ForecastsPage').then(module => ({ default: module.ForecastsPage })))
const DispatchOptimizerPage = lazy(() => import('@/features/optimization/DispatchOptimizerPage').then(module => ({ default: module.DispatchOptimizerPage })))
const ScenarioBuilderPage = lazy(() => import('@/features/scenarios/ScenarioBuilderPage').then(module => ({ default: module.ScenarioBuilderPage })))
const ScenarioComparisonPage = lazy(() => import('@/features/scenarios/ScenarioComparisonPage').then(module => ({ default: module.ScenarioComparisonPage })))
const PolicyEvaluationPage = lazy(() => import('@/features/reinforcement-learning/PolicyEvaluationPage').then(module => ({ default: module.PolicyEvaluationPage })))

export type Screen = { path: string; title: string; navTitle: string; group: string; icon: ComponentType<{ size?: number }>; component: ComponentType }

export const screens: Screen[] = [
  { path: '/', title: 'Command Center', navTitle: 'Home', group: 'Operations', icon: LayoutDashboard, component: OverviewPage },
  { path: '/site', title: '3D Site Twin', navTitle: 'Site', group: 'Operations', icon: Boxes, component: SiteScenePage },
  { path: '/electrical', title: 'Electrical One-Line', navTitle: 'Power', group: 'Operations', icon: CircuitBoard, component: ElectricalTopologyPage },
  { path: '/chargers', title: 'Charger Fleet & Queue', navTitle: 'Chargers', group: 'Operations', icon: Cable, component: ChargerFleetPage },
  { path: '/inspect', title: 'Charger Inspection', navTitle: 'Inspect', group: 'Operations', icon: ClipboardCheck, component: ChargerDetailsPage },
  { path: '/solar', title: 'Solar Production', navTitle: 'Solar', group: 'Operations', icon: Sun, component: SolarProductionPage },
  { path: '/wind', title: 'Wind Generation', navTitle: 'Wind', group: 'Operations', icon: Wind, component: WindGenerationPage },
  { path: '/battery', title: 'Battery State', navTitle: 'Battery', group: 'Operations', icon: Battery, component: BatteryStatePage },
  { path: '/grid', title: 'Grid & Transformer', navTitle: 'Grid', group: 'Operations', icon: Cpu, component: GridConnectionPage },
  { path: '/alarms', title: 'Alarm Triage', navTitle: 'Alarms', group: 'Investigate', icon: TriangleAlert, component: AlarmTriagePage },
  { path: '/stream', title: 'Live Telemetry Stream', navTitle: 'Stream', group: 'Investigate', icon: Radio, component: TelemetryStreamPage },
  { path: '/graph', title: 'Twin Knowledge Graph', navTitle: 'Graph', group: 'Investigate', icon: GitBranch, component: AssetGraphPage },
  { path: '/forecasts', title: 'Forecasts', navTitle: 'Outlook', group: 'Plan', icon: ChartNoAxesCombined, component: ForecastsPage },
  { path: '/dispatch', title: 'Dispatch Advisor', navTitle: 'Advice', group: 'Plan', icon: CircleGauge, component: DispatchOptimizerPage },
  { path: '/scenarios', title: 'Scenario Builder', navTitle: 'What if', group: 'Plan', icon: SlidersHorizontal, component: ScenarioBuilderPage },
  { path: '/compare', title: 'A/B Decisions', navTitle: 'Compare', group: 'Plan', icon: PanelTop, component: ScenarioComparisonPage },
  { path: '/rl-lab', title: 'RL Dispatch Lab', navTitle: 'RL lab', group: 'Plan', icon: FlaskConical, component: PolicyEvaluationPage },
]
