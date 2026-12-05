import { getTaggedFetchValue } from '../../../lib/data'

export async function GET(
  _req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params
  const value = await getTaggedFetchValue(slug)
  return Response.json({ value })
}
