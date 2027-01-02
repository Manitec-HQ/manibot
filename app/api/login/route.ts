import { NextResponse } from 'next/server'
import { AUTH_COOKIE, ownerPassword } from '@/lib/one-owner'

export async function POST(req: Request) {
  const { password } = await req.json()

  const gate = process.env.GATE_PASSWORD
  const owner = ownerPassword()
  const cookieValue = gate && password === gate ? gate : owner && password === owner ? owner : null

  if (cookieValue) {
    const res = NextResponse.json({ ok: true })
    res.cookies.set(AUTH_COOKIE, cookieValue, {
      httpOnly: true,
      secure: true,
      maxAge: 60 * 60 * 24 * 7 // 7 days
    })
    return res
  }

  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}
