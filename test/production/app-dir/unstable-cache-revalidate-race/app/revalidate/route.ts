import { revalidateTag } from 'next/cache'

export async function POST(req: Request) {
  const { tag, mode } = (await req.json()) as {
    tag: string
    mode?: 'expire-0' | 'max'
  }
  revalidateTag(tag, mode === 'max' ? 'max' : { expire: 0 })
  return Response.json({ revalidated: true })
}
