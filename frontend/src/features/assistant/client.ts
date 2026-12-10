import type { ScenarioResult } from '@/shared/api/contracts'

export type AssistantHistory = { role: 'user' | 'assistant'; content: string }

type AssistantRequest = {
  question: string
  path: string
  history: AssistantHistory[]
  scenarios?: { A?: ScenarioResult; B?: ScenarioResult }
}

type Handlers = {
  token: (text: string) => void
  tool: (name: string) => void
}

export async function streamAssistant(request: AssistantRequest, handlers: Handlers, signal: AbortSignal) {
  const response = await fetch('/api/assistant/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  })
  if (!response.ok) {
    const body = await response.text()
    throw new Error(body || `Assistant request failed with HTTP ${response.status}`)
  }
  if (!response.body) throw new Error('The assistant response has no stream')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const process = (block: string) => {
    const lines = block.split('\n')
    const event = lines.find(line => line.startsWith('event: '))?.slice(7)
    const data = lines.filter(line => line.startsWith('data: ')).map(line => line.slice(6)).join('\n')
    if (!event || !data) return
    const payload = JSON.parse(data)
    if (event === 'token') handlers.token(payload.text)
    if (event === 'tool' && payload.status === 'started') handlers.tool(payload.name)
    if (event === 'error') throw new Error(payload.message)
  }
  while (true) {
    const { done, value } = await reader.read()
    buffer += decoder.decode(value, { stream: !done })
    const blocks = buffer.split('\n\n')
    buffer = blocks.pop() ?? ''
    blocks.forEach(process)
    if (done) {
      if (buffer.trim()) process(buffer.trim())
      return
    }
  }
}
