import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { Bot, Send, ShieldCheck, Sparkles, Trash2, X } from '@/shared/icons/Icons8'
import { Streamdown } from 'streamdown'
import 'streamdown/styles.css'
import { Button } from '@/shared/ui/button'
import type { ScenarioResult } from '@/shared/api/contracts'
import { streamAssistant } from './client'
import './Assistant.css'

type Message = { id: number; role: 'user' | 'assistant'; content: string; tools: string[] }

type AssistantDrawerProps = {
  open: boolean
  path: string
  scenarioA: ScenarioResult | null
  scenarioB: ScenarioResult | null
  askGeneration: number
  takeQueuedQuestion: () => string | null
  onClose: () => void
}

const prompts: Record<string, string[]> = {
  '/': ['What happened recently?', 'Explain the current twin state'],
  '/site': ['What is this 3D view showing?', 'Which chargers are active?'],
  '/electrical': ['Explain the current power flow', 'Why is grid exchange modeled?'],
  '/chargers': ['Which wallboxes are reporting?', 'What does the queue show?'],
  '/inspect': ['Explain this charger', 'What changed on this wallbox?'],
  '/solar': ['Is this solar value measured?', 'Explain the production gap'],
  '/wind': ['Why is wind modeled?', 'What does this turbine output mean?'],
  '/battery': ['Explain the battery state', 'What changed in state of charge?'],
  '/grid': ['Why is the grid modeled?', 'Explain import and export'],
  '/alarms': ['What do these alarms mean?', 'Which events are still open?'],
  '/stream': ['Explain the latest frame', 'Which values are measured?'],
  '/graph': ['Explain this graph', 'How are these assets connected?'],
  '/forecasts': ['Explain these forecasts', 'How reliable is the next interval?'],
  '/dispatch': ['Explain this dispatch advice', 'What constraints are in force?'],
  '/scenarios': ['Explain these scenario controls', 'What should I compare?'],
  '/compare': ['Compare these runs', 'Which trade-offs matter?'],
  '/rl-lab': ['Explain the controller comparison', 'What do these metrics mean?'],
}
const defaultPrompts = ['What happened recently?', 'Explain the current twin state']
const defaultPanelWidth = 440
const minimumPanelWidth = 320
const maximumPanelWidth = (viewportWidth: number) => Math.min(viewportWidth - 24, Math.max(defaultPanelWidth, viewportWidth / 2))
const clampPanelWidth = (width: number, viewportWidth: number) => {
  const maximum = maximumPanelWidth(viewportWidth)
  return Math.min(Math.max(width, Math.min(minimumPanelWidth, maximum)), maximum)
}
const toolLabels: Record<string, string> = {
  get_live_state: 'Live state', get_power_trend: 'Power trend', get_forecast_horizon: 'Forecast',
  get_graph_structure: 'Graph', compare_scenarios: 'A/B runs', get_recent_alarms: 'Alarms',
    get_data_quality: 'Data quality', get_signal_provenance: 'Provenance', get_policy_evaluation: 'RL evaluation',
}

export function AssistantDrawer({ open, path, scenarioA, scenarioB, askGeneration, takeQueuedQuestion, onClose }: AssistantDrawerProps) {
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [error, setError] = useState('')
  const [panelWidth, setPanelWidth] = useState(defaultPanelWidth)
  const [viewportWidth, setViewportWidth] = useState(window.innerWidth)
  const [resizing, setResizing] = useState(false)
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null)
  const controller = useRef<AbortController | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const nextId = useRef(1)
  const requestId = useRef(0)
  const closeRef = useRef(onClose)
  const sendRef = useRef<(question: string) => void>(() => {})
  closeRef.current = onClose

  useEffect(() => {
    if (!open) {
      controller.current?.abort()
      return
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 100)
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') closeRef.current() }
    window.addEventListener('keydown', escape)
    const question = takeQueuedQuestion()
    if (question) sendRef.current(question)
    return () => { window.clearTimeout(timer); window.removeEventListener('keydown', escape) }
  }, [open, askGeneration, takeQueuedQuestion])
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages])
  useEffect(() => () => controller.current?.abort(), [])
  useEffect(() => {
    const onResize = () => {
      setViewportWidth(window.innerWidth)
      setPanelWidth(width => clampPanelWidth(width, window.innerWidth))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0) return
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: panelWidth }
    event.currentTarget.setPointerCapture(event.pointerId)
    setResizing(true)
    event.preventDefault()
  }
  const moveResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return
    setPanelWidth(clampPanelWidth(drag.current.startWidth + drag.current.startX - event.clientX, window.innerWidth))
  }
  const stopResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = null
    setResizing(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  const send = async (question: string) => {
    const trimmed = question.trim()
    if (!trimmed) return
    controller.current?.abort()
    const active = new AbortController()
    const request = ++requestId.current
    controller.current = active
    setError('')
    setInput('')
    setStreaming(true)
    const userId = nextId.current++
    const answerId = nextId.current++
    const history = messages.slice(-8).map(message => ({ role: message.role, content: message.content }))
    setMessages(current => [...current, { id: userId, role: 'user', content: trimmed, tools: [] }, { id: answerId, role: 'assistant', content: '', tools: [] }])
    const updateAnswer = (update: (message: Message) => Message) => {
      setMessages(current => current.map(message => message.id === answerId ? update(message) : message))
    }
    try {
      const scenarios = scenarioA || scenarioB ? { ...(scenarioA ? { A: scenarioA } : {}), ...(scenarioB ? { B: scenarioB } : {}) } : undefined
      await streamAssistant(
        { question: trimmed, path, history, scenarios },
        {
          token: text => updateAnswer(message => ({ ...message, content: message.content + text })),
          tool: name => updateAnswer(message => ({ ...message, tools: message.tools.includes(name) ? message.tools : [...message.tools, name] })),
        },
        active.signal,
      )
    } catch (reason) {
      if (request !== requestId.current || active.signal.aborted) return
      setError(reason instanceof Error ? reason.message : String(reason))
      setMessages(current => current.filter(message => message.id !== answerId || message.content || message.tools.length))
    } finally {
      if (request === requestId.current) {
        setStreaming(false)
        controller.current = null
      }
    }
  }
  sendRef.current = send

  if (!open) return null
  return <div className={`assistant-layer${resizing ? ' is-resizing' : ''}`}>
    <button type="button" className="assistant-scrim" aria-label="Close assistant" onClick={onClose} />
    <aside id="twin-assistant" className="assistant-drawer" role="dialog" aria-modal="true" aria-labelledby="assistant-title" style={{ '--assistant-width': `${panelWidth}px` } as CSSProperties}>
      <div className="assistant-resize-handle" role="separator" aria-label="Resize assistant panel" aria-orientation="vertical" aria-valuemin={Math.min(minimumPanelWidth, maximumPanelWidth(viewportWidth))} aria-valuemax={Math.round(maximumPanelWidth(viewportWidth))} aria-valuenow={Math.round(panelWidth)} tabIndex={0} title="Drag to resize, or use arrow keys" onPointerDown={startResize} onPointerMove={moveResize} onPointerUp={stopResize} onPointerCancel={stopResize} onLostPointerCapture={stopResize} onKeyDown={event => {
        if (event.key === 'ArrowLeft') setPanelWidth(width => clampPanelWidth(width + 24, window.innerWidth))
        else if (event.key === 'ArrowRight') setPanelWidth(width => clampPanelWidth(width - 24, window.innerWidth))
        else if (event.key === 'Home') setPanelWidth(clampPanelWidth(minimumPanelWidth, window.innerWidth))
        else if (event.key === 'End') setPanelWidth(maximumPanelWidth(window.innerWidth))
        else return
        event.preventDefault()
      }} />
      <header className="assistant-header"><div className="assistant-title-icon"><Sparkles size={18} /></div><div><h2 id="assistant-title">Twin Assistant</h2><span><ShieldCheck size={12} /> Grounded in this page</span></div><Button className="icon-button" aria-label="Clear assistant conversation" disabled={!messages.length || streaming} onClick={() => { setMessages([]); setError('') }}><Trash2 size={16} /></Button><Button className="icon-button" aria-label="Close assistant panel" onClick={onClose}><X size={19} /></Button></header>
      <div className="assistant-messages" ref={scrollRef}>
        {!messages.length && <div className="assistant-welcome"><div><Bot size={26} /></div><strong>Ask about this page</strong><p>Answers use live evidence and read-only tools.</p><div className="assistant-prompts">{(prompts[path] ?? defaultPrompts).map(prompt => <button type="button" key={prompt} onClick={() => send(prompt)}>{prompt}</button>)}</div></div>}
        {messages.map(message => <article key={message.id} className={`assistant-message ${message.role}`}>
          <span className="assistant-message-role">{message.role === 'user' ? 'You' : 'Assistant'}</span>
          {message.tools.length > 0 && <div className="assistant-tools">{message.tools.map(tool => <span key={tool}><ShieldCheck size={11} />{toolLabels[tool] ?? tool}</span>)}</div>}
          {message.role === 'user' ? <p>{message.content}</p> : message.content ? <div className="assistant-markdown"><Streamdown mode={streaming && message.id === messages.at(-1)?.id ? 'streaming' : 'static'} isAnimating={streaming && message.id === messages.at(-1)?.id}>{message.content}</Streamdown></div> : <span className="assistant-thinking">Working…</span>}
        </article>)}
        {error && <div className="assistant-error" role="alert">{error}</div>}
      </div>
      <form className="assistant-composer" onSubmit={event => { event.preventDefault(); send(input) }}>
        <label htmlFor="assistant-question" className="sr-only">Ask the twin assistant</label>
        <textarea id="assistant-question" ref={inputRef} rows={2} maxLength={4000} placeholder="Ask what happened…" value={input} disabled={streaming} onChange={event => setInput(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(input) } }} />
        <Button className="action-button" type="submit" aria-label="Send assistant question" disabled={streaming || !input.trim()}><Send size={15} /></Button>
      </form>
      <footer className="assistant-footer">Read-only · Simulated twin evidence</footer>
    </aside>
  </div>
}
