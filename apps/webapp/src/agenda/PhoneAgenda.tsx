import { ActionIcon, Button, SegmentedControl, Text, Title, UnstyledButton } from '@mantine/core'
import { ChevronLeft, ChevronRight, MessageCircle, Phone, Plus } from 'lucide-react'
import { useState } from 'react'
import { useApiAppointmentsList, useApiSettingsWorkingHoursRetrieve } from '../api/generated/endpoints'
import type { Appointment } from '../api/generated/model'
import { contactLinks } from '../patients/phone'
import { iconSize } from '../tokens'
import { addDays, dayRange, nextSlot, sameDay, startOf, weekDays } from './appointments'
import { opensOnSunday } from './availability'
import classes from './Agenda.module.css'
import { DayCards, LoadError, LoadingCards } from './TodayList'
import { WeekCalendar } from './WeekCalendar'
import { WeekStrip } from './WeekStrip'

type View = 'list' | 'times'
const VIEWS = [
  { value: 'list', label: 'Lista' },
  { value: 'times', label: 'Horários' },
]
// Where "+" puts a new Appointment on a day other than today.
const FIRST_HOUR = 8

type Props = {
  now: Date
  onCreate: (start: Date, duration?: number) => void
  onEdit: (appointment: Appointment) => void
}

// The phone Agenda: week strip, then the chosen day as cards (Lista) or as a day calendar
// (Horários), and a floating "+" for a new Appointment.
export function PhoneAgenda({ now, onCreate, onEdit }: Props) {
  // Only a day the Dentist picked is kept; otherwise the day follows the clock past midnight.
  const [picked, setPicked] = useState<Date | null>(null)
  const today = dayRange(now).start
  const day = picked ?? today
  const pick = (next: Date) => setPicked(sameDay(next, today) ? null : next)
  const [view, setView] = useState<View>('list')
  const days = weekDays(day)
  const week = useApiAppointmentsList({
    start__gte: days[0].toISOString(),
    start__lt: addDays(days[0], 7).toISOString(),
  })
  const workingHours = useApiSettingsWorkingHoursRetrieve()
  const isToday = sameDay(day, now)
  const moveWeek = (weeks: number) => pick(addDays(day, 7 * weeks))
  const weekday = day.toLocaleDateString('pt-BR', { weekday: 'long' })
  const newStart = isToday ? nextSlot(now) : new Date(day.getFullYear(), day.getMonth(), day.getDate(), FIRST_HOUR)

  return (
    <section className={classes.phoneAgenda} aria-labelledby="agenda-title">
      <div className={classes.heading}>
        <div>
          <Title order={1} id="agenda-title">
            {isToday ? 'Hoje' : weekday.charAt(0).toUpperCase() + weekday.slice(1)}
          </Title>
          <Text c="dimmed" className="ao-num">
            {day.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' })}
          </Text>
        </div>
        <div className={classes.weekNav}>
          <ActionIcon variant="subtle" color="gray" aria-label="Semana anterior" onClick={() => moveWeek(-1)}>
            <ChevronLeft size={iconSize.md} aria-hidden />
          </ActionIcon>
          <ActionIcon variant="subtle" color="gray" aria-label="Próxima semana" onClick={() => moveWeek(1)}>
            <ChevronRight size={iconSize.md} aria-hidden />
          </ActionIcon>
        </div>
      </div>

      <WeekStrip
        days={days}
        selected={day}
        today={now}
        appointments={week.data}
        opensOnSunday={opensOnSunday(workingHours.data?.ranges)}
        onSelect={pick}
        onWeek={moveWeek}
      />

      {/* Horários shows its own; without them an open Sunday would hide with no word why. */}
      {view === 'list' && workingHours.isError && (
        <LoadError
          what="o horário de atendimento"
          retrying={workingHours.isFetching}
          onRetry={() => void workingHours.refetch()}
        />
      )}

      <div className={classes.viewBar}>
        <SegmentedControl
          size="xs"
          radius="xl"
          aria-label="Ver o dia como"
          value={view}
          onChange={(value) => setView(value as View)}
          data={VIEWS}
          classNames={{ root: classes.segment, label: classes.segmentLabel }}
        />
        {!isToday && (
          <Button variant="subtle" onClick={() => setPicked(null)}>
            Ir para hoje
          </Button>
        )}
      </div>

      {view === 'times' ? (
        <WeekCalendar day={day} onCreate={onCreate} onEdit={onEdit} />
      ) : week.isPending ? (
        <LoadingCards />
      ) : week.isError ? (
        <LoadError what="as consultas da semana" retrying={week.isFetching} onRetry={() => void week.refetch()} />
      ) : (
        <DayList
          appointments={week.data.filter((a) => sameDay(startOf(a), day))}
          now={isToday ? now : undefined}
          busy={week.isFetching}
          onEdit={onEdit}
        />
      )}

      <UnstyledButton className={classes.fab} aria-label="Nova consulta" onClick={() => onCreate(newStart)}>
        <Plus size={iconSize.fab} aria-hidden />
      </UnstyledButton>
    </section>
  )
}

type DayListProps = {
  appointments: Appointment[]
  now?: Date
  busy: boolean
  onEdit: (appointment: Appointment) => void
}

function DayList({ appointments, now, busy, onEdit }: DayListProps) {
  if (appointments.length === 0) {
    return (
      <div className={classes.message}>
        <Text fw={500}>Nenhuma consulta neste dia.</Text>
        <Text c="dimmed" size="sm">
          Use o “+” para marcar uma.
        </Text>
      </div>
    )
  }
  return (
    <DayCards
      appointments={appointments}
      now={now}
      label="Consultas do dia"
      busy={busy}
      onEdit={onEdit}
      contact={ContactButtons}
    />
  )
}

// Ligar and WhatsApp. A phone that isn't E.164 (a raw imported number) gets no links, since they
// would not work; it is still shown on the card.
function ContactButtons(appointment: Appointment) {
  const links = contactLinks(appointment.patient_phone)
  if (!links) {
    return (
      <Text size="sm" c="dimmed" className={classes.contact}>
        {appointment.patient_phone
          ? 'Telefone fora do padrão. Corrija no cadastro para ligar.'
          : 'Sem telefone no cadastro.'}
      </Text>
    )
  }
  const name = appointment.patient_name
  return (
    <div className={classes.contact}>
      <Button
        component="a"
        href={links.call}
        variant="light"
        leftSection={<Phone size={iconSize.sm} aria-hidden />}
        aria-label={`Ligar para ${name}`}
      >
        Ligar
      </Button>
      <Button
        component="a"
        href={links.whatsapp}
        target="_blank"
        rel="noopener noreferrer"
        variant="light"
        leftSection={<MessageCircle size={iconSize.sm} aria-hidden />}
        aria-label={`WhatsApp de ${name}`}
      >
        WhatsApp
      </Button>
    </div>
  )
}
