// PROTOTYPE variant D: "Sálvia, foco no dia".
// B's layout (top nav, today's list first, week calendar beside it) rebuilt with Mantine.
// Phone (<=768px): bottom tab bar, week strip, day list or day timeline, floating + button.
// Uses the Sálvia tokens and FullCalendar v7. Estatísticas tab lives in ../stats.
import { useLayoutEffect, useState } from 'react'
import {
  ActionIcon, Badge, Box, Button, Group, MantineProvider, Paper, SegmentedControl, SimpleGrid, Stack, Switch, Text,
  TextInput, Textarea, Title, UnstyledButton,
} from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import FullCalendar from '@fullcalendar/react'
import timeGridPlugin from '@fullcalendar/react/timegrid'
import interactionPlugin from '@fullcalendar/react/interaction'
import classicTheme from '@fullcalendar/react/themes/classic'
import ptBr from '@fullcalendar/react/locales/pt-br'
import { BarChart3, BellRing, Calendar, Check, ChevronLeft, ChevronRight, Clock, MessageCircle, Phone, Plus, Search, ShieldPlus, Users, X } from 'lucide-react'
import {
  APPOINTMENTS, DENTAL_PLANS, NAV, PATIENTS, REMINDER_RULES, STATUS_LABEL, TODAY,
  end, hhmm, patientOf, type Appointment, type NavKey, type Status,
} from '../data'
import { STATUS, SURFACE, salviaTheme, cssVariablesResolver } from '../theme'
import Estatisticas from '../stats/Estatisticas'
import { color, fontSize, radius, shadow } from '../tokens'

const card = { background: SURFACE.card, border: `1px solid ${SURFACE.border}` }

type DNav = NavKey | 'stats'
const D_NAV: { key: DNav; label: string }[] = [...NAV, { key: 'stats', label: 'Estatísticas' }]
const NAV_ICON: Record<DNav, React.ReactNode> = {
  appointments: <Calendar size={22} />, patients: <Users size={22} />, plans: <ShieldPlus size={22} />,
  settings: <BellRing size={22} />, whatsapp: <MessageCircle size={22} />, stats: <BarChart3 size={22} />,
}
// Phone tab bar: WhatsApp moves to the status dot in the header, so five tabs fit.
const MOBILE_TABS = D_NAV.filter((n) => n.key !== 'whatsapp')
// Dev-only review captures: ?capture=static puts the tab bar at the page end, ?capture=end scrolls to the bottom.
const CAPTURE = new URLSearchParams(location.search).get('capture')
const useMobile = () => useMediaQuery('(max-width: 768px)') ?? false

export default function VariantD() {
  const [nav, setNav] = useState<DNav>(() => (new URLSearchParams(location.search).get('tab') as DNav) ?? 'appointments')
  const mobile = useMobile()
  useLayoutEffect(() => { if (CAPTURE === 'end') window.scrollTo(0, document.documentElement.scrollHeight) })
  return (
    <MantineProvider theme={salviaTheme} cssVariablesResolver={cssVariablesResolver} forceColorScheme="light">
      <Box mih="100vh" bg={SURFACE.page} c={SURFACE.text} pb={mobile && CAPTURE !== 'static' ? 80 : 0}>
        <Box component="header" style={{ borderBottom: `1px solid ${SURFACE.border}`, position: 'sticky', top: 0, zIndex: 20, background: SURFACE.page }}>
          <Group maw={1400} mx="auto" px={mobile ? 'md' : 'lg'} h={mobile ? 52 : 64} gap="xl">
            <Title order={3} fz={mobile ? 19 : 20} c="salvia.7">{mobile ? 'Dra. Luana Doretto' : 'Dra. Luana Elisa Doretto Campos'}</Title>
            {!mobile && (
              <Group gap={4}>
                {D_NAV.filter((n) => n.key !== 'whatsapp').map((n) => (
                  <UnstyledButton key={n.key} onClick={() => setNav(n.key)} px="md" py={8}
                    style={{ borderRadius: radius.pill, fontSize: fontSize.sm, fontWeight: 500, background: nav === n.key ? 'var(--mantine-color-salvia-6)' : undefined, color: nav === n.key ? color.onPrimary : undefined }}>
                    {n.label}
                  </UnstyledButton>
                ))}
              </Group>
            )}
            <UnstyledButton ml="auto" onClick={() => setNav('whatsapp')} aria-label="WhatsApp conectado" px="sm" py={8} style={{ borderRadius: radius.pill, background: nav === 'whatsapp' ? 'var(--mantine-color-salvia-1)' : undefined }}>
              <Group gap={6} wrap="nowrap"><Box w={8} h={8} bg={STATUS.confirmed.solid} style={{ borderRadius: radius.pill }} /><Text fz="sm" c={SURFACE.muted}>{mobile ? 'WhatsApp' : 'WhatsApp conectado'}</Text></Group>
            </UnstyledButton>
          </Group>
        </Box>
        <Box maw={1400} mx="auto" px={mobile ? 'sm' : 'lg'} py={mobile ? 'sm' : 'lg'}>
          {nav === 'appointments' && <Appointments />}
          {nav === 'patients' && <Patients />}
          {nav === 'plans' && <Plans />}
          {nav === 'settings' && <Settings />}
          {nav === 'whatsapp' && <WhatsApp />}
          {nav === 'stats' && <Estatisticas />}
        </Box>
        {mobile && (
          <Group component="nav" grow gap={0} h={68} pb={6}
            style={{ position: CAPTURE === 'static' ? 'static' : 'fixed', bottom: 0, left: 0, right: 0, zIndex: 30, background: SURFACE.card, borderTop: `1px solid ${SURFACE.border}` }}>
            {MOBILE_TABS.map((n) => (
              <UnstyledButton key={n.key} onClick={() => setNav(n.key)} ta="center" c={nav === n.key ? 'salvia.7' : SURFACE.muted}>
                <Stack gap={2} align="center">
                  <Box px={14} py={3} style={{ borderRadius: radius.pill, background: nav === n.key ? 'var(--mantine-color-salvia-1)' : undefined }}>{NAV_ICON[n.key]}</Box>
                  <Text fz={fontSize.xs} fw={nav === n.key ? 600 : 400}>{n.label}</Text>
                </Stack>
              </UnstyledButton>
            ))}
          </Group>
        )}
      </Box>
    </MantineProvider>
  )
}

function StatusBadge({ s }: { s: Status }) {
  return <Badge radius="xl" variant="light" styles={{ root: { background: STATUS[s].bg, color: STATUS[s].fg, textTransform: 'none', fontWeight: 500 } }}>{STATUS_LABEL[s]}</Badge>
}

const sameDay = (x: Date, y: Date) => x.toDateString() === y.toDateString()
const dayOf = (d: Date) => APPOINTMENTS.filter((a) => sameDay(a.start, d)).sort((x, y) => +x.start - +y.start)

function Appointments() {
  const mobile = useMobile()
  const [status, setStatus] = useState<Record<string, Status>>(Object.fromEntries(APPOINTMENTS.map((a) => [a.id, a.status])))
  const [day, setDay] = useState(TODAY)
  const [mode, setMode] = useState<'lista' | 'dia'>('lista')
  const set = (id: string, v: Status) => setStatus({ ...status, [id]: v })
  const list = dayOf(day)
  const isToday = sameDay(day, TODAY)
  const next = isToday ? list.find((a) => status[a.id] !== 'cancelled' && a.start.getHours() >= 11) : undefined
  const events = APPOINTMENTS.map((a) => ({ id: a.id, title: patientOf(a).name, start: a.start, end: end(a), color: STATUS[status[a.id]].solid }))

  const cards = (
    <Stack gap="sm">
      {next && (
        <Paper p="md" radius="lg" bg="terracota.0" style={{ border: '1px solid var(--mantine-color-terracota-2)' }}>
          <Title order={2} fz={mobile ? 20 : 24}>{patientOf(next).name}</Title>
          <Text mt={2}><Text span fw={500} c="terracota.7">Próximo paciente, às {hhmm(next.start)}</Text><Text span c={SURFACE.muted}> · {next.minutes} min · {patientOf(next).plan}</Text></Text>
        </Paper>
      )}
      {list.length === 0 && <Text c={SURFACE.muted} ta="center" py="xl">Nenhuma consulta neste dia.</Text>}
      {list.map((a) => <AppointmentCard key={a.id} a={a} s={status[a.id]} onSet={(v) => set(a.id, v)} mobile={mobile} />)}
    </Stack>
  )

  if (mobile) {
    return (
      <Stack gap="sm">
        <WeekStrip day={day} onPick={setDay} />
        <Group justify="space-between">
          <Text fw={500}>{(isToday ? 'Hoje, ' : '') + day.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'short' }).replace(/^./, (c) => (isToday ? c : c.toUpperCase()))}</Text>
          <SegmentedControl size="xs" radius="xl" value={mode} onChange={(v) => setMode(v as 'lista' | 'dia')} data={[{ value: 'lista', label: 'Lista' }, { value: 'dia', label: 'Horários' }]} />
        </Group>
        {mode === 'lista' ? cards : (
          <Paper p={6} radius="lg" style={card}>
            <FullCalendar key={day.toISOString()} plugins={[timeGridPlugin, interactionPlugin, classicTheme]}
              initialView="timeGridDay" initialDate={day} locale={ptBr} headerToolbar={false} dayHeaders={false}
              slotMinTime="07:00:00" slotMaxTime="20:00:00" allDaySlot={false} nowIndicator height="auto" events={events} />
          </Paper>
        )}
        <ActionIcon size={56} radius="xl" color="terracota" variant="filled" aria-label="Nova consulta"
          style={{ position: 'fixed', right: 16, bottom: 84, zIndex: 25, boxShadow: shadow.float }}>
          <Plus size={26} />
        </ActionIcon>
      </Stack>
    )
  }

  return (
    <Box style={{ display: 'grid', gridTemplateColumns: '420px 1fr', gap: 24 }}>
      <Stack gap="sm">
        <Group justify="space-between" align="end">
          <div>
            <Title order={1}>Hoje</Title>
            <Text c={SURFACE.muted}>{TODAY.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}</Text>
          </div>
          <Button radius="xl" leftSection={<Plus size={16} />}>Consulta</Button>
        </Group>
        {cards}
      </Stack>
      <Paper p="sm" radius="lg" style={card}>
        <FullCalendar
          plugins={[timeGridPlugin, interactionPlugin, classicTheme]}
          initialView="timeGridWeek" initialDate={TODAY} locale={ptBr}
          headerToolbar={{ left: 'prev,next today', center: 'title', right: 'timeGridDay,timeGridWeek' }}
          slotMinTime="07:00:00" slotMaxTime="20:00:00" allDaySlot={false} hiddenDays={[0]} nowIndicator height="auto"
          events={events}
        />
      </Paper>
    </Box>
  )
}

function WeekStrip({ day, onPick }: { day: Date; onPick: (d: Date) => void }) {
  const monday = new Date(day)
  monday.setDate(day.getDate() - ((day.getDay() + 6) % 7))
  const days = Array.from({ length: 6 }, (_, i) => { const d = new Date(monday); d.setDate(monday.getDate() + i); return d })
  const shift = (n: number) => { const d = new Date(day); d.setDate(d.getDate() + n); onPick(d) }
  return (
    <Group gap={4} wrap="nowrap">
      <ActionIcon variant="subtle" color="gray" onClick={() => shift(-7)} aria-label="Semana anterior"><ChevronLeft size={18} /></ActionIcon>
      {days.map((d) => {
        const on = sameDay(d, day)
        const count = dayOf(d).length
        return (
          <UnstyledButton key={d.toISOString()} onClick={() => onPick(d)} style={{ flex: 1, borderRadius: radius.md, padding: '6px 0', textAlign: 'center',
            background: on ? 'var(--mantine-color-salvia-6)' : SURFACE.card, color: on ? color.onPrimary : undefined, border: `1px solid ${on ? 'transparent' : SURFACE.border}` }}>
            <Text fz={fontSize.xs} tt="capitalize" c={on ? color.onPrimary : SURFACE.muted}>{d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')}</Text>
            <Text fw={600} fz={17} c={sameDay(d, TODAY) && !on ? 'terracota.6' : undefined}>{d.getDate()}</Text>
            <Text fz={fontSize.xs} c={on ? color.onPrimary : SURFACE.muted}>{count ? `${count}` : '–'}</Text>
          </UnstyledButton>
        )
      })}
      <ActionIcon variant="subtle" color="gray" onClick={() => shift(7)} aria-label="Próxima semana"><ChevronRight size={18} /></ActionIcon>
    </Group>
  )
}

function AppointmentCard({ a, s, onSet, mobile }: { a: Appointment; s: Status; onSet: (v: Status) => void; mobile: boolean }) {
  const p = patientOf(a)
  return (
    <Paper p={mobile ? 'sm' : 'md'} radius="lg" style={{ ...card, opacity: s === 'cancelled' ? 0.55 : 1 }}>
      <Group align="start" wrap="nowrap" gap={mobile ? 'sm' : 'md'}>
        <Box w={mobile ? 46 : 56} ta="right"><Text fw={600} fz={mobile ? 'md' : 'lg'}>{hhmm(a.start)}</Text><Text fz="xs" c={SURFACE.muted}>{a.minutes} min</Text></Box>
        <Box style={{ flex: 1, minWidth: 0 }}>
          <Group justify="space-between" wrap="nowrap" gap="xs">
            <Text fw={500} fz={mobile ? 16 : 17} truncate>{p.name}</Text>
            <StatusBadge s={s} />
          </Group>
          <Group gap="md">
            {!mobile && <Group gap={4}><Phone size={13} /><Text fz="sm" c={SURFACE.muted}>{p.phone.slice(-10)}</Text></Group>}
            {mobile && <Text fz="sm" c={SURFACE.muted}>{p.plan}</Text>}
            <Group gap={4}><MessageCircle size={13} color={SURFACE.muted} /><Text fz="sm" c={SURFACE.muted}>{a.reminders.filter((r) => r.state === 'sent').length}/{a.reminders.length}{mobile ? '' : ' lembretes'}</Text></Group>
          </Group>
        </Box>
      </Group>
      <Group gap="xs" mt="sm" pl={mobile ? 0 : 72} grow={mobile}>
        <Button size="xs" radius="xl" variant="default" leftSection={mobile ? undefined : <Check size={14} />} onClick={() => onSet('confirmed')}>Confirmar</Button>
        <Button size="xs" radius="xl" variant="default" leftSection={mobile ? undefined : <Clock size={14} />} onClick={() => onSet('no-show')}>Faltou</Button>
        <Button size="xs" radius="xl" variant="default" leftSection={mobile ? undefined : <X size={14} />} onClick={() => onSet('cancelled')}>Cancelar</Button>
      </Group>
      {mobile && (
        <Group gap="xs" mt="xs" grow>
          <Button size="sm" radius="xl" variant="light" leftSection={<Phone size={14} />} component="a" href={`tel:${p.phone.replace(/\D/g, '')}`}>Ligar</Button>
          <Button size="sm" radius="xl" variant="light" leftSection={<MessageCircle size={14} />}>WhatsApp</Button>
        </Group>
      )}
    </Paper>
  )
}

function Patients() {
  const [q, setQ] = useState('')
  const list = PATIENTS.filter((p) => (p.name + p.phone).toLowerCase().includes(q.toLowerCase()))
  return (
    <Stack maw={760}>
      <TextInput size="lg" radius="lg" leftSection={<Search size={18} />} placeholder="Buscar paciente…" value={q} onChange={(e) => setQ(e.currentTarget.value)} />
      <Paper radius="lg" style={card}>
        {list.map((p, i) => (
          <Group key={p.id} px="lg" py="md" style={{ borderTop: i ? `1px solid ${SURFACE.border}` : undefined }}>
            <Box w={44} h={44} bg="salvia.1" c="salvia.8" style={{ borderRadius: radius.pill, display: 'grid', placeItems: 'center', fontWeight: 600 }}>
              {p.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}
            </Box>
            <Box style={{ flex: 1 }}><Text fw={500}>{p.name}</Text><Text fz="sm" c={SURFACE.muted}>{p.phone} · {p.plan}</Text></Box>
            <Text fz="sm" c={SURFACE.muted} visibleFrom="sm">última: {p.lastVisit}</Text>
          </Group>
        ))}
      </Paper>
    </Stack>
  )
}

function Plans() {
  return (
    <Stack maw={560}>
      <Title order={1} fz={30}>Convênios</Title>
      <Group gap="xs">
        {DENTAL_PLANS.map((d) => <Badge key={d} size="xl" radius="xl" variant="outline" color="salvia" styles={{ root: { textTransform: 'none', fontWeight: 400 } }}>{d}</Badge>)}
        <Button variant="subtle" radius="xl">+ adicionar</Button>
      </Group>
    </Stack>
  )
}

function Settings() {
  return (
    <Stack maw={860}>
      <div><Title order={1} fz={30}>Lembretes</Title><Text c={SURFACE.muted}>Mensagens enviadas pelo WhatsApp antes de cada consulta.</Text></div>
      {REMINDER_RULES.map((r) => (
        <Paper key={r.id} p="lg" radius="lg" style={card}>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="lg">
            <Stack gap="xs">
              <Group justify="space-between"><Title order={3} fz={20}>{r.name}</Title><Switch defaultChecked={r.active} /></Group>
              <TextInput label="Quando" defaultValue={r.offset} />
              <Textarea label="Mensagem" defaultValue={r.text} autosize minRows={3} description="Use {paciente}, {data}, {hora}" />
            </Stack>
            <Box p="md" bg="salvia.0" style={{ borderRadius: radius.md }}>
              <Text fz="xs" c={SURFACE.muted} mb={6}>Prévia</Text>
              <Paper p="sm" radius="md" shadow="xs">{r.text.replace('{paciente}', 'Mariana').replace('{data}', '02/12').replace('{hora}', '14:00')}</Paper>
            </Box>
          </SimpleGrid>
        </Paper>
      ))}
      <Group><Button variant="default" radius="xl">+ Nova regra</Button><Button radius="xl">Revisar e aplicar</Button></Group>
    </Stack>
  )
}

function WhatsApp() {
  return (
    <Paper maw={460} p="lg" radius="lg" style={card}>
      <Group gap="xs"><Box w={10} h={10} bg={STATUS.confirmed.solid} style={{ borderRadius: radius.pill }} /><Title order={3} fz={20}>Conectado</Title></Group>
      <Text c={SURFACE.muted} mt="xs">Último lembrete enviado há 12 min. 6 na fila hoje.</Text>
      <Button mt="md" variant="default" radius="xl">Desconectar</Button>
    </Paper>
  )
}
