import { getUnstableCacheValue } from '../../../lib/data'

export function generateStaticParams() {
  return [{ slug: 'build' }]
}

export default async function StaticPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const value = await getUnstableCacheValue(`page-${slug}`)
  return <p id="value">{value}</p>
}
