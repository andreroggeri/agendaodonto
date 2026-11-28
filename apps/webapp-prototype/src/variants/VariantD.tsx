// PROTOTYPE variant D: "Sálvia, foco no dia".
// B's layout (top nav, today's list first, week calendar beside it) rebuilt with Mantine,
// the Sálvia theme and FullCalendar v7 (latest).
import { useState } from 'react'
import {
  Badge, Box, Button, Group, MantineProvider, Paper, SimpleGrid, Stack, Switch, Text, TextInput, Textarea,
  Title, UnstyledButton,
} from '@mantine/core'
import FullCalendar from '@fullcalendar/react'
import timeGridPlugin from '@fullcalendar/react/timegrid'
import interactionPlugin from '@fullcalendar/react/interaction'
import classicTheme from '@fullcalendar/react/themes/classic'
import ptBr from '@fullcalendar/react/locales/pt-br'
import { Check, Clock, MessageCircle, Phone, Plus, Search, X } from 'lucide-react'
import {
  APPOINTMENTS, DENTAL_PLANS, NAV, PATIENTS, REMINDER_RULES, STATUS_LABEL, TODAY,
  end, hhmm, patientOf, todays, type NavKey, type Status,
} from '../data'
import { STATUS, SURFACE, salviaTheme } from '../theme'

const card = { background: SURFACE.card, border: `1px solid ${SURFACE.border}` }

export default function VariantD() {
  const [nav, setNav] = useState<NavKey>('appointments')
  return (
    <MantineProvider theme={salviaTheme} forceColorScheme="light">
      <Box mih="100vh" bg={SURFACE.page} c={SURFACE.text}>
        <Box component="header" style={{ borderBottom: `1px solid ${SURFACE.border}`, position: 'sticky', top: 0, zIndex: 20, background: SURFACE.page }}>
          <Group maw={1400} mx="auto" px="lg" h={64} gap="xl">
            <Title order={3} c="salvia.7">Agenda Odonto</Title>
            <Group gap={4}>
              {NAV.map((n) => (
                <UnstyledButton key={n.key} onClick={() => setNav(n.key)} px="md" py={8}
                  style={{ borderRadius: 999, fontSize: 15, background: nav === n.key ? 'var(--mantine-color-salvia-6)' : undefined, color: nav === n.key ? '#fff' : undefined }}>
                  {n.label}
                </UnstyledButton>
              ))}
            </Group>
            <Group ml="auto" gap={6}><Box w={8} h={8} bg={STATUS.confirmed.solid} style={{ borderRadius: 99 }} /><Text fz="sm" c={SURFACE.muted}>WhatsApp conectado</Text></Group>
          </Group>
        </Box>
        <Box maw={1400} mx="auto" px="lg" py="lg">
          {nav === 'appointments' && <Appointments />}
          {nav === 'patients' && <Patients />}
          {nav === 'plans' && <Plans />}
          {nav === 'settings' && <Settings />}
          {nav === 'whatsapp' && <WhatsApp />}
        </Box>
      </Box>
    </MantineProvider>
  )
}

function StatusBadge({ s }: { s: Status }) {
  return <Badge radius="xl" variant="light" styles={{ root: { background: STATUS[s].bg, color: STATUS[s].fg, textTransform: 'none', fontWeight: 500 } }}>{STATUS_LABEL[s]}</Badge>
}

function Appointments() {
  const today = todays()
  const [status, setStatus] = useState<Record<string, Status>>(Object.fromEntries(APPOINTMENTS.map((a) => [a.id, a.status])))
  const next = today.find((a) => status[a.id] !== 'cancelled' && a.start.getHours() >= 11)
  return (
    <Box style={{ display: 'grid', gridTemplateColumns: '420px 1fr', gap: 24 }}>
      <Stack gap="sm">
        <Group justify="space-between" align="end">
          <div>
            <Text fz="xs" tt="uppercase" c={SURFACE.muted} style={{ letterSpacing: 1 }}>Hoje</Text>
            <Title order={1} fz={30}>{TODAY.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}</Title>
          </div>
          <Button radius="xl" leftSection={<Plus size={16} />}>Consulta</Button>
        </Group>
        {next && (
          <Paper p="md" radius="lg" bg="terracota.0" style={{ border: '1px solid var(--mantine-color-terracota-2)' }}>
            <Text fz="xs" tt="uppercase" c="terracota.7" style={{ letterSpacing: 1 }}>Próximo</Text>
            <Title order={2} fz={24} mt={2}>{patientOf(next).name}</Title>
            <Text c={SURFACE.muted}>{hhmm(next.start)} · {next.minutes} min · {patientOf(next).plan}</Text>
          </Paper>
        )}
        {today.map((a) => {
          const p = patientOf(a)
          const s = status[a.id]
          const set = (v: Status) => setStatus({ ...status, [a.id]: v })
          return (
            <Paper key={a.id} p="md" radius="lg" style={{ ...card, opacity: s === 'cancelled' ? 0.55 : 1 }}>
              <Group align="start" wrap="nowrap">
                <Box w={56} ta="right"><Text fw={600} fz="lg">{hhmm(a.start)}</Text><Text fz="xs" c={SURFACE.muted}>{a.minutes} min</Text></Box>
                <Box style={{ flex: 1, minWidth: 0 }}>
                  <Text fw={500} fz={17} truncate>{p.name}</Text>
                  <Group gap="md" fz="sm" c={SURFACE.muted}>
                    <Group gap={4}><Phone size={13} /><Text fz="sm" c={SURFACE.muted}>{p.phone.slice(-10)}</Text></Group>
                    <Group gap={4}><MessageCircle size={13} /><Text fz="sm" c={SURFACE.muted}>{a.reminders.filter((r) => r.state === 'sent').length}/{a.reminders.length} lembretes</Text></Group>
                  </Group>
                </Box>
                <StatusBadge s={s} />
              </Group>
              <Group gap="xs" mt="sm" pl={72}>
                <Button size="xs" radius="xl" variant="default" leftSection={<Check size={14} />} onClick={() => set('confirmed')}>Confirmar</Button>
                <Button size="xs" radius="xl" variant="default" leftSection={<Clock size={14} />} onClick={() => set('no-show')}>Faltou</Button>
                <Button size="xs" radius="xl" variant="default" leftSection={<X size={14} />} onClick={() => set('cancelled')}>Cancelar</Button>
              </Group>
            </Paper>
          )
        })}
      </Stack>
      <Paper p="sm" radius="lg" style={card} className="fc-salvia">
        <FullCalendar
          plugins={[timeGridPlugin, interactionPlugin, classicTheme]}
          initialView="timeGridWeek" initialDate={TODAY} locale={ptBr}
          headerToolbar={{ left: 'prev,next today', center: 'title', right: 'timeGridDay,timeGridWeek' }}
          slotMinTime="07:00:00" slotMaxTime="20:00:00" allDaySlot={false} hiddenDays={[0]} nowIndicator height="auto"
          events={APPOINTMENTS.map((a) => ({ id: a.id, title: patientOf(a).name, start: a.start, end: end(a), color: STATUS[status[a.id]].solid }))}
        />
      </Paper>
    </Box>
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
            <Box w={44} h={44} bg="salvia.1" c="salvia.8" style={{ borderRadius: 99, display: 'grid', placeItems: 'center', fontWeight: 600 }}>
              {p.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}
            </Box>
            <Box style={{ flex: 1 }}><Text fw={500}>{p.name}</Text><Text fz="sm" c={SURFACE.muted}>{p.phone} · {p.plan}</Text></Box>
            <Text fz="sm" c={SURFACE.muted}>última: {p.lastVisit}</Text>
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
          <SimpleGrid cols={2} spacing="lg">
            <Stack gap="xs">
              <Group justify="space-between"><Title order={3} fz={20}>{r.name}</Title><Switch defaultChecked={r.active} /></Group>
              <TextInput label="Quando" defaultValue={r.offset} />
              <Textarea label="Mensagem" defaultValue={r.text} autosize minRows={3} description="Use {paciente}, {data}, {hora}" />
            </Stack>
            <Box p="md" bg="salvia.0" style={{ borderRadius: 12 }}>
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
      <Group gap="xs"><Box w={10} h={10} bg={STATUS.confirmed.solid} style={{ borderRadius: 99 }} /><Title order={3} fz={20}>Conectado</Title></Group>
      <Text c={SURFACE.muted} mt="xs">Último lembrete enviado há 12 min. 6 na fila hoje.</Text>
      <Button mt="md" variant="default" radius="xl">Desconectar</Button>
    </Paper>
  )
}
