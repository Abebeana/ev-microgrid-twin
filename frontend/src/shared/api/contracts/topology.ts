export type Graph = { nodes: { id: string; kind: 'solar' | 'wind' | 'grid' | 'battery' | 'bus' | 'other' | 'charger'; name: string; value: number | null; wallbox_id: string | null }[]; edges: { source: string; target: string }[]; note: string }

export type DemoGraph = { mode: string; store: string
  nodes: { id: string; kind: string; name?: string; value?: number | null; status?: string; recorded_at?: string }[]
  edges: { source: string; target: string; relation: string }[] }
