// PROTOTYPE variant A: "Clínica clássica".
// Mantine AppShell with a left sidebar, FullCalendar v7 week view, details in a side drawer. Sálvia theme.
import { useState } from 'react'
import {
  AppShell, Badge, Button, Card, Drawer, Group, MantineProvider, NavLink, SegmentedControl,
  Stack, Switch, Table, Text, TextInput, Textarea, Title, 
} from '@mantine/core'
import FullCalendar from '@fullcalendar/react'
import timeGridPlugin from '@fullcalendar/react/timegrid'
import interactionPlugin from '@fullcalendar/react/interaction'
import classicTheme from '@fullcalendar/react/themes/classic'
import ptBr from '@fullcalendar/react/locales/pt-br'
import { SURFACE, STATUS, salviaTheme, cssVariablesResolver } from '../theme'
import { Calendar, CalendarCog, MessageCircle, Search, ShieldPlus, Users } from 'lucide-react'
import {
  APPOINTMENTS, DENTAL_PLANS, NAV, PATIENTS, REMINDER_RULES, STATUS_LABEL, TODAY,
  end, hhmm, patientOf, type Appointment, type NavKey, type Status,
} from '../data'

const ICONS: Record<NavKey, React.ReactNode> = {
  appointments: <Calendar size={18} />, patients: <Users size={18} />, plans: <ShieldPlus size={18} />,
  settings: <CalendarCog size={18} />, whatsapp: <MessageCircle size={18} />,
}

export default function VariantA() {
  const [nav, setNav] = useState<NavKey>('appointments')
  return (
    <MantineProvider theme={salviaTheme} cssVariablesResolver={cssVariablesResolver} forceColorScheme="light">
      <AppShell navbar={{ width: 240, breakpoint: 'sm' }} padding="lg">
        <AppShell.Navbar p="md" bg={SURFACE.page}>
          <Group gap="xs" mb="lg">
            <Title order={3} c="salvia.7">Agenda Odonto</Title>
          </Group>
          {NAV.map((n) => (
            <NavLink key={n.key} label={n.label} leftSection={ICONS[n.key]} active={nav === n.key}
              onClick={() => setNav(n.key)} variant="filled" style={{ borderRadius: 8 }} mb={4} />
          ))}
          <Text mt="auto" c="dimmed" fz="xs">Dra. Exemplo · sair</Text>
        </AppShell.Navbar>
        <AppShell.Main bg={SURFACE.page}>
          {nav === 'appointments' && <Appointments />}
          {nav === 'patients' && <Patients />}
          {nav === 'plans' && <Plans />}
          {nav === 'settings' && <Settings />}
          {nav === 'whatsapp' && <WhatsApp />}
        </AppShell.Main>
      </AppShell>
    </MantineProvider>
  )
}

function Appointments() {
  const [sel, setSel] = useState<Appointment | null>(null)
  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>Agenda</Title>
        <Button>+ Nova consulta</Button>
      </Group>
      <Card withBorder p="sm" bg={SURFACE.card}>
        <FullCalendar
          plugins={[timeGridPlugin, interactionPlugin, classicTheme]}
          initialView="timeGridWeek"
          initialDate={TODAY}
          locale={ptBr}
          headerToolbar={{ left: 'prev,next today', center: 'title', right: 'timeGridDay,timeGridWeek' }}
          slotMinTime="07:00:00" slotMaxTime="20:00:00" allDaySlot={false} hiddenDays={[0]}
          nowIndicator height="auto" expandRows
          events={APPOINTMENTS.map((a) => ({
            id: a.id, title: patientOf(a).name, start: a.start, end: end(a),
            color: STATUS[a.status].solid,
          }))}
          eventClick={(e) => setSel(APPOINTMENTS.find((a) => a.id === e.event.id) ?? null)}
          selectable
        />
      </Card>
      <Drawer opened={!!sel} onClose={() => setSel(null)} position="right" title="Consulta" size="md">
        {sel && <Details a={sel} />}
      </Drawer>
    </Stack>
  )
}

function Details({ a }: { a: Appointment }) {
  const p = patientOf(a)
  const [status, setStatus] = useState<Status>(a.status)
  return (
    <Stack>
      <div>
        <Title order={3}>{p.name}</Title>
        <Text c="dimmed">{p.phone} · {p.plan}</Text>
      </div>
      <Text>{a.start.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}, {hhmm(a.start)}–{hhmm(end(a))}</Text>
      <SegmentedControl value={status} onChange={(v) => setStatus(v as Status)}
        data={(Object.keys(STATUS_LABEL) as Status[]).map((s) => ({ value: s, label: STATUS_LABEL[s] }))} />
      <Title order={5}>Lembretes</Title>
      {a.reminders.map((r) => (
        <Group key={r.rule} justify="space-between">
          <Text>{r.rule}</Text>
          <Badge color={r.state === 'sent' ? 'salvia' : 'gray'} variant="light">{r.state === 'sent' ? 'Enviado' : 'Agendado'}</Badge>
        </Group>
      ))}
      <Group mt="md"><Button variant="default">Editar</Button><Button color="red" variant="subtle">Excluir</Button></Group>
    </Stack>
  )
}

function Patients() {
  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>Pacientes</Title>
        <Group><TextInput leftSection={<Search size={16} />} placeholder="Buscar por nome ou telefone" w={300} /><Button>+ Novo paciente</Button></Group>
      </Group>
      <Card withBorder p={0}>
        <Table highlightOnHover verticalSpacing="sm" horizontalSpacing="md">
          <Table.Thead><Table.Tr><Table.Th>Nome</Table.Th><Table.Th>Telefone</Table.Th><Table.Th>Convênio</Table.Th><Table.Th>Carteirinha</Table.Th><Table.Th>Última consulta</Table.Th></Table.Tr></Table.Thead>
          <Table.Tbody>
            {PATIENTS.map((p) => (
              <Table.Tr key={p.id}><Table.Td fw={500}>{p.name}</Table.Td><Table.Td>{p.phone}</Table.Td><Table.Td><Badge variant="light">{p.plan}</Badge></Table.Td><Table.Td>{p.card}</Table.Td><Table.Td>{p.lastVisit}</Table.Td></Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Card>
    </Stack>
  )
}

function Plans() {
  return (
    <Stack maw={500}>
      <Title order={2}>Convênios</Title>
      {DENTAL_PLANS.map((d) => <Card key={d} withBorder><Group justify="space-between"><Text>{d}</Text><Button variant="subtle" size="xs">Editar</Button></Group></Card>)}
      <Button variant="light">+ Novo convênio</Button>
    </Stack>
  )
}

function Settings() {
  return (
    <Stack maw={720}>
      <Title order={2}>Regras de lembrete</Title>
      <Text c="dimmed">Cada consulta recebe um lembrete por regra ativa.</Text>
      {REMINDER_RULES.map((r) => (
        <Card key={r.id} withBorder>
          <Group justify="space-between" mb="sm"><Title order={4}>{r.name}</Title><Switch defaultChecked={r.active} label="Ativa" /></Group>
          <TextInput label="Quando" defaultValue={r.offset} mb="sm" />
          <Textarea label="Mensagem" defaultValue={r.text} autosize description="Use {paciente}, {data}, {hora}" />
        </Card>
      ))}
      <Group><Button variant="light">+ Nova regra</Button><Button>Revisar e aplicar</Button></Group>
    </Stack>
  )
}

function WhatsApp() {
  return (
    <Stack maw={500}>
      <Title order={2}>WhatsApp</Title>
      <Card withBorder>
        <Group><Badge color="teal" size="lg">Conectado</Badge><Text>+55 11 9xxxx-xxxx</Text></Group>
        <Text c="dimmed" mt="sm">Último lembrete enviado há 12 min. 6 lembretes na fila hoje.</Text>
        <Button mt="md" variant="default">Desconectar</Button>
      </Card>
    </Stack>
  )
}
