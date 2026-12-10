import { test, expect } from '@playwright/test'
import type { DemoStreamStatus } from '../src/shared/api/contracts/streaming'

const routes = [
  ['/', 'Command Center'], ['/site', '3D Site Twin'], ['/electrical', 'Electrical One-Line'],
  ['/chargers', 'Charger Fleet & Queue'], ['/inspect', 'Charger Inspection'], ['/solar', 'Solar Production'],
  ['/wind', 'Wind Generation'], ['/battery', 'Battery State'], ['/grid', 'Grid & Transformer'], ['/alarms', 'Alarm Triage'],
  ['/stream', 'Live Telemetry Stream'], ['/graph', 'Twin Knowledge Graph'], ['/forecasts', 'Forecasts'],
  ['/dispatch', 'Dispatch Advisor'], ['/scenarios', 'Scenario Builder'], ['/compare', 'A/B Decisions'],
  ['/rl-lab', 'RL Dispatch Lab'],
] as const

test('all 17 screens share live MQTT state and models in dark and light themes', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/')
  await expect(page.getByText('Live MQTT').first()).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Pause live presentation' }).click()
  await expect(page.locator('.metric-value').first()).not.toBeEmpty()
  const sparkBox = await page.locator('.metric-sparkline canvas').first().boundingBox()
  if (!sparkBox) throw new Error('Expected an ECharts sparkline')
  await page.mouse.move(sparkBox.x + sparkBox.width / 2, sparkBox.y + sparkBox.height / 2)
  await expect(page.locator('.viz-tooltip').last()).toContainText('Scale')
  for (const [path, title] of routes) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
    await expect(page.getByText('Loading verified SOFIE history…')).toHaveCount(0)
    await expect(page.getByText('Data could not be loaded.')).toHaveCount(0)
  }
  await page.goto('/')
  await page.getByRole('button', { name: 'Pause live presentation' }).click()
  await expect(page.locator('.metric-value').first()).not.toBeEmpty()
  await page.screenshot({ path: '/tmp/ev-command-dark.png', fullPage: true })
  await page.getByRole('button', { name: 'Switch to light theme' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.screenshot({ path: '/tmp/ev-command-light.png', fullPage: true })
  expect(errors).toEqual([])
})

test('RL lab visualizes held-out results and supports interactive replay', async ({ page }) => {
  await page.goto('/rl-lab')
  await expect(page.getByRole('heading', { name: 'Every method, same energy challenge' })).toBeVisible()
  await expect(page.getByText(/The learned policy reduced net energy cost by €/)).toBeVisible()
  await expect(page.getByText('RL model test')).toBeVisible()
  await expect(page.getByText('No battery commands were sent.')).toBeVisible()
  await page.getByRole('combobox', { name: 'Replay policy' }).selectOption('sac')
  await page.getByRole('combobox', { name: 'Test day' }).selectOption('2026-06-01')
  await page.getByRole('button', { name: 'Next decision' }).click()
  await expect(page.getByText(/interval 2\/\d+/)).toBeVisible()
  await page.screenshot({ path: '/tmp/ev-rl-lab-redesign.png', fullPage: true })
  await page.getByText('Inspect the interval data').click()
  await expect(page.getByRole('rowheader', { name: /2026-06-01/ }).first()).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Simulated clock' })).toBeVisible()
  await page.getByText('Inspect the interval data').click()
  await page.getByRole('button', { name: 'Switch to light theme' }).click()
  await page.screenshot({ path: '/tmp/ev-rl-lab-light.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(300)
  await expect(page.getByRole('button', { name: 'Next decision' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: '/tmp/ev-rl-lab-mobile.png', fullPage: true })
})

test('RL replay places battery decisions at their real source times', async ({ page }) => {
  await page.goto('/rl-lab')
  await page.getByRole('combobox', { name: 'Test day' }).selectOption('2026-06-29')
  for (let index = 0; index < 4; index++) await page.getByRole('button', { name: 'Next decision' }).click()
  await expect(page.locator('.rl-decision-time')).toHaveText('06:00')
  await expect(page.locator('.rl-decision-action')).toContainText('Discharging')
  await expect(page.locator('.rl-decision-action')).toContainText('20.00 kW')
  const canvas = page.locator('.rl-replay-chart canvas')
  await canvas.scrollIntoViewIfNeeded()
  const box = await canvas.boundingBox()
  if (!box) throw new Error('Expected an RL replay chart')
  const start = Date.parse('2026-06-29T03:15:00Z')
  const end = Date.parse('2026-06-29T18:45:00Z')
  const selected = Date.parse('2026-06-29T06:00:00Z')
  const x = box.x + 54 + (box.width - 112) * ((selected - start) / (end - start))
  await page.mouse.move(x, box.y + box.height * 0.45)
  const tooltip = page.locator('.rl-chart-tooltip')
  await expect(tooltip).toContainText('06:00')
  await expect(tooltip).toContainText('Battery discharging')
  await expect(tooltip).toContainText('20.00 kW')
})

test('inspect keeps one full-width graph for the selected wallbox', async ({ page }) => {
  await page.goto('/inspect')
  await expect(page.getByRole('heading', { name: 'Current state', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Asset identity', exact: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Wallbox sessions', exact: true })).toHaveCount(0)
  for (const id of ['WB1', 'WB2', 'WB3', 'WB4', 'WB5', 'WB6', 'WB7', 'WB8']) {
    await page.getByRole('combobox', { name: 'Asset' }).selectOption(id)
    await expect(page.getByRole('heading', { name: `${id} · power signature` })).toBeVisible()
    const canvas = page.locator('.inspection-graph canvas')
    const box = await canvas.boundingBox()
    if (!box) throw new Error(`Expected a graph for ${id}`)
    await expect.poll(async () => {
      await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.45)
      return page.locator('.viz-tooltip-row').evaluateAll((rows, label) => rows.length === 1 && rows[0].textContent?.includes(label), `${id} power · measured`)
    }).toBe(true)
  }
  const stateBox = await page.locator('.inspection-current-state').boundingBox()
  const graphBox = await page.locator('.inspection-graph').boundingBox()
  expect(stateBox && graphBox && Math.abs(stateBox.width - graphBox.width) < 40).toBe(true)
})

test('fleet investigation, hybrid grid, and mobile navigation', async ({ page }) => {
  await page.goto('/chargers')
  await expect(page.getByText('WB8', { exact: true }).first()).toBeVisible()
  await expect(page.locator('.wallbox-map-row')).toHaveCount(8)
  await page.locator('.wallbox-map-row').filter({ hasText: 'WB3' }).click()
  await expect(page.getByRole('heading', { name: 'WB3 · power signature' })).toBeVisible()
  await page.goto('/grid')
  await expect(page.getByText('Point of connection')).toBeVisible()
  await page.goto('/wind')
  await expect(page.getByText('Aerodynamic power curve')).toBeVisible()
  await page.goto('/graph')
  const donutBox = await page.locator('.viz-donut-chart canvas').boundingBox()
  if (!donutBox) throw new Error('Expected an ECharts donut')
  await page.mouse.move(donutBox.x + donutBox.width / 2 + Math.min(donutBox.width, donutBox.height) * .36, donutBox.y + donutBox.height / 2)
  await expect(page.locator('.viz-tooltip').last()).toContainText('%')
  await page.getByText('Browse graph assets as a list').click()
  await page.locator('.graph-asset-list').getByRole('button', { name: /WB3/ }).click()
  await expect(page.getByRole('heading', { name: 'WB3 · power signature' })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Open navigation' }).click()
  await expect(page.locator('.mobile-close')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Open navigation' })).toBeFocused()
  await page.getByRole('button', { name: 'Open navigation' }).click()
  await page.getByRole('button', { name: 'Solar', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Solar Production', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Solar production', exact: true })).toBeVisible()
  const width = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(width).toBeLessThanOrEqual(390)
  await page.screenshot({ path: '/tmp/ev-solar-mobile.png', fullPage: true })
})

test('battery and electrical studies run from the shared live twin state', async ({ page }) => {
  await page.goto('/battery')
  await page.getByRole('button', { name: 'Simulate from live SoC' }).click()
  await expect(page.getByRole('heading', { name: 'Pack response' })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('PyBaMM Thevenin', { exact: false }).first()).toBeVisible()
  await page.screenshot({ path: '/tmp/ev-battery-physics.png', fullPage: true })
  await page.goto('/electrical')
  await page.getByRole('button', { name: 'Run power flow' }).click()
  await expect(page.getByRole('heading', { name: 'Bus voltage' })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('Solved PCC', { exact: true })).toBeVisible()
  await page.screenshot({ path: '/tmp/ev-power-flow.png', fullPage: true })
})

test('two simulated scenarios expose operational guidance and can be compared', async ({ page }) => {
  await page.goto('/scenarios')
  await expect(page.getByRole('heading', { name: 'Setup', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Evaluate scenario A' })).toBeEnabled({ timeout: 20_000 })
  await page.getByRole('button', { name: 'Pause live presentation' }).click()
  await expect(page.locator('#scenario-start')).toHaveCount(0)
  await expect(page.locator('#scenario-hours')).toHaveValue('6')
  await expect(page.locator('#scenario-charging')).toHaveValue('200')
  await expect(page.locator('#scenario-solar')).toHaveValue('90')
  await expect(page.locator('#scenario-wind')).toHaveValue('40')
  await expect(page.locator('#scenario-capacity')).toHaveValue('42')
  await expect(page.locator('#scenario-power')).toHaveValue('15')
  await expect(page.locator('#scenario-grid-limit')).toHaveValue('40')
  await expect(page.locator('#scenario-export-limit')).toHaveValue('15')
  await page.getByText('Battery, tariffs & grid').click()
  await page.getByLabel('Wind speed').fill('90')
  await page.getByLabel('Power limit · kW').fill('30')
  await page.getByLabel('Buy tariff').fill('110')
  await page.getByRole('button', { name: 'Evaluate scenario A' }).click()
  await expect(page.getByText('Optimized power schedule')).toBeVisible()
  await expect(page.getByText('Operator decision')).toBeVisible()
  await expect(page.getByText('Model inputs', { exact: true })).toBeVisible()
  await page.getByText('Reasons and model details').click()
  await expect(page.getByText(/Pyomo mixed-integer linear program/)).toBeVisible()
  await page.screenshot({ path: '/tmp/ev-scenario-live.png', fullPage: true })
  await page.getByRole('button', { name: 'Run as B' }).click()
  await page.getByLabel('Solar input').fill('50')
  await page.getByRole('button', { name: 'Evaluate scenario B' }).click()
  await page.getByRole('button', { name: 'Compare runs' }).click()
  await expect(page.getByText('Baseline').first()).toBeVisible()
  await expect(page.getByText('What-if').first()).toBeVisible()
  await page.getByText('Compare numeric outcomes').click()
  await expect(page.getByRole('rowheader', { name: 'Grid import' })).toBeVisible()
})

test('a scenario saves locally without sign-in and can be restored', async ({ page }) => {
  await page.goto('/scenarios')
  await expect(page.getByRole('button', { name: 'Evaluate scenario A' })).toBeEnabled({ timeout: 20_000 })
  await page.getByRole('button', { name: 'Pause live presentation' }).click()
  await expect(page.locator('#scenario-start')).toHaveCount(0)
  await page.getByRole('button', { name: 'Evaluate scenario A' }).click()
  await expect(page.getByText('Optimized power schedule')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign in' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Save with audit trail' }).click()
  await expect(page.getByText('Run saved.')).toBeVisible()
  await page.getByRole('button', { name: 'Compare', exact: true }).click()
  await page.reload()
  await page.getByRole('button', { name: 'Use as A' }).first().click()
  await page.getByRole('button', { name: 'Use as B' }).first().click()
  await page.getByText('Compare numeric outcomes').click()
  await expect(page.getByRole('rowheader', { name: 'Grid import' })).toBeVisible()
})

test('recorded alarm review works without sign-in', async ({ page }) => {
  await page.goto('/alarms')
  await page.locator('.alarm-event').first().waitFor()
  const open = page.getByRole('button', { name: /Open in review/ }).first()
  if (await open.count()) {
    await open.click()
    await expect(page.getByRole('button', { name: 'Acknowledge in audit trail' })).toBeEnabled()
    await page.getByLabel('Operator note').fill('Reviewed historical source event in browser test')
    await page.getByRole('button', { name: 'Acknowledge in audit trail' }).click()
    await expect(page.getByText('Acknowledged by local').first()).toBeVisible()
  } else {
    await page.locator('.alarm-event').first().click()
    await expect(page.getByText('Acknowledged by local').first()).toBeVisible()
  }
})

test('live MQTT advances continuously while pause only freezes presentation', async ({ page }) => {
  await page.goto('/')
  const clock = page.locator('.live-clock')
  await expect(clock).toBeVisible()
  const initial = await clock.textContent()
  await expect.poll(() => clock.textContent()).not.toBe(initial)
  await expect(page.getByText('Live MQTT').first()).toBeVisible()
  await page.getByRole('button', { name: 'Pause live presentation' }).click()
  const paused = await clock.textContent()
  await page.waitForTimeout(4000)
  await expect(clock).toHaveText(paused!)
  await expect(page.getByText('Presentation paused').first()).toBeVisible()
  await page.getByRole('button', { name: 'Resume live presentation' }).click()
  await expect.poll(() => clock.textContent()).not.toBe(paused)
})

test('forecasts stay mounted during live-origin background refreshes', async ({ page }) => {
  const documents: string[] = []
  page.on('request', request => {
    if (request.resourceType() === 'document') documents.push(request.url())
  })
  await page.route('**/api/forecasts/baseline*', async route => {
    await new Promise(resolve => setTimeout(resolve, 250))
    await route.continue()
  })
  await page.goto('/')
  await page.evaluate(() => { window.__forecastNavigationMarker = 'preserved' })
  await page.getByRole('button', { name: 'Outlook', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Solar horizon' })).toBeVisible()
  await expect(page.getByText(/MAPIE 80%/)).toBeVisible()
  const initialClock = await page.locator('.live-clock').textContent()
  await expect.poll(() => page.locator('.live-clock').textContent(), { timeout: 10_000 }).not.toBe(initialClock)
  await page.waitForTimeout(100)
  await expect(page.getByText('Interpreting the latest twin frame…')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Solar horizon' })).toBeVisible()
  expect(await page.evaluate(() => window.__forecastNavigationMarker)).toBe('preserved')
  expect(documents).toHaveLength(1)
})

test('chart windows never become manual source-time controls', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#replay-time')).toHaveCount(0)
  await page.getByRole('button', { name: '72 h', exact: true }).click()
  await expect(page.getByRole('button', { name: '72 h', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page).not.toHaveURL(/at=/)
  await page.goto('/scenarios')
  await expect(page.locator('#scenario-start')).toHaveCount(0)
  await expect(page.locator('input[type="datetime-local"]')).toHaveCount(0)
  await expect(page.getByText('Live origin')).toBeVisible()
})

test('stream diagnostics share the live twin without replay queries', async ({ page }) => {
  const replayRequests: string[] = []
  page.on('request', request => {
    if (/\/api\/(replay|trend|sessions|alarms|graph)(\?|$)/.test(request.url())) replayRequests.push(request.url())
  })
  await page.goto('/stream')
  await expect(page.getByRole('heading', { name: 'Live Telemetry Stream', exact: true })).toBeVisible()
  await expect(page.getByText('MQTT telemetry · shared 72-hour twin buffer')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Ingestion checks' })).toBeVisible()
  await expect(page.getByText('72-hour buffer hydrated')).toBeVisible()
  await expect(page.getByText('Live twin data could not be loaded.')).toHaveCount(0)
  expect(replayRequests).toEqual([])
})


test('wallbox power map compares power and state without filling missing readings', async ({ page }) => {
  await page.route('**/api/twin/live', async route => {
    const response = await route.fetch()
    const data = await response.json() as DemoStreamStatus
    if (!data.latest) throw new Error('Expected a live frame')
    const powers: (number | null)[] = [12.5, 0, null, 4.2, 6.2, 2.4, null, 7]
    data.latest.wallboxes = data.latest.wallboxes.map((box, index) => ({ ...box, power_kw: powers[index], status: index === 3 ? 'Faulted' : 'Available', error_code: index === 3 ? 'Other' : 'NoError' }))
    data.latest.observed_charging_kw = 32.3
    data.latest.observed_wallboxes = 6
    data.latest.reporting_wallboxes = 6
    await route.fulfill({ response, json: data })
  })
  await page.goto('/chargers')
  await expect(page.locator('.wallbox-map-row')).toHaveCount(8)
  await expect(page.locator('.wallbox-map-row').filter({ hasText: 'WB1' })).toHaveAttribute('aria-label', /12.50 kW/)
  await expect(page.locator('.wallbox-map-row.idle').filter({ hasText: 'WB2' })).toContainText('0.00 kW')
  await expect(page.locator('.wallbox-map-row.missing')).toHaveCount(2)
  await expect(page.locator('.wallbox-map-row.fault')).toHaveCount(1)
  await expect(page.locator('.wallbox-map-summary')).toContainText('32.30 kW')
  const chartBox = await page.locator('.wallbox-map-chart canvas').boundingBox()
  if (!chartBox) throw new Error('Expected a wallbox ECharts canvas')
  for (const [index, expected] of [[0, '12.50 kW'], [1, '0.00 kW'], [2, 'No data']] as const) {
    await page.mouse.move(chartBox.x + 50 + (chartBox.width - 66) * ((index + .5) / 8), chartBox.y + 150)
    await expect(page.locator('.viz-tooltip').last()).toContainText(expected)
  }
  await page.mouse.click(chartBox.x + 50 + (chartBox.width - 66) * .0625, chartBox.y + 150)
  await expect(page.getByRole('heading', { name: 'WB1 · power signature' })).toBeVisible()
})

test('null solar and EV readings stay visible as missing instead of zero', async ({ page }) => {
  await page.route('**/api/twin/live', async route => {
    const response = await route.fetch()
    const data = await response.json() as DemoStreamStatus
    if (!data.latest) throw new Error('Expected a live frame')
    data.latest.solar_kw = null
    data.latest.observed_charging_kw = null
    data.latest.observed_wallboxes = 0
    data.latest.reporting_wallboxes = 0
    data.latest.wallboxes = data.latest.wallboxes.map(box => ({ ...box, power_kw: null }))
    data.history = data.history.map(point => ({ ...point, solar_kw: null, observed_charging_kw: null }))
    await route.fulfill({ response, json: data })
  })
  await page.goto('/')
  await expect(page.locator('.metric-sparkline-empty')).toHaveCount(2)
  await expect(page.locator('.flow-viz-balance')).toContainText('No data')
  await page.goto('/solar')
  await expect(page.locator('.viz-stat').filter({ hasText: 'Energy' }).first()).toContainText('No data')
  await expect(page.locator('.viz-stat').filter({ hasText: 'Peak' }).first()).toContainText('No data')
  await expect(page.locator('.viz-stat').filter({ hasText: 'Generating' }).first()).toContainText('No data')
})


test('replay restarts cannot duplicate live chart tooltip rows', async ({ page }) => {
  await page.route('**/api/twin/live', async route => {
    const response = await route.fetch()
    const data = await response.json() as DemoStreamStatus
    data.history = [...data.history, ...data.history]
    await route.fulfill({ response, json: data })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Pause live presentation' }).click()
  const canvas = page.locator('.viz-panel').filter({ hasText: 'Power & storage profile' }).locator('canvas')
  await canvas.scrollIntoViewIfNeeded()
  const box = await canvas.boundingBox()
  if (!box) throw new Error('Expected a live time-series chart')
  await page.mouse.move(box.x + box.width * .65, box.y + box.height * .45)
  await expect(page.locator('.viz-tooltip-row')).toHaveCount(4)
})

test('assistant explains the graph from page evidence and streams markdown', async ({ page }) => {
  await page.route('**/api/assistant/stream', async route => {
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: [
        'event: tool\ndata: {"name":"get_graph_structure","status":"started"}\n\n',
        'event: tool\ndata: {"name":"get_graph_structure","status":"completed"}\n\n',
        'event: token\ndata: {"text":"**Solar** connects to the AC bus.\\n\\n"}\n\n',
        'event: token\ndata: {"text":"- Wind is modeled from ERA5."}\n\n',
        'event: done\ndata: {}\n\n',
      ].join(''),
    })
  })
  await page.goto('/graph')
  await page.getByRole('button', { name: 'Explain this graph' }).click()
  await expect(page.getByRole('dialog', { name: 'Twin Assistant' })).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Twin Assistant' }).getByText('Graph', { exact: true })).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Twin Assistant' }).getByText('Solar', { exact: true })).toBeVisible()
  await expect(page.getByText('Wind is modeled from ERA5.')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Twin Assistant' })).toHaveCount(0)
})

test('assistant panel resizes from its left edge and stays usable on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Ask the twin assistant' }).click()
  const drawer = page.getByRole('dialog', { name: 'Twin Assistant' })
  const handle = page.getByRole('separator', { name: 'Resize assistant panel' })
  const initial = await drawer.boundingBox()
  const grip = await handle.boundingBox()
  if (!initial || !grip) throw new Error('Expected a resizable assistant panel')
  expect(initial.width).toBeCloseTo(440, 0)
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(grip.x - 200, grip.y + grip.height / 2, { steps: 6 })
  await page.mouse.up()
  await expect(handle).toHaveAttribute('aria-valuenow', '640')
  expect((await drawer.boundingBox())?.width).toBeCloseTo(640, 0)
  await handle.focus()
  await page.keyboard.press('ArrowRight')
  await expect(handle).toHaveAttribute('aria-valuenow', '616')
  await page.keyboard.press('Home')
  await expect(handle).toHaveAttribute('aria-valuenow', '320')
  await page.keyboard.press('End')
  await expect(handle).toHaveAttribute('aria-valuenow', '640')
  await page.getByRole('button', { name: 'Close assistant panel' }).click()
  await page.getByRole('button', { name: 'Ask the twin assistant' }).click()
  expect((await drawer.boundingBox())?.width).toBeCloseTo(640, 0)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(handle).toBeHidden()
  expect((await drawer.boundingBox())?.width).toBeCloseTo(390, 0)
})
