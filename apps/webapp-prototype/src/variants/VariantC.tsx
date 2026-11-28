// PROTOTYPE variant C: "Compacto".
// Mantine (dark), narrow icon rail, global patient search in the header,
// react-big-calendar week view with a fixed Patient panel on the right (no drawer, no popups).
import { useState } from 'react'
import {
  ActionIcon, Badge, Box, Button, Group, Kbd, MantineProvider, Paper, ScrollArea, Stack, Table,
  Text, TextInput, Textarea, Title, Tooltip, createTheme,
} from '@mantine/core'
import { Calendar as RBC, dateFnsLocalizer, Views, type View } from 'react-big-calendar'
import { format, getDay, parse, startOfWeek } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { Calendar, CalendarCog, MessageCircle, Search, ShieldPlus, Users } from 'lucide-react'
import {
  APPOINTMENTS, DENTAL_PLANS, NAV, PATIENTS, REMINDER_RULES, STATUS_COLOR, STATUS_LABEL, TODAY,
  end, hhmm, patientOf, type Appointment, type NavKey,
} from '../data'

const theme = createTheme({ primaryColor: 'indigo', fontFamily: 'system-ui, sans-serif', defaultRadius: 'sm', fontSizes: { md: '14px' } })
const localizer = dateFnsLocalizer({ format, parse, startOfWeek: (d: Date) => startOfWeek(d, { weekStartsOn: 1 }), getDay, locales: { 'pt-BR': ptBR } })
const ICONS: Record<NavKey, React.ReactNode> = {
  appointments: <Calendar size={20} />, patients: <Users size={20} />, plans: <ShieldPlus size={20} />,
  settings: <CalendarCog size={20} />, whatsapp: <MessageCircle size={20} />,
}

export default function VariantC() {
  const [nav, setNav] = useState<NavKey>('appointments')
  return (
    <MantineProvider theme={theme} forceColorScheme="dark">
      <Box style={{ display: 'grid', gridTemplateColumns: '64px 1fr', height: '100vh' }} bg="dark.8" c="gray.2">
        <Stack align="center" gap="xs" py="md" bg="dark.9" style={{ borderRight: '1px solid var(--mantine-color-dark-5)' }}>
          <Text fz={22} mb="md">🦷</Text>
          {NAV.map((n) => (
            <Tooltip key={n.key} label={n.label} position="right">
              <ActionIcon size={44} variant={nav === n.key ? 'filled' : 'subtle'} color={nav === n.key ? 'indigo' : 'gray'} onClick={() => setNav(n.key)}>
                {ICONS[n.key]}
              </ActionIcon>
            </Tooltip>
          ))}
        </Stack>
        <Stack gap={0} style={{ minHeight: 0 }}>
          <Group px="md" h={52} style={{ borderBottom: '1px solid var(--mantine-color-dark-5)' }} justify="space-between">
            <Text fw={600}>{NAV.find((n) => n.key === nav)!.label}</Text>
            <TextInput w={420} size="sm" leftSection={<Search size={14} />} rightSection={<Kbd size="xs">/</Kbd>} placeholder="Buscar paciente, telefone, convênio…" />
            <Badge color="green" variant="dot">WhatsApp</Badge>
          </Group>
          <Box style={{ flex: 1, minHeight: 0 }}>
            {nav === 'appointments' && <Appointments />}
            {nav === 'patients' && <Patients />}
            {nav === 'plans' && <Plans />}
            {nav === 'settings' && <Settings />}
            {nav === 'whatsapp' && <WhatsApp />}
          </Box>
        </Stack>
      </Box>
    </MantineProvider>
  )
}

function Appointments() {
  const [view, setView] = useState<View>(Views.WEEK)
  const [date, setDate] = useState(TODAY)
  const [sel, setSel] = useState<Appointment>(APPOINTMENTS.find((a) => a.id === 'a6')!)
  return (
    <Box style={{ display: 'grid', gridTemplateColumns: '1fr 340px', height: '100%' }}>
      <Box p="sm" className="rbc-dark" style={{ minHeight: 0 }}>
        <RBC
          localizer={localizer} culture="pt-BR"
          events={APPOINTMENTS} startAccessor="start" endAccessor={(a) => end(a)}
          titleAccessor={(a) => patientOf(a).name}
          view={view} onView={setView} views={[Views.DAY, Views.WEEK]} date={date} onNavigate={setDate}
          min={new Date(2026, 0, 1, 7)} max={new Date(2026, 0, 1, 20)} step={15} timeslots={4}
          onSelectEvent={setSel} selected={sel}
          messages={{ today: 'Hoje', previous: '‹', next: '›', day: 'Dia', week: 'Semana' }}
          eventPropGetter={(a) => ({ style: { background: STATUS_COLOR[a.status], border: 0, color: '#111', fontSize: 12 } })}
          style={{ height: '100%' }}
        />
      </Box>
      <PatientPanel a={sel} />
    </Box>
  )
}

function PatientPanel({ a }: { a: Appointment }) {
  const p = patientOf(a)
  const history = APPOINTMENTS.filter((x) => x.patientId === p.id).sort((x, y) => +y.start - +x.start)
  return (
    <ScrollArea bg="dark.7" style={{ borderLeft: '1px solid var(--mantine-color-dark-5)' }}>
      <Stack p="md" gap="sm">
        <Text fz="xs" c="dimmed" tt="uppercase">Consulta selecionada</Text>
        <Title order={4}>{p.name}</Title>
        <Text fz="sm" c="dimmed">{p.phone}<br />{p.plan} · {p.card}</Text>
        <Paper p="sm" bg="dark.6">
          <Text fz="sm">{a.start.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })} {hhmm(a.start)}–{hhmm(end(a))}</Text>
          <Group gap={4} mt="xs">
            {(Object.keys(STATUS_LABEL) as (keyof typeof STATUS_LABEL)[]).map((s) => (
              <Button key={s} size="compact-xs" variant={a.status === s ? 'filled' : 'default'} color={a.status === s ? 'indigo' : undefined}>{STATUS_LABEL[s]}</Button>
            ))}
          </Group>
        </Paper>
        <Text fz="xs" c="dimmed" tt="uppercase" mt="sm">Lembretes</Text>
        {a.reminders.map((r) => (
          <Group key={r.rule} justify="space-between"><Text fz="sm">{r.rule}</Text><Text fz="xs" c={r.state === 'sent' ? 'green' : 'dimmed'}>{r.state === 'sent' ? '✓ enviado' : 'agendado'}</Text></Group>
        ))}
        <Text fz="xs" c="dimmed" tt="uppercase" mt="sm">Histórico</Text>
        {history.map((h) => (
          <Group key={h.id} justify="space-between"><Text fz="sm">{h.start.toLocaleDateString('pt-BR')}</Text><Text fz="xs" c={STATUS_COLOR[h.status]}>{STATUS_LABEL[h.status]}</Text></Group>
        ))}
        <Group mt="md"><Button size="xs" variant="default">Editar</Button><Button size="xs" variant="subtle" color="red">Excluir</Button></Group>
      </Stack>
    </ScrollArea>
  )
}

function Patients() {
  return (
    <ScrollArea h="100%">
      <Table striped highlightOnHover verticalSpacing={6} fz="sm">
        <Table.Thead><Table.Tr><Table.Th>Nome</Table.Th><Table.Th>Telefone</Table.Th><Table.Th>Convênio</Table.Th><Table.Th>Carteirinha</Table.Th><Table.Th>Última</Table.Th></Table.Tr></Table.Thead>
        <Table.Tbody>{[...PATIENTS, ...PATIENTS, ...PATIENTS].map((p, i) => (
          <Table.Tr key={i}><Table.Td>{p.name}</Table.Td><Table.Td ff="monospace">{p.phone}</Table.Td><Table.Td>{p.plan}</Table.Td><Table.Td ff="monospace">{p.card}</Table.Td><Table.Td>{p.lastVisit}</Table.Td></Table.Tr>
        ))}</Table.Tbody>
      </Table>
    </ScrollArea>
  )
}

function Plans() {
  return <Stack p="md" maw={400}>{DENTAL_PLANS.map((d) => <Paper key={d} p="xs" bg="dark.6">{d}</Paper>)}</Stack>
}

function Settings() {
  return (
    <Stack p="md" maw={700}>
      {REMINDER_RULES.map((r) => (
        <Paper key={r.id} p="sm" bg="dark.6">
          <Group justify="space-between"><Text fw={600}>{r.name}</Text><Text fz="xs" c="dimmed">{r.offset}</Text></Group>
          <Textarea mt="xs" defaultValue={r.text} autosize size="sm" />
        </Paper>
      ))}
      <Group><Button size="xs" variant="default">+ Regra</Button><Button size="xs">Revisar e aplicar</Button></Group>
    </Stack>
  )
}

function WhatsApp() {
  return <Stack p="md"><Badge color="green" size="lg">Conectado</Badge><Text fz="sm" c="dimmed">Último envio há 12 min · 6 na fila hoje</Text></Stack>
}
