import { unstable_cache } from 'next/cache'

export function getUnstableCacheValue(key: string) {
  const tag = `unstable-cache-revalidate-race:${key}`
  return unstable_cache(
    async () => {
      const response = await fetch(
        `${process.env.DATA_SERVICE_URL}/unstable-cache/${key}`,
        { cache: 'no-store' }
      )
      if (!response.ok) {
        throw new Error(`Unexpected status ${response.status}`)
      }
      return response.text()
    },
    ['unstable-cache-revalidate-race', key],
    {
      tags: [tag],
      revalidate: 3600,
    }
  )()
}

export async function getTaggedFetchValue(key: string) {
  const tag = `unstable-cache-revalidate-race:fetch:${key}`
  const response = await fetch(`${process.env.DATA_SERVICE_URL}/fetch/${key}`, {
    next: {
      tags: [tag],
      revalidate: 3600,
    },
  })
  if (!response.ok) {
    throw new Error(`Unexpected status ${response.status}`)
  }
  return response.text()
}
