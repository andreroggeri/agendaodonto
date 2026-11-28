import { Button, Skeleton, Text } from '@mantine/core'
import { useApiAppointmentsList } from '../api/generated/endpoints'
import type { Appointment } from '../api/generated/model'
import { dayRange, todaySchedule } from './appointments'
import { AppointmentCard } from './AppointmentCard'
import classes from './Agenda.module.css'
import { useSetStatus } from './queries'

// Today's Appointments: Próximo first, then the rest in time order, each with one-tap status buttons.
export function TodayList({ now, onEdit }: { now: Date; onEdit: (appointment: Appointment) => void }) {
  const { start, end } = dayRange(now)
  const today = useApiAppointmentsList({ start__gte: start.toISOString(), start__lt: end.toISOString() })
  const { setStatus, pending, error } = useSetStatus()

  if (today.isPending) return <LoadingCards />
  if (today.isError) {
    return (
      <div className={classes.message} role="alert">
        <Text>Não foi possível carregar as consultas de hoje.</Text>
        <Button variant="default" onClick={() => void today.refetch()} loading={today.isFetching}>
          Tentar de novo
        </Button>
      </div>
    )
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

  const { next, rest } = todaySchedule(today.data, now)
  const card = (appointment: Appointment, isNext = false) => (
    <li key={appointment.id}>
      <AppointmentCard
        appointment={appointment}
        next={isNext}
        saving={pending?.id === appointment.id ? pending.data?.status : undefined}
        onStatus={(status) => void setStatus(appointment.id, status).catch(() => {})}
        onEdit={() => onEdit(appointment)}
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
      <ol className={classes.cards} aria-label="Consultas de hoje" aria-busy={today.isFetching}>
        {next && card(next, true)}
        {rest.map((appointment) => card(appointment))}
      </ol>
    </>
  )
}

function LoadingCards() {
  return (
    <div className={classes.cards} aria-label="Carregando consultas">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} height="var(--ao-touch-target)" radius="lg" />
      ))}
    </div>
  )
}
