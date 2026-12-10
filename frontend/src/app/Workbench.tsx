import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Database } from '@/shared/icons/Icons8'
import { Button } from '@/shared/ui/button'
import { getJson } from '@/shared/api/http-client'
import { type Availability, type DemoStreamStatus, type ScenarioResult, type Site } from '@/shared/api/contracts'
import { TwinContext } from '@/shared/state/twin-context'
import { liveGraph, trendWindow } from '@/shared/state/live-twin'
import { queryClient } from './query-client'
import { screens } from './routes'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'
import { AssistantDrawer } from '@/features/assistant/AssistantDrawer'

const defaultHours: Record<string, number> = {
  '/': 6, '/site': 24, '/electrical': 6, '/inspect': 6, '/solar': 24,
  '/wind': 72, '/battery': 72, '/grid': 24,
}

export function Workbench() {
  const [path, setPath] = useState(() => screens.some(screen => screen.path === window.location.pathname) ? window.location.pathname : '/')
  const [viewHours, setViewHours] = useState<Record<string, number>>({})
  const [selectedBox, setSelectedBox] = useState<string | null>(null)
  const [scenarioA, setScenarioA] = useState<ScenarioResult | null>(null)
  const [scenarioB, setScenarioB] = useState<ScenarioResult | null>(null)
  const [theme, setTheme] = useState<'dark' | 'light'>(() => localStorage.getItem('twin-theme') === 'light' ? 'light' : 'dark')
  const [navOpen, setNavOpen] = useState(false)
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [askGeneration, setAskGeneration] = useState(0)
  const queuedQuestion = useRef<string | null>(null)
  const [playing, setPlaying] = useState(true)
  const [pausedStream, setPausedStream] = useState<DemoStreamStatus | null>(null)
  const experimentPath = path === '/rl-lab'
  const mainRef = useRef<HTMLElement>(null)
  const navRef = useRef<HTMLElement>(null)
  const menuRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const site = useQuery({ queryKey: ['site'], queryFn: () => getJson<Site>('/api/site'), enabled: !experimentPath })
  const live = useQuery({ queryKey: ['twin-live'], queryFn: () => getJson<DemoStreamStatus>('/api/twin/live'), enabled: !experimentPath, refetchInterval: 1000, placeholderData: previous => previous })
  const availability = useQuery({ queryKey: ['availability'], queryFn: () => getJson<Availability>('/api/availability'), enabled: !experimentPath })
  const status = playing ? live.data : pausedStream ?? live.data
  const snapshot = status?.latest
  const rawTime = snapshot?.raw_time.replace(' ', 'T').slice(0, 16) ?? ''
  const hours = viewHours[path] ?? defaultHours[path] ?? 24
  const trend = useMemo(() => status ? trendWindow(status, hours) : null, [status, hours])
  const graph = useMemo(() => site.data && snapshot ? liveGraph(site.data, snapshot) : null, [site.data, snapshot])

  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('twin-theme', theme) }, [theme])
  useEffect(() => {
    const syncPath = () => {
      const next = screens.some(screen => screen.path === window.location.pathname) ? window.location.pathname : '/'
      if (next !== window.location.pathname) window.history.replaceState({}, '', next)
      setPath(next)
    }
    syncPath()
    window.addEventListener('popstate', syncPath)
    return () => window.removeEventListener('popstate', syncPath)
  }, [])
  useEffect(() => {
    const mobile = window.matchMedia('(max-width: 900px)')
    const onResize = () => { if (!mobile.matches) setNavOpen(false) }
    mobile.addEventListener('change', onResize)
    return () => mobile.removeEventListener('change', onResize)
  }, [])
  useEffect(() => {
    if (!navOpen) return
    const focusTimer = window.setTimeout(() => closeRef.current?.focus(), 220)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setNavOpen(false); window.setTimeout(() => menuRef.current?.focus(), 0) }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.clearTimeout(focusTimer); window.removeEventListener('keydown', onKeyDown) }
  }, [navOpen])
  useEffect(() => {
    navRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' })
  }, [path, navOpen])

  const closeNav = () => { setNavOpen(false); window.setTimeout(() => menuRef.current?.focus(), 0) }
  const togglePlaying = () => {
    if (playing) {
      if (live.data) setPausedStream(live.data)
      setPlaying(false)
    } else {
      setPausedStream(null)
      setPlaying(true)
    }
  }
  const navigate = (target: string) => {
    if (target !== path) {
      window.history.pushState({}, '', target)
      setPath(target)
      window.scrollTo(0, 0)
    }
    setNavOpen(false)
    window.setTimeout(() => mainRef.current?.focus(), 0)
  }
  const selectBox = (id: string) => { setSelectedBox(id); navigate('/inspect') }
  const setHours = (value: number) => setViewHours(current => ({ ...current, [path]: value }))
  const refresh = () => { queryClient.invalidateQueries() }
  const askAssistant = (question?: string) => {
    queuedQuestion.current = question?.trim() || null
    setNavOpen(false)
    setAssistantOpen(true)
    setAskGeneration(current => current + 1)
  }
  const takeQueuedQuestion = useCallback(() => {
    const question = queuedQuestion.current
    queuedQuestion.current = null
    return question
  }, [])
  const current = screens.find(item => item.path === path) ?? screens[0]
  const CurrentScreen = current.component
  const dataError = [site, live, availability].find(query => query.isError)
  const loaded = site.data && snapshot && trend && graph && availability.data && status
  const screen = <Suspense fallback={<div className="loading-state">Loading workspace…</div>}><CurrentScreen /></Suspense>
  const receiving = Boolean(live.data?.fresh)

  return <div className="shell">
    <Sidebar currentPath={current.path} navOpen={navOpen} receiving={receiving} accepted={live.data?.accepted ?? 0} navigate={navigate} closeNav={closeNav} navRef={navRef} closeRef={closeRef} />
    <div className="main-column" inert={navOpen}>
      <Topbar title={current.title} experimentPath={experimentPath} snapshotTime={snapshot?.site_time} playing={playing} navOpen={navOpen} liveAvailable={Boolean(live.data?.latest)} receiving={receiving} theme={theme} menuRef={menuRef} assistantOpen={assistantOpen} openNav={() => setNavOpen(true)} openAssistant={() => askAssistant()} togglePlaying={togglePlaying} toggleTheme={() => setTheme(currentTheme => currentTheme === 'dark' ? 'light' : 'dark')} />
      <main ref={mainRef} tabIndex={-1}>{experimentPath ? screen : dataError ? <div className="load-error" role="alert"><strong>Live twin data could not be loaded.</strong><p>{String(dataError.error)}</p><Button className="action-button" onClick={refresh}>Retry</Button></div> : !loaded ? <div className="loading-state"><Database size={24} /><span>Connecting to live MQTT telemetry…</span></div> : <TwinContext.Provider value={{ site: site.data!, snapshot, trend: trend!, alarms: status.alarms, graph: graph!, availability: availability.data!, sessions: status.sessions, stream: status, rawTime, hours, setHours, playing, selectedBox, selectBox, navigate, refresh, askAssistant, scenarioA, setScenarioA, scenarioB, setScenarioB }}>{screen}</TwinContext.Provider>}</main>
    </div>
    <AssistantDrawer open={assistantOpen} path={current.path} scenarioA={scenarioA} scenarioB={scenarioB} askGeneration={askGeneration} takeQueuedQuestion={takeQueuedQuestion} onClose={() => setAssistantOpen(false)} />
  </div>
}
