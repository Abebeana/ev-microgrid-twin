import type { RefObject } from 'react'
import { X, Zap } from '@/shared/icons/Icons8'
import { Button } from '@/shared/ui/button'
import { screens } from './routes'

type SidebarProps = {
  currentPath: string
  navOpen: boolean
  receiving: boolean
  accepted: number
  navigate: (path: string) => void
  closeNav: () => void
  navRef: RefObject<HTMLElement | null>
  closeRef: RefObject<HTMLButtonElement | null>
}

export function Sidebar({ currentPath, navOpen, receiving, accepted, navigate, closeNav, navRef, closeRef }: SidebarProps) {
  const groups = [
    { key: 'Operations', label: 'Twin' },
    { key: 'Investigate', label: 'Review' },
    { key: 'Plan', label: 'Plan' },
  ]
  return <>
    <aside id="primary-navigation" className={`sidebar ${navOpen ? 'open' : ''}`} aria-label="Primary navigation">
      <div className="brand"><div className="brand-symbol"><Zap size={18} strokeWidth={2.4} /></div><strong>SOFIE</strong><Button ref={closeRef} className="mobile-close" aria-label="Close navigation" onClick={closeNav}><X size={20} /></Button></div>
      <nav ref={navRef}>{groups.map(group => <div className="nav-group" key={group.key}><div className="nav-label">{group.label}</div>{screens.filter(item => item.group === group.key).map(item => <Button key={item.path} className={`nav-item ${currentPath === item.path ? 'active' : ''}`} aria-current={currentPath === item.path ? 'page' : undefined} onClick={() => navigate(item.path)}><item.icon size={18} /><span>{item.navTitle}</span></Button>)}</div>)}</nav>
      <div className="sidebar-foot"><span className={`foot-dot ${receiving ? 'live-pulse' : ''}`} /> Live digital twin<small>{receiving ? `MQTT receiving · ${accepted} frames` : 'Waiting for MQTT telemetry'}</small><a href="https://icons8.com" target="_blank" rel="noreferrer">Icons by Icons8</a></div>
    </aside>
    {navOpen && <Button className="nav-scrim" onClick={closeNav} aria-label="Close navigation" />}
  </>
}
