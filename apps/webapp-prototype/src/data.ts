// PROTOTYPE fake data. Invented names only, never real Patients.
export type Status = 'pending' | 'confirmed' | 'no-show' | 'cancelled'

export const STATUS_LABEL: Record<Status, string> = {
  pending: 'Pendente',
  confirmed: 'Confirmado',
  'no-show': 'Faltou',
  cancelled: 'Cancelado',
}
export const STATUS_COLOR: Record<Status, string> = {
  pending: '#f59e0b',
  confirmed: '#10b981',
  'no-show': '#ef4444',
  cancelled: '#94a3b8',
}

export type Patient = {
  id: number
  name: string
  phone: string
  plan: string
  card: string
  lastVisit: string
}

export const PATIENTS: Patient[] = [
  { id: 1, name: 'Mariana Lopes', phone: '+55 11 98765-1001', plan: 'Amil Dental', card: '0045 8812', lastVisit: '12/11/2026' },
  { id: 2, name: 'Carlos Henrique Souza', phone: '+55 11 98765-1002', plan: 'Particular', card: '—', lastVisit: '03/11/2026' },
  { id: 3, name: 'Beatriz Fernandes', phone: '+55 11 98765-1003', plan: 'OdontoPrev', card: '7781 2290', lastVisit: '28/10/2026' },
  { id: 4, name: 'João Pedro Almeida', phone: '+55 11 98765-1004', plan: 'Amil Dental', card: '0045 9934', lastVisit: '21/10/2026' },
  { id: 5, name: 'Ana Clara Ribeiro', phone: '+55 11 98765-1005', plan: 'SulAmérica', card: '3320 1187', lastVisit: '15/10/2026' },
  { id: 6, name: 'Rafael Martins', phone: '+55 11 98765-1006', plan: 'Particular', card: '—', lastVisit: '09/10/2026' },
  { id: 7, name: 'Fernanda Castro', phone: '+55 11 98765-1007', plan: 'OdontoPrev', card: '7781 4410', lastVisit: '30/09/2026' },
  { id: 8, name: 'Lucas Oliveira', phone: '+55 11 98765-1008', plan: 'Amil Dental', card: '0046 0021', lastVisit: '22/09/2026' },
  { id: 9, name: 'Juliana Pereira', phone: '+55 11 98765-1009', plan: 'Bradesco Dental', card: '5512 7789', lastVisit: '18/09/2026' },
  { id: 10, name: 'Gabriel Costa', phone: '+55 11 98765-1010', plan: 'Particular', card: '—', lastVisit: '02/09/2026' },
]

export const DENTAL_PLANS = ['Amil Dental', 'OdontoPrev', 'SulAmérica', 'Bradesco Dental', 'Particular']

export type ReminderState = 'sent' | 'scheduled' | 'skipped'
export type Appointment = {
  id: string
  patientId: number
  start: Date
  minutes: number
  status: Status
  reminders: { rule: string; state: ReminderState }[]
}

// "Today" is fixed so every variant shows the same busy week.
export const TODAY = new Date(2026, 11, 1) // Tue 1 Dec 2026

function at(dayOffset: number, h: number, m = 0) {
  const d = new Date(TODAY)
  d.setDate(d.getDate() + dayOffset)
  d.setHours(h, m, 0, 0)
  return d
}

const plan: [number, number, number, number, number, Status][] = [
  // dayOffset, hour, min, minutes, patientId, status
  [-1, 9, 0, 60, 6, 'confirmed'], [-1, 10, 30, 30, 7, 'no-show'], [-1, 14, 0, 60, 8, 'confirmed'], [-1, 16, 0, 60, 9, 'cancelled'],
  [0, 8, 30, 60, 1, 'confirmed'], [0, 10, 0, 30, 2, 'confirmed'], [0, 11, 0, 60, 3, 'pending'], [0, 14, 0, 90, 4, 'pending'],
  [0, 16, 0, 60, 5, 'pending'], [0, 17, 30, 30, 10, 'pending'],
  [1, 9, 0, 60, 7, 'pending'], [1, 13, 30, 60, 1, 'pending'], [1, 15, 0, 60, 9, 'pending'],
  [2, 8, 0, 60, 2, 'pending'], [2, 10, 0, 90, 6, 'pending'], [2, 15, 30, 60, 8, 'pending'],
  [3, 9, 30, 60, 3, 'pending'], [3, 11, 0, 30, 10, 'pending'], [3, 14, 0, 60, 4, 'pending'],
]

export const APPOINTMENTS: Appointment[] = plan.map(([d, h, m, mins, pid, status], i) => ({
  id: `a${i}`,
  patientId: pid,
  start: at(d, h, m),
  minutes: mins,
  status,
  reminders: [
    { rule: '24h antes', state: d <= 0 ? 'sent' : d === 1 ? 'scheduled' : 'scheduled' },
    { rule: '2h antes', state: d < 0 ? 'sent' : d === 0 ? (h < 12 ? 'sent' : 'scheduled') : 'scheduled' },
  ],
}))

export const end = (a: Appointment) => new Date(a.start.getTime() + a.minutes * 60000)
export const patientOf = (a: Appointment) => PATIENTS.find((p) => p.id === a.patientId)!
export const hhmm = (d: Date) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
export const todays = () =>
  APPOINTMENTS.filter((a) => a.start.toDateString() === TODAY.toDateString()).sort((x, y) => +x.start - +y.start)

export type ReminderRule = { id: number; name: string; offset: string; text: string; active: boolean }
export const REMINDER_RULES: ReminderRule[] = [
  { id: 1, name: '24h antes', offset: '24 horas antes', text: 'Olá {paciente}! Lembrando da sua consulta amanhã, {data} às {hora}. Até lá!', active: true },
  { id: 2, name: '2h antes', offset: '2 horas antes', text: 'Oi {paciente}, sua consulta é hoje às {hora}. Te espero!', active: true },
]

export const NAV = [
  { key: 'appointments', label: 'Agenda' },
  { key: 'patients', label: 'Pacientes' },
  { key: 'plans', label: 'Convênios' },
  { key: 'settings', label: 'Lembretes' },
  { key: 'whatsapp', label: 'WhatsApp' },
] as const
export type NavKey = (typeof NAV)[number]['key']
