// PROTOTYPE variant B: "Foco no dia".
// Plain Tailwind (shadcn-style, no component kit), top navigation, big touch targets for a tablet.
// Appointments screen leads with today's list; the week calendar (Schedule-X) sits beside it.
import { useState } from 'react'
import { Temporal } from 'temporal-polyfill'
import { ScheduleXCalendar, useCalendarApp } from '@schedule-x/react'
import { createViewDay, createViewWeek } from '@schedule-x/calendar'
import { Check, Clock, MessageCircle, Phone, Plus, Search, X } from 'lucide-react'
import {
  APPOINTMENTS, DENTAL_PLANS, NAV, PATIENTS, REMINDER_RULES, STATUS_COLOR, STATUS_LABEL, TODAY,
  end, hhmm, patientOf, todays, type NavKey, type Status,
} from '../data'

const TZ = 'America/Sao_Paulo'
const zdt = (d: Date) => Temporal.Instant.fromEpochMilliseconds(d.getTime()).toZonedDateTimeISO(TZ)
const cal = (s: Status) => ({
  colorName: s,
  lightColors: { main: STATUS_COLOR[s], container: STATUS_COLOR[s] + '66', onContainer: '#1c1917' },
})

export default function VariantB() {
  const [nav, setNav] = useState<NavKey>('appointments')
  return (
    <div className="min-h-full bg-stone-50 text-stone-900 font-sans">
      <header className="sticky top-0 z-20 bg-white/90 backdrop-blur border-b border-stone-200">
        <div className="mx-auto max-w-[1400px] flex items-center gap-6 px-6 h-16">
          <div className="font-semibold text-lg tracking-tight">agenda<span className="text-rose-500">odonto</span></div>
          <nav className="flex gap-1">
            {NAV.map((n) => (
              <button key={n.key} onClick={() => setNav(n.key)}
                className={`px-4 py-2 rounded-full text-[15px] ${nav === n.key ? 'bg-stone-900 text-white' : 'hover:bg-stone-100'}`}>
                {n.label}
              </button>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2 text-sm text-stone-500">
            <span className="h-2 w-2 rounded-full bg-emerald-500" /> WhatsApp ok
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-[1400px] px-6 py-6">
        {nav === 'appointments' && <Appointments />}
        {nav === 'patients' && <Patients />}
        {nav === 'plans' && <Plans />}
        {nav === 'settings' && <Settings />}
        {nav === 'whatsapp' && <WhatsApp />}
      </main>
    </div>
  )
}

function Appointments() {
  const today = todays()
  const [status, setStatus] = useState<Record<string, Status>>(Object.fromEntries(today.map((a) => [a.id, a.status])))
  const calendar = useCalendarApp({
    views: [createViewWeek(), createViewDay()],
    locale: 'pt-BR',
    timezone: TZ,
    selectedDate: Temporal.PlainDate.from('2026-12-01'),
    dayBoundaries: { start: '07:00', end: '20:00' },
    weekOptions: { gridHeight: 700, nDays: 6 },
    calendars: Object.fromEntries((Object.keys(STATUS_COLOR) as Status[]).map((s) => [s, cal(s)])),
    events: APPOINTMENTS.map((a) => ({
      id: a.id, title: patientOf(a).name, start: zdt(a.start), end: zdt(end(a)), calendarId: a.status,
    })),
  })
  const next = today.find((a) => status[a.id] !== 'cancelled' && a.start.getHours() >= 11)
  return (
    <div className="grid grid-cols-[420px_1fr] gap-6">
      <section>
        <div className="flex items-baseline justify-between mb-4">
          <div>
            <div className="text-sm uppercase tracking-wide text-stone-500">Hoje</div>
            <h1 className="text-3xl font-semibold">{TODAY.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}</h1>
          </div>
          <button className="flex items-center gap-1 rounded-full bg-rose-500 text-white px-4 py-2.5 font-medium"><Plus size={18} />Consulta</button>
        </div>
        {next && (
          <div className="rounded-2xl bg-stone-900 text-white p-5 mb-4">
            <div className="text-xs uppercase tracking-wide text-stone-400">Próximo</div>
            <div className="text-2xl font-semibold mt-1">{patientOf(next).name}</div>
            <div className="text-stone-300 mt-1">{hhmm(next.start)} · {next.minutes} min · {patientOf(next).plan}</div>
          </div>
        )}
        <ol className="space-y-2">
          {today.map((a) => {
            const p = patientOf(a)
            const s = status[a.id]
            return (
              <li key={a.id} className={`rounded-2xl bg-white border border-stone-200 p-4 ${s === 'cancelled' ? 'opacity-50' : ''}`}>
                <div className="flex items-start gap-4">
                  <div className="text-right w-14 shrink-0">
                    <div className="text-lg font-semibold">{hhmm(a.start)}</div>
                    <div className="text-xs text-stone-500">{a.minutes} min</div>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-medium text-[17px] truncate">{p.name}</div>
                    <div className="flex items-center gap-3 text-sm text-stone-500 mt-0.5">
                      <span className="flex items-center gap-1"><Phone size={13} />{p.phone.slice(-10)}</span>
                      <span className="flex items-center gap-1"><MessageCircle size={13} />
                        {a.reminders.filter((r) => r.state === 'sent').length}/{a.reminders.length} lembretes
                      </span>
                    </div>
                  </div>
                  <span className="text-xs font-medium rounded-full px-2.5 py-1" style={{ background: STATUS_COLOR[s] + '22', color: STATUS_COLOR[s] }}>
                    {STATUS_LABEL[s]}
                  </span>
                </div>
                <div className="flex gap-2 mt-3 pl-[72px]">
                  <Action onClick={() => setStatus({ ...status, [a.id]: 'confirmed' })} icon={<Check size={16} />} label="Confirmar" />
                  <Action onClick={() => setStatus({ ...status, [a.id]: 'no-show' })} icon={<Clock size={16} />} label="Faltou" />
                  <Action onClick={() => setStatus({ ...status, [a.id]: 'cancelled' })} icon={<X size={16} />} label="Cancelar" />
                </div>
              </li>
            )
          })}
        </ol>
      </section>
      <section className="rounded-2xl bg-white border border-stone-200 p-3 overflow-hidden">
        <ScheduleXCalendar calendarApp={calendar} />
      </section>
    </div>
  )
}

function Action({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex items-center gap-1.5 rounded-full border border-stone-200 px-3.5 py-2 text-sm hover:bg-stone-100 active:bg-stone-200">
      {icon}{label}
    </button>
  )
}

function Patients() {
  const [q, setQ] = useState('')
  const list = PATIENTS.filter((p) => (p.name + p.phone).toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="max-w-3xl">
      <div className="relative mb-6">
        <Search className="absolute left-5 top-1/2 -translate-y-1/2 text-stone-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar paciente…"
          className="w-full rounded-2xl border border-stone-200 bg-white pl-14 pr-4 py-4 text-lg outline-none focus:ring-2 ring-rose-300" />
      </div>
      <ul className="divide-y divide-stone-200 rounded-2xl bg-white border border-stone-200">
        {list.map((p) => (
          <li key={p.id} className="flex items-center gap-4 px-5 py-4 hover:bg-stone-50">
            <div className="h-11 w-11 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center font-semibold">
              {p.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}
            </div>
            <div className="flex-1">
              <div className="font-medium">{p.name}</div>
              <div className="text-sm text-stone-500">{p.phone} · {p.plan}</div>
            </div>
            <div className="text-sm text-stone-500">última: {p.lastVisit}</div>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Plans() {
  return (
    <div className="max-w-xl">
      <h1 className="text-3xl font-semibold mb-6">Convênios</h1>
      <div className="flex flex-wrap gap-2">
        {DENTAL_PLANS.map((d) => <span key={d} className="rounded-full bg-white border border-stone-200 px-4 py-2">{d}</span>)}
        <button className="rounded-full border border-dashed border-stone-400 px-4 py-2 text-stone-500">+ adicionar</button>
      </div>
    </div>
  )
}

function Settings() {
  return (
    <div className="max-w-3xl">
      <h1 className="text-3xl font-semibold">Lembretes</h1>
      <p className="text-stone-500 mt-1 mb-6">Mensagens enviadas pelo WhatsApp antes de cada consulta.</p>
      <div className="space-y-4">
        {REMINDER_RULES.map((r) => (
          <div key={r.id} className="rounded-2xl bg-white border border-stone-200 p-5 grid grid-cols-[1fr_280px] gap-6">
            <div>
              <div className="text-sm text-stone-500">{r.offset}</div>
              <textarea defaultValue={r.text} rows={3} className="mt-2 w-full rounded-xl border border-stone-200 p-3 outline-none focus:ring-2 ring-rose-300" />
            </div>
            <div className="rounded-xl bg-emerald-50 p-3 text-sm">
              <div className="text-xs text-stone-500 mb-1">Prévia</div>
              <div className="rounded-lg bg-white shadow-sm p-2.5">{r.text.replace('{paciente}', 'Mariana').replace('{data}', '02/12').replace('{hora}', '14:00')}</div>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-6 flex gap-2">
        <button className="rounded-full border border-stone-300 px-5 py-2.5">+ Nova regra</button>
        <button className="rounded-full bg-stone-900 text-white px-5 py-2.5">Revisar e aplicar</button>
      </div>
    </div>
  )
}

function WhatsApp() {
  return (
    <div className="max-w-md rounded-2xl bg-white border border-stone-200 p-6">
      <div className="flex items-center gap-2"><span className="h-3 w-3 rounded-full bg-emerald-500" /><span className="font-semibold text-lg">Conectado</span></div>
      <p className="text-stone-500 mt-2">Último lembrete enviado há 12 min. 6 na fila hoje.</p>
      <button className="mt-4 rounded-full border border-stone-300 px-5 py-2.5">Desconectar</button>
    </div>
  )
}
