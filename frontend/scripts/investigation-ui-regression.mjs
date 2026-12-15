import assert from 'node:assert/strict'
import { resolve } from 'node:path'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--no-sandbox'],
})
const origin = process.env.TEST_ORIGIN || 'http://localhost:3000'
const now = 1797212880
const people = ['one', 'two', 'three'].map((name) => 'did:plc:' + name)
const events = Array.from(
  { length: 40 },
  (_, i) => now * 1000 - 500000 + i * 10000,
)
const group = {
  members: people,
  kind: 'follow',
  targets: events.map((_, i) => 'did:plc:target' + i),
  times: events.map((t) => [t, t + 500, t + 1500]),
  median_spread_ms: 1500,
}
const fixture = {
  start: now - 21600,
  end: now,
  generated_at: now,
  samples: 50,
  groups: [group],
  regular: [
    {
      actor: people[0],
      times: events,
      kind: 'follow',
      median_ms: 10000,
      regular_percent: 100,
      distinct: 40,
    },
  ],
}
try {
  for (const width of [1320, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 940 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    if (process.env.LOCAL_DIST)
      await page.route(origin + '/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        if (path.startsWith('/api/'))
          return route.fulfill({ response: await route.fetch() })
        return route.fulfill({
          path: resolve(
            'dist',
            path.startsWith('/assets/') ? path.slice(1) : 'index.html',
          ),
        })
      })
    if (!process.env.LIVE_REPORT) {
      await page.route('**/api/investigations', (route) =>
        route.fulfill({ json: fixture }),
      )
      await page.route('**/api/identities*', (route) =>
        route.fulfill({ json: [] }),
      )
    }
    for (const path of ['/', '/networks', '/automation', '/system']) {
      await page.goto(origin + path)
      if (path === '/system') {
        await page.getByText('Service change · 24h').waitFor()
        assert.equal(await page.getByText('Daily growth').count(), 0)
      } else {
        await page.locator('.signal-detail').waitFor({ timeout: 20000 })
        if (path === '/') {
          await page.getByRole('slider').press('ArrowRight')
          await page.getByText(/^Target 2 \/ /).waitFor()
          await page.getByRole('button', { name: 'Graph', exact: true }).click()
          await page
            .getByRole('button', { name: 'Highlight account A' })
            .click()
          assert.equal(
            await page
              .locator('.map-node')
              .first()
              .getAttribute('aria-pressed'),
            'true',
          )
          await page
            .getByRole('button', { name: 'Timeline', exact: true })
            .click()
          if (!process.env.LIVE_REPORT) {
            await page
              .getByRole('button', { name: 'Reposts', exact: true })
              .click()
            await page.getByText(/No matching leads/).waitFor()
            await page.getByRole('button', { name: 'All activity' }).click()
          }
        }
        if (path === '/networks') {
          await page
            .getByRole('button', { name: 'Select target 2', exact: true })
            .click()
          await page.getByText(/^Target 2 \/ /).waitFor()
        }
        if (path === '/automation')
          await page.getByText(/Inspect .* intervals/).click()
        assert.ok(
          await page.locator('.signal-detail a[href*="accounts"]').count(),
        )
      }
      await page.waitForTimeout(400)
      if (process.env.CAPTURE)
        await page.screenshot({
          path:
            process.env.CAPTURE +
            '-' +
            width +
            '-' +
            (path.slice(1) || 'home') +
            '.png',
          fullPage: width < 500,
        })
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      console.log(path, width, overflow)
      assert.ok(overflow <= 1)
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
} finally {
  await browser.close()
}
