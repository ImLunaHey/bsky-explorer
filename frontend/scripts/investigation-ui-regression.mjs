import assert from 'node:assert/strict'
import { resolve } from 'node:path'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--no-sandbox'],
})
const origin = process.env.TEST_ORIGIN || 'http://localhost:3000'
const fixture = {
  capacity: 28,
  windows: [0, 21600, 43200].map((start, i) => ({
    start,
    end: start + 21600,
    minutes: i === 1 ? 0 : 360,
    edges:
      i === 1
        ? []
        : ['ab', 'ac', 'cd', 'de', 'ef', 'fg', 'gh', 'hi'].map(([a, b]) => ({
            a: 'did:plc:' + a,
            b: 'did:plc:' + b,
            first: start + 10,
            last: start + 100,
            example: 'did:plc:target',
            kind: 'follow',
            count: 4,
          })),
  })),
}
try {
  for (const width of [1320, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 1000 } })
    page.setDefaultTimeout(15000)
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
      await page.route('**/api/networks', (r) => r.fulfill({ json: fixture }))
      await page.route('**/api/identities*', (r) => r.fulfill({ json: [] }))
      await page.route('**/api/investigations', (r) =>
        r.fulfill({ json: { regular: [], end: 64800 } }),
      )
    }
    async function inspect(label) {
      await page.waitForTimeout(250)
      if (process.env.CAPTURE)
        await page.screenshot({
          path: process.env.CAPTURE + '-' + width + '-' + label + '.png',
          fullPage: width < 500,
        })
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        label + ' overflow',
      )
    }
    await page.goto(origin + '/discover')
    await page.waitForURL(origin + '/')
    await page.locator('.detail').waitFor()
    await inspect('home')
    if (!process.env.LIVE_REPORT)
      await page
        .getByText('9 accounts returned together in 2 windows')
        .waitFor()
    await page.getByRole('button', { name: 'Largest networks' }).click()
    await page.locator('.network-canvas g').nth(1).click()
    await page.getByRole('button', { name: 'Trace links' }).first().click()
    await page.locator('.periods button').first().click()
    await page.getByRole('button', { name: 'Show all' }).click()
    await inspect('largest')
    await page.getByLabel('Activity type').selectOption('follow')
    await page.locator('.member-card').waitFor()
    await page.getByRole('button', { name: 'Regular timing' }).click()
    await page.getByText(/No consistent intervals|Example actions/).waitFor()
    await inspect('timing')
    await page.getByRole('link', { name: 'System info' }).click()
    await page.getByText('Service change · 24h').waitFor()
    await inspect('system')
    assert.deepEqual(errors, [])
    console.log('Passed at width', width)
    await page.close()
  }
} finally {
  await browser.close()
}
