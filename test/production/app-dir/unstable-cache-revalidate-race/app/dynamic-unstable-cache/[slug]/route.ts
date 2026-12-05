import { getUnstableCacheValue } from '../../../lib/data'

export async function GET(
  _req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params
  const value = await getUnstableCacheValue(slug)
  return Response.json({ value })
}
