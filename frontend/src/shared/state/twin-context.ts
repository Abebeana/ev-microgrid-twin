import { createContext, useContext } from 'react'
import type { Alarm, Availability, DemoStreamStatus, Graph, LiveSnapshot, ScenarioResult, Session, Site, Trend } from '@/shared/api/contracts'

export type TwinContextValue = {
  site: Site; snapshot: LiveSnapshot; trend: Trend; alarms: Alarm[]
  graph: Graph; availability: Availability; sessions: Session[]; stream: DemoStreamStatus
  rawTime: string; hours: number; setHours: (value: number) => void
  playing: boolean; selectedBox: string | null; selectBox: (id: string) => void
  navigate: (path: string) => void; refresh: () => void
  askAssistant: (question?: string) => void
  scenarioA: ScenarioResult | null; setScenarioA: (value: ScenarioResult) => void
  scenarioB: ScenarioResult | null; setScenarioB: (value: ScenarioResult) => void
}

export const TwinContext = createContext<TwinContextValue | null>(null)
export function useTwin(): TwinContextValue {
  const value = useContext(TwinContext)
  if (!value) throw new Error('Twin context is unavailable')
  return value
}
