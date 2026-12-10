import type { RefObject } from 'react'
import { Menu, Moon, Pause, Play, Sparkles, Sun } from '@/shared/icons/Icons8'
import { Badge } from '@/shared/ui/badge'
import { Button } from '@/shared/ui/button'
import { formatSiteTime } from '@/shared/api/contracts'

type TopbarProps = {
  title: string
  experimentPath: boolean
  snapshotTime?: string
  playing: boolean
  navOpen: boolean
  liveAvailable: boolean
  receiving: boolean
  theme: 'dark' | 'light'
  menuRef: RefObject<HTMLButtonElement | null>
  assistantOpen: boolean
  openNav: () => void
  openAssistant: () => void
  togglePlaying: () => void
  toggleTheme: () => void
}

export function Topbar({ title, experimentPath, snapshotTime, playing, navOpen, liveAvailable, receiving, theme, menuRef, assistantOpen, openNav, openAssistant, togglePlaying, toggleTheme }: TopbarProps) {
  const modeLabel = experimentPath ? 'RL model test' : !playing ? 'Presentation paused' : receiving ? 'Live MQTT' : 'MQTT waiting'
  return <header className="topbar">
    <Button ref={menuRef} className="mobile-menu" onClick={openNav} aria-label="Open navigation" aria-expanded={navOpen} aria-controls="primary-navigation"><Menu size={20} /></Button>
    <h1>{title}</h1>
    <div className="topbar-tools">
      {!experimentPath && <div className="replay-control"><div className="time-input-row">{snapshotTime && <span className="live-clock" title="Latest presented MQTT source time">{formatSiteTime(snapshotTime)}</span>}<Button type="button" className="time-step play-toggle" aria-label={playing ? 'Pause live presentation' : 'Resume live presentation'} aria-pressed={playing} disabled={!liveAvailable} onClick={togglePlaying}>{playing ? <Pause size={15} /> : <Play size={15} />}</Button></div></div>}
      <Button className="tool-button" onClick={openAssistant} aria-expanded={assistantOpen} aria-controls="twin-assistant" aria-label="Ask the twin assistant"><Sparkles size={16} /><span>Ask</span></Button>
      <Button className="tool-button" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}<span>{theme === 'dark' ? 'Light' : 'Dark'}</span></Button>
      <Badge variant="outline" className="mode-badge rounded-none" title="MQTT is live transport; the bundled publisher uses a simulated source"><span className={receiving && playing ? 'live-pulse' : ''} /> {modeLabel}</Badge>
    </div>
  </header>
}
