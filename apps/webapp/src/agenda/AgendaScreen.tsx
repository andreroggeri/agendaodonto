import { Button, Text, Title } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { iconSize, media } from '../tokens'
import { formatLongDate, nextSlot } from './appointments'
import { AppointmentFormModal, type AppointmentFormTarget } from './AppointmentFormModal'
import classes from './Agenda.module.css'
import { PhoneAgenda } from './PhoneAgenda'
import { useNow } from './queries'
import { TodayList } from './TodayList'
import { WeekCalendar } from './WeekCalendar'

// Layout D, "today first": today's Appointments beside the week calendar on a laptop; on a
// phone, the week strip and one day at a time.
export function AgendaScreen() {
  const phone = useMediaQuery(media.phone, false, { getInitialValueInEffect: false })
  const now = useNow()
  const [formTarget, setFormTarget] = useState<AppointmentFormTarget>(null)
  const onCreate = (start: Date, duration?: number) => setFormTarget({ start, duration })

  return (
    <div className={classes.page} data-phone={phone || undefined}>
      {phone ? (
        <PhoneAgenda now={now} onCreate={onCreate} onEdit={setFormTarget} />
      ) : (
        <>
          <section className={classes.today} aria-labelledby="agenda-title">
            <div className={classes.heading}>
              <div>
                <Title order={1} id="agenda-title">
                  Hoje
                </Title>
                <Text c="dimmed" className={classes.date}>
                  {formatLongDate(now)}
                </Text>
              </div>
              <Button leftSection={<Plus size={iconSize.md} aria-hidden />} onClick={() => onCreate(nextSlot(now))}>
                Consulta
              </Button>
            </div>
            <TodayList now={now} onEdit={setFormTarget} />
          </section>
          <WeekCalendar onCreate={onCreate} onEdit={setFormTarget} />
        </>
      )}

      <AppointmentFormModal target={formTarget} onClose={() => setFormTarget(null)} />
    </div>
  )
}
