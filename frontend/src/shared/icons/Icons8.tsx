import { useId, type SVGProps } from 'react'

type IconProps = Omit<SVGProps<SVGSVGElement>, 'name'> & { size?: number }
type IconName = keyof typeof iconIds

const iconIds = {
  "Activity": "101168",
  "Battery": "96198",
  "BatteryCharging": "96246",
  "Boxes": "98091",
  "BrainCircuit": "101164",
  "Cable": "93681",
  "Car": "85004",
  "ChartNoAxesCombined": "86553",
  "Check": "82769",
  "ChevronDown": "87345",
  "ChevronLeft": "88084",
  "ChevronRight": "85770",
  "CircleCheck": "84992",
  "CircleGauge": "103559",
  "CircleMinus": "85458",
  "CircleQuestionMark": "83244",
  "CircuitBoard": "103513",
  "ClipboardCheck": "86475",
  "Clock3": "82767",
  "Cpu": "103594",
  "Database": "85607",
  "FlaskConical": "101185",
  "Focus": "113234",
  "GitBranch": "87529",
  "GitCompareArrows": "98465",
  "Info": "82742",
  "LayoutDashboard": "aVHe2jHuORcA",
  "Maximize2": "98023",
  "Menu": "82749",
  "Minimize2": "98025",
  "Moon": "96205",
  "PanelTop": "98465",
  "Pause": "85932",
  "Play": "85061",
  "PlugZap": "108674",
  "Radio": "101887",
  "Save": "82736",
  "Send": "86304",
  "ShieldCheck": "85778",
  "SlidersHorizontal": "82701",
  "Sparkles": "7FRSm1RlZ1SV",
  "Sun": "82718",
  "Table2": "99488",
  "Trash2": "85081",
  "TriangleAlert": "82783",
  "Wind": "102884",
  "X": "82771",
  "Zap": "86554",
  "ArrowRight": "85463",
  "ArrowUpRight": "99506",
  "ArrowUp": "99377",
  "ArrowDown": "99376",
  "Bot": "102886"
} as const

function Icon({ name, size = 24, children, ...props }: IconProps & { name: IconName }) {
  const maskId = useId()
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24" style={{ maskType: 'alpha' }}>
        <image href={`/icons8/${iconIds[name]}.png`} x="0" y="0" width="24" height="24" preserveAspectRatio="xMidYMid meet" />
      </mask>
      <rect width="24" height="24" fill="currentColor" mask={`url(#${maskId})`} />
      {children}
    </svg>
  )
}

export function Activity(props: IconProps) { return <Icon name="Activity" {...props} /> }
export function Battery(props: IconProps) { return <Icon name="Battery" {...props} /> }
export function BatteryCharging(props: IconProps) { return <Icon name="BatteryCharging" {...props} /> }
export function Boxes(props: IconProps) { return <Icon name="Boxes" {...props} /> }
export function BrainCircuit(props: IconProps) { return <Icon name="BrainCircuit" {...props} /> }
export function Cable(props: IconProps) { return <Icon name="Cable" {...props} /> }
export function Car(props: IconProps) { return <Icon name="Car" {...props} /> }
export function ChartNoAxesCombined(props: IconProps) { return <Icon name="ChartNoAxesCombined" {...props} /> }
export function Check(props: IconProps) { return <Icon name="Check" {...props} /> }
export function ChevronDown(props: IconProps) { return <Icon name="ChevronDown" {...props} /> }
export function ChevronLeft(props: IconProps) { return <Icon name="ChevronLeft" {...props} /> }
export function ChevronRight(props: IconProps) { return <Icon name="ChevronRight" {...props} /> }
export function CircleCheck(props: IconProps) { return <Icon name="CircleCheck" {...props} /> }
export function CircleGauge(props: IconProps) { return <Icon name="CircleGauge" {...props} /> }
export function CircleMinus(props: IconProps) { return <Icon name="CircleMinus" {...props} /> }
export function CircleQuestionMark(props: IconProps) { return <Icon name="CircleQuestionMark" {...props} /> }
export function CircuitBoard(props: IconProps) { return <Icon name="CircuitBoard" {...props} /> }
export function ClipboardCheck(props: IconProps) { return <Icon name="ClipboardCheck" {...props} /> }
export function Clock3(props: IconProps) { return <Icon name="Clock3" {...props} /> }
export function Cpu(props: IconProps) { return <Icon name="Cpu" {...props} /> }
export function Database(props: IconProps) { return <Icon name="Database" {...props} /> }
export function FlaskConical(props: IconProps) { return <Icon name="FlaskConical" {...props} /> }
export function Focus(props: IconProps) { return <Icon name="Focus" {...props} /> }
export function GitBranch(props: IconProps) { return <Icon name="GitBranch" {...props} /> }
export function GitCompareArrows(props: IconProps) { return <Icon name="GitCompareArrows" {...props} /> }
export function Info(props: IconProps) { return <Icon name="Info" {...props} /> }
export function LayoutDashboard(props: IconProps) { return <Icon name="LayoutDashboard" {...props} /> }
export function Maximize2(props: IconProps) { return <Icon name="Maximize2" {...props} /> }
export function Menu(props: IconProps) { return <Icon name="Menu" {...props} /> }
export function Minimize2(props: IconProps) { return <Icon name="Minimize2" {...props} /> }
export function Moon(props: IconProps) { return <Icon name="Moon" {...props} /> }
export function PanelTop(props: IconProps) { return <Icon name="PanelTop" {...props} /> }
export function Pause(props: IconProps) { return <Icon name="Pause" {...props} /> }
export function Play(props: IconProps) { return <Icon name="Play" {...props} /> }
export function PlugZap(props: IconProps) { return <Icon name="PlugZap" {...props} /> }
export function Radio(props: IconProps) { return <Icon name="Radio" {...props} /> }
export function Save(props: IconProps) { return <Icon name="Save" {...props} /> }
export function Send(props: IconProps) { return <Icon name="Send" {...props} /> }
export function ShieldCheck(props: IconProps) { return <Icon name="ShieldCheck" {...props} /> }
export function SlidersHorizontal(props: IconProps) { return <Icon name="SlidersHorizontal" {...props} /> }
export function Sparkles(props: IconProps) { return <Icon name="Sparkles" {...props} /> }
export function Sun(props: IconProps) { return <Icon name="Sun" {...props} /> }
export function Table2(props: IconProps) { return <Icon name="Table2" {...props} /> }
export function Trash2(props: IconProps) { return <Icon name="Trash2" {...props} /> }
export function TriangleAlert(props: IconProps) { return <Icon name="TriangleAlert" {...props} /> }
export function Wind(props: IconProps) { return <Icon name="Wind" {...props} /> }
export function X(props: IconProps) { return <Icon name="X" {...props} /> }
export function Zap(props: IconProps) { return <Icon name="Zap" {...props} /> }
export function ArrowRight(props: IconProps) { return <Icon name="ArrowRight" {...props} /> }
export function ArrowUpRight(props: IconProps) { return <Icon name="ArrowUpRight" {...props} /> }
export function ArrowUp(props: IconProps) { return <Icon name="ArrowUp" {...props} /> }
export function ArrowDown(props: IconProps) { return <Icon name="ArrowDown" {...props} /> }
export function Bot(props: IconProps) { return <Icon name="Bot" {...props} /> }
export function ChevronDownIcon(props: IconProps) { return <Icon name="ChevronDown" {...props} /> }
