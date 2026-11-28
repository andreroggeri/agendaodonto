// PROTOTYPE: synthetic stats. Deterministic per period, invented, never real Patient data.
export type PeriodKind = 'week' | 'month' | 'year'
export type Period = { kind: PeriodKind; offset: number } // offset 0 = current, -1 = previous ...

// Stats are "as of" the real date this prototype was built.
export const AS_OF = new Date(2026, 10, 28) // Sat 28 Nov 2026

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const DAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

export type Bucket = { label: string; attended: number; noShow: number; cancelled: number; total: number; future: boolean }
export type Stats = {
  title: string // "Novembro de 2026"
  note?: string // "até dia 28"
  prevName: string // "outubro", "a semana passada", "2025"
  prevPhrase: string // "em outubro", "na semana anterior", "em 2025"
  buckets: Bucket[]
  prevTotals: number[] // previous period's totals per bucket (for the paired bars)
  total: number
  attended: number
  noShow: number
  cancelled: number
  prev: { total: number; noShow: number; attendRate: number; newPatients: number; failed: number }
  reminders: { sent: number; skipped: number; failed: number }
  newPatients: number
  plans: { name: string; patients: number }[]
  isCurrent: boolean
}

function rng(seed: number) {
  let t = seed >>> 0
  return () => {
    t += 0x6d2b79f5
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r)
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

// One working day: about 8 Appointments, ~5% no-show, ~10% cancelled.
function day(r: () => number) {
  const total = 5 + Math.round(r() * 6)
  const noShow = r() < 0.35 ? 1 : 0
  const cancelled = r() < 0.55 ? 1 : 0
  return { total, noShow, cancelled, attended: total - noShow - cancelled }
}

function bucketOf(label: string, days: number, r: () => number, future = false): Bucket {
  const b = { label, attended: 0, noShow: 0, cancelled: 0, total: 0, future }
  if (future) return b
  for (let i = 0; i < days; i++) {
    const d = day(r)
    b.attended += d.attended; b.noShow += d.noShow; b.cancelled += d.cancelled; b.total += d.total
  }
  return b
}

function raw(p: Period) {
  const r = rng((p.kind === 'week' ? 1 : p.kind === 'month' ? 2 : 3) * 1000 + p.offset + 500)
  const cur = p.offset === 0
  if (p.kind === 'week') {
    const monday = new Date(AS_OF)
    monday.setDate(AS_OF.getDate() - ((AS_OF.getDay() + 6) % 7) + p.offset * 7)
    const sat = new Date(monday); sat.setDate(monday.getDate() + 5)
    const title = `${monday.getDate()} a ${sat.getDate()} de ${MONTHS[sat.getMonth()]}`
    // current week: Mon..Sat(AS_OF is Saturday) all done
    return { title, buckets: DAYS.map((d) => bucketOf(d, 1, r)), r }
  }
  if (p.kind === 'month') {
    const m = new Date(AS_OF.getFullYear(), AS_OF.getMonth() + p.offset, 1)
    const last = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate()
    const upTo = cur ? AS_OF.getDate() : last
    const ranges = [[1, 7], [8, 14], [15, 21], [22, 28], [29, last]].filter(([a]) => a <= last)
    const buckets = ranges.map(([a, b]) => {
      const work = Math.round(((Math.min(b, upTo) - a + 1) * 6) / 7)
      return bucketOf(`${a}–${b}`, Math.max(0, work), r, a > upTo)
    })
    return { title: `${cap(MONTHS[m.getMonth()])} de ${m.getFullYear()}`, note: cur ? `até dia ${upTo}` : undefined, buckets, r, monthIdx: m.getMonth() }
  }
  const y = AS_OF.getFullYear() + p.offset
  const buckets = MONTHS_SHORT.map((mo, i) => bucketOf(cap(mo), 22, r, cur && i > AS_OF.getMonth()))
  return { title: `${y}`, note: cur ? `até ${AS_OF.getDate()} de ${MONTHS[AS_OF.getMonth()]}` : undefined, buckets, r }
}

const sum = (bs: Bucket[], k: keyof Omit<Bucket, 'label' | 'future'>) => bs.reduce((s, b) => s + b[k], 0)
const PLANS = ['Amil Dental', 'OdontoPrev', 'Particular', 'SulAmérica', 'Bradesco Dental']
const SHARE = [0.38, 0.24, 0.21, 0.1, 0.07]

function totals(p: Period) {
  const x = raw(p)
  const total = sum(x.buckets, 'total')
  const noShow = sum(x.buckets, 'noShow')
  const attended = sum(x.buckets, 'attended')
  const cancelled = sum(x.buckets, 'cancelled')
  const reminders = { sent: total * 2 - Math.round(x.r() * 8), skipped: Math.round(x.r() * 7), failed: x.r() < 0.5 ? Math.round(x.r() * 3) : 0 }
  const newPatients = Math.max(1, Math.round(total * (0.06 + x.r() * 0.04)))
  return { x, total, noShow, attended, cancelled, reminders, newPatients, attendRate: attended / Math.max(1, attended + noShow) }
}

export function statsFor(p: Period): Stats {
  const c = totals(p)
  // Compare like with like: a period still in progress is compared with the same stretch of the previous one.
  const prevP = { ...p, offset: p.offset - 1 }
  const pv = totals(prevP)
  const isCurrent = p.offset === 0
  const prevTotals = pv.x.buckets.map((b) => b.total)
  let prevTotal = pv.total, prevNoShow = pv.noShow
  if (isCurrent && p.kind !== 'week') {
    const done = c.x.buckets.filter((b) => !b.future).length
    prevTotal = pv.x.buckets.slice(0, done).reduce((s, b) => s + b.total, 0)
    prevNoShow = pv.x.buckets.slice(0, done).reduce((s, b) => s + b.noShow, 0)
  }
  const prevMonth = 'monthIdx' in pv.x ? MONTHS[pv.x.monthIdx as number] : ''
  const prevName = p.kind === 'week' ? 'a semana anterior' : p.kind === 'month' ? prevMonth : `${AS_OF.getFullYear() + p.offset - 1}`
  const prevPhrase = p.kind === 'week' ? 'na semana anterior' : `em ${prevName}`
  const planTotal = Math.max(c.newPatients * 9, 40)
  return {
    title: c.x.title,
    note: 'note' in c.x ? c.x.note : undefined,
    prevName,
    prevPhrase,
    buckets: c.x.buckets,
    prevTotals,
    total: c.total,
    attended: c.attended,
    noShow: c.noShow,
    cancelled: c.cancelled,
    prev: { total: prevTotal, noShow: prevNoShow, attendRate: pv.attendRate, newPatients: pv.newPatients, failed: pv.reminders.failed },
    reminders: c.reminders,
    newPatients: c.newPatients,
    plans: PLANS.map((name, i) => ({ name, patients: Math.round(planTotal * SHARE[i]) })),
    isCurrent,
  }
}
