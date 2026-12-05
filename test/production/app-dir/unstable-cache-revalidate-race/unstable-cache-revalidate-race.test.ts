import { nextTestSetup } from 'e2e-utils'
import { retry } from 'next-test-utils'
import { load } from 'cheerio'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

describe('unstable-cache-revalidate-race', () => {
  let value = 'initial'
  let held: Promise<void> | undefined
  let onRequest: (() => void) | undefined

  // Respond with the value current at request arrival, optionally paused
  // while `held` is set so tests can deterministically interleave revalidation.
  const service = createServer(async (_req, res) => {
    const captured = value
    const gate = held
    held = undefined
    onRequest?.()
    await gate
    res.end(captured)
  })

  afterEach(() => {
    held = undefined
    onRequest = undefined
  })

  beforeAll(async () => {
    await new Promise<void>((resolve) =>
      service.listen(0, '127.0.0.1', resolve)
    )
  })

  afterAll(async () => {
    service.closeAllConnections?.()
    await new Promise<void>((resolve, reject) =>
      service.close((err) => (err ? reject(err) : resolve()))
    )
  })

  const { next } = nextTestSetup({
    files: __dirname,
    skipStart: true,
    env: {
      NEXT_PRIVATE_DEBUG_CACHE: '1',
    },
  })

  beforeAll(async () => {
    const { port } = service.address() as AddressInfo
    next.env.DATA_SERVICE_URL = `http://127.0.0.1:${port}`
    await next.start()
  })

  async function readDynamicUnstableCache(key: string) {
    const res = await next.fetch(`/dynamic-unstable-cache/${key}`)
    expect(res.status).toBe(200)
    return ((await res.json()) as { value: string }).value
  }

  async function readDynamicFetch(key: string) {
    const res = await next.fetch(`/dynamic-fetch/${key}`)
    expect(res.status).toBe(200)
    return ((await res.json()) as { value: string }).value
  }

  async function readStaticPage(slug: string) {
    const res = await next.fetch(`/static/${slug}`)
    expect(res.status).toBe(200)
    return load(await res.text())('#value').text()
  }

  async function revalidate(
    tag: string,
    mode: 'expire-0' | 'max' = 'expire-0'
  ) {
    const res = await next.fetch('/revalidate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tag, mode }),
    })
    expect(res.status).toBe(200)
    await res.json()
  }

  it('does not repopulate stale unstable_cache data from an in-flight miss after revalidateTag(..., { expire: 0 })', async () => {
    value = 'old'
    let release!: () => void
    held = new Promise((resolve) => (release = resolve))
    const requested = new Promise<void>((resolve) => (onRequest = resolve))

    const inFlight = readDynamicUnstableCache('miss')
    await requested
    onRequest = undefined

    value = 'new'
    await revalidate('unstable-cache-revalidate-race:miss', 'expire-0')

    const logStart = next.cliOutput.length
    release()
    held = undefined
    expect(await inFlight).toBe('old')

    await retry(async () => {
      expect(next.cliOutput.slice(logStart)).toContain('FileSystemCache:')
    })

    expect(await readDynamicUnstableCache('miss')).toBe('new')
    expect(await readDynamicUnstableCache('miss')).toBe('new')
  })

  it('does not repopulate stale static page or data cache when unstable_cache misses during revalidateTag(..., { expire: 0 })', async () => {
    value = 'old-page'
    let release!: () => void
    held = new Promise((resolve) => (release = resolve))
    const requested = new Promise<void>((resolve) => (onRequest = resolve))

    const inFlight = readStaticPage('in-flight')
    await requested
    onRequest = undefined

    value = 'new-page'
    await revalidate(
      'unstable-cache-revalidate-race:page-in-flight',
      'expire-0'
    )

    const logStart = next.cliOutput.length
    release()
    held = undefined
    expect(await inFlight).toBe('old-page')

    await retry(async () => {
      expect(next.cliOutput.slice(logStart)).toContain('static/in-flight')
    })

    // Check repeatedly after background pendingRevalidates flush so both the
    // page cache and data cache are exercised.
    expect(await readStaticPage('in-flight')).toBe('new-page')
    expect(await readStaticPage('in-flight')).toBe('new-page')
    expect(await readDynamicUnstableCache('page-in-flight')).toBe('new-page')
  })

  it('does not repopulate stale unstable_cache data from a background revalidation after revalidateTag(..., { expire: 0 })', async () => {
    value = 'v1'
    expect(await readDynamicUnstableCache('swr')).toBe('v1')

    // Mark entry stale-while-revalidate so the next request serves 'v1' and
    // triggers a background revalidation.
    value = 'v2-stale-race'
    await revalidate('unstable-cache-revalidate-race:swr', 'max')

    let release!: () => void
    held = new Promise((resolve) => (release = resolve))
    const requested = new Promise<void>((resolve) => (onRequest = resolve))

    expect(await readDynamicUnstableCache('swr')).toBe('v1')
    await requested
    onRequest = undefined

    value = 'v3-fresh'
    await revalidate('unstable-cache-revalidate-race:swr', 'expire-0')

    const logStart = next.cliOutput.length
    release()
    held = undefined

    await retry(async () => {
      expect(next.cliOutput.slice(logStart)).toContain('FileSystemCache:')
    })

    expect(await readDynamicUnstableCache('swr')).toBe('v3-fresh')
    expect(await readDynamicUnstableCache('swr')).toBe('v3-fresh')
  })

  it('does not repopulate stale fetch cache data after revalidateTag(..., { expire: 0 })', async () => {
    value = 'old-fetch'
    let release!: () => void
    held = new Promise((resolve) => (release = resolve))
    const requested = new Promise<void>((resolve) => (onRequest = resolve))

    const inFlight = readDynamicFetch('race')
    await requested
    onRequest = undefined

    value = 'new-fetch'
    await revalidate('unstable-cache-revalidate-race:fetch:race', 'expire-0')

    const logStart = next.cliOutput.length
    release()
    held = undefined
    expect(await inFlight).toBe('old-fetch')

    await retry(async () => {
      expect(next.cliOutput.slice(logStart)).toContain('FileSystemCache:')
    })

    expect(await readDynamicFetch('race')).toBe('new-fetch')
    expect(await readDynamicFetch('race')).toBe('new-fetch')
  })

  it('does not overwrite a fresher cached entry when a slow in-flight read completes after repopulation', async () => {
    value = 'stale-in-flight'
    let release!: () => void
    held = new Promise((resolve) => (release = resolve))
    const requested = new Promise<void>((resolve) => (onRequest = resolve))

    const slowRead = readDynamicUnstableCache('no-clobber')
    await requested
    onRequest = undefined

    // Populate the cache with a newer value via a separate request while `slowRead` is still in flight
    // (using 'max' so `tagsManifest.expired` is unset and the `lastModified` ordering guard is exercised).
    value = 'fresh-populated'
    await revalidate('unstable-cache-revalidate-race:no-clobber', 'max')
    expect(await readDynamicUnstableCache('no-clobber')).toBe('fresh-populated')

    // Let the older in-flight read finish; it must not clobber 'fresh-populated'.
    const logStart = next.cliOutput.length
    release()
    expect(await slowRead).toBe('stale-in-flight')

    await retry(async () => {
      expect(next.cliOutput.slice(logStart)).toContain(
        'FileSystemCache: skipping stale set'
      )
    })

    // Flip `value` to a sentinel so we know the fresh cache entry stayed intact as a cache HIT.
    value = 'unexpected-refetch'
    expect(await readDynamicUnstableCache('no-clobber')).toBe('fresh-populated')
  })

  it('marks an in-flight entry stale when revalidateTag(tag, "max") fires before it finishes', async () => {
    value = 'old-swr-miss'
    let release!: () => void
    held = new Promise((resolve) => (release = resolve))
    const requested = new Promise<void>((resolve) => (onRequest = resolve))

    const inFlight = readDynamicUnstableCache('swr-miss')
    await requested
    onRequest = undefined

    value = 'new-after-max'
    await revalidate('unstable-cache-revalidate-race:swr-miss', 'max')

    const logStart = next.cliOutput.length
    release()
    held = undefined
    expect(await inFlight).toBe('old-swr-miss')

    await retry(async () => {
      expect(next.cliOutput.slice(logStart)).toContain('FileSystemCache:')
    })

    // Because `lastModified` was stamped at read start (before `revalidateTag(..., 'max')`),
    // the stored entry is already stale and triggers background revalidation to 'new-after-max'.
    await retry(async () => {
      expect(await readDynamicUnstableCache('swr-miss')).toBe('new-after-max')
    })
  })
})
