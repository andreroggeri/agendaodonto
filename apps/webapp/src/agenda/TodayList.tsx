import { Button, Skeleton, Text } from '@mantine/core'
import type { ReactNode } from 'react'
import { useApiAppointmentsList } from '../api/generated/endpoints'
import type { Appointment } from '../api/generated/model'
import { byStart, dayRange, todaySchedule } from './appointments'
import { AppointmentCard } from './AppointmentCard'
import classes from './Agenda.module.css'
import { useSetStatus } from './queries'

// Today's Appointments: Próximo first, then the rest in time order, each with one-tap status buttons.
export function TodayList({ now, onEdit }: { now: Date; onEdit: (appointment: Appointment) => void }) {
  const { start, end } = dayRange(now)
  const today = useApiAppointmentsList({ start__gte: start.toISOString(), start__lt: end.toISOString() })

  if (today.isPending) return <LoadingCards />
  if (today.isError) {
    return <LoadError what="as consultas de hoje" retrying={today.isFetching} onRetry={() => void today.refetch()} />
  }
  if (today.data.length === 0) {
    return (
      <div className={classes.message}>
        <Text fw={500}>Nenhuma consulta hoje.</Text>
        <Text c="dimmed" size="sm">
          Use “Consulta” para marcar uma.
        </Text>
      </div>
    )
  }
  return (
    <DayCards appointments={today.data} now={now} label="Consultas de hoje" busy={today.isFetching} onEdit={onEdit} />
  )
}

type DayCardsProps = {
  appointments: readonly Appointment[]
  // Set when the day is today: the next Patient becomes the Próximo card.
  now?: Date
  label: string
  busy: boolean
  onEdit: (appointment: Appointment) => void
  // A row under each card's status buttons (the phone's Ligar and WhatsApp).
  contact?: (appointment: Appointment) => ReactNode
}

// One day's cards in time order (Próximo first on today), with the status error above them.
export function DayCards({ appointments, now, label, busy, onEdit, contact }: DayCardsProps) {
  const { setStatus, pending, error } = useSetStatus()
  const { next, rest } = now ? todaySchedule(appointments, now) : { next: null, rest: byStart(appointments) }
  const card = (appointment: Appointment, isNext = false) => (
    <li key={appointment.id}>
      <AppointmentCard
        appointment={appointment}
        next={isNext}
        saving={pending?.id === appointment.id ? pending.data?.status : undefined}
        onStatus={(status) => void setStatus(appointment.id, status).catch(() => {})}
        onEdit={() => onEdit(appointment)}
        contact={contact?.(appointment)}
      />
    </li>
  )

  return (
    <>
      {error && (
        <Text role="alert" size="sm" c="var(--mantine-color-error)">
          Não foi possível mudar o status. Tente de novo.
        </Text>
      )}
      <ol className={classes.cards} aria-label={label} aria-busy={busy}>
        {next && card(next, true)}
        {rest.map((appointment) => card(appointment))}
      </ol>
    </>
  )
}

export function LoadError({ what, retrying, onRetry }: { what: string; retrying: boolean; onRetry: () => void }) {
  return (
    <div className={classes.message} role="alert">
      <Text>Não foi possível carregar {what}.</Text>
      <Button variant="default" onClick={onRetry} loading={retrying}>
        Tentar de novo
      </Button>
    </div>
  )
}

export function LoadingCards() {
  return (
    <div className={classes.cards} aria-label="Carregando consultas">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} height="var(--ao-touch-target)" radius="lg" />
      ))}
    </div>
  )
}
