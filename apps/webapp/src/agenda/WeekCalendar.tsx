import '@fullcalendar/react/skeleton.css'
import '@fullcalendar/react/themes/classic/theme.css'
import '@fullcalendar/react/themes/classic/palette.css'
import FullCalendar, { type DatesSetInfo, type EventChangeInfo } from '@fullcalendar/react'
import interactionPlugin from '@fullcalendar/react/interaction'
import ptBr from '@fullcalendar/react/locales/pt-br'
import classicTheme from '@fullcalendar/react/themes/classic'
import timeGridPlugin from '@fullcalendar/react/timegrid'
import { Paper, Text } from '@mantine/core'
import { keepPreviousData } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import {
  useApiAppointmentsList,
  useApiAppointmentsPartialUpdate,
  useApiSettingsTimeOffList,
  useApiSettingsWorkingHoursRetrieve,
} from '../api/generated/endpoints'
import type { Appointment } from '../api/generated/model'
import { addDays, calendarBounds, minutesBetween, movedTimes, toCalendarEvent } from './appointments'
import { blockedTimes } from './availability'
import classes from './Agenda.module.css'
import { useRefreshAppointments } from './queries'

const PLUGINS = [timeGridPlugin, interactionPlugin, classicTheme]
const TOOLBAR = { left: 'prev,next today', center: 'title', right: 'timeGridDay,timeGridWeek' }
const SNAP_MINUTES = 15

type Props = {
  // The phone's Horários: just this day, without the toolbar and day header.
  day?: Date
  onCreate: (start: Date, duration?: number) => void
  onEdit: (appointment: Appointment) => void
}

// The week (or day) calendar. It asks the API for the visible range only; drag to move and
// resize, click an empty slot (or drag over several) to create, click an event to edit.
export function WeekCalendar({ day, onCreate, onEdit }: Props) {
  const [range, setRange] = useState<{ start: string; end: string } | null>(null)
  const appointments = useApiAppointmentsList(range ? { start__gte: range.start, start__lt: range.end } : undefined, {
    query: { enabled: range !== null, placeholderData: keepPreviousData },
  })
  const workingHours = useApiSettingsWorkingHoursRetrieve()
  const timeOff = useApiSettingsTimeOffList()
  const update = useApiAppointmentsPartialUpdate()
  const refresh = useRefreshAppointments()
  const [moveFailed, setMoveFailed] = useState(false)

  // Closed hours and time off are greyed out behind the Appointments; she can still book over them.
  const events = useMemo(() => {
    const days: Date[] = []
    if (range) for (let day = new Date(range.start); day < new Date(range.end); day = addDays(day, 1)) days.push(day)
    const blocked = days
      .flatMap((day) => blockedTimes(day, workingHours.data?.ranges ?? [], timeOff.data ?? []))
      .map(({ start, end, kind, label }) => ({
        start,
        end,
        // Only time off has a title; an undefined one would show as "undefined".
        ...(label && { title: label }),
        display: 'background',
        className: kind === 'closed' ? classes.closedTime : classes.timeOff,
      }))
    return [...(appointments.data ?? []).map((a) => toCalendarEvent(a, classes.cancelledEvent)), ...blocked]
  }, [appointments.data, range, workingHours.data, timeOff.data])
  const bounds = useMemo(() => {
    const { hiddenDays, ...hours } = calendarBounds(appointments.data ?? [])
    // A day view must not hide its own day (a Sunday).
    return day ? hours : { ...hours, hiddenDays }
  }, [appointments.data, day])

  // The whole week (or day), Sunday included even while hidden, so a Sunday Appointment is
  // loaded and makes Sunday show.
  const onDatesSet = (info: DatesSetInfo) => {
    const start = info.view.currentStart.toISOString()
    const end = info.view.currentEnd.toISOString()
    if (start !== range?.start || end !== range?.end) setRange({ start, end })
  }

  const onMove = async (info: EventChangeInfo) => {
    setMoveFailed(false)
    try {
      await update.mutateAsync({ id: Number(info.event.id), data: movedTimes(info.event) })
      await refresh()
    } catch {
      info.revert()
      setMoveFailed(true)
    }
  }

  return (
    <Paper className={classes.calendar} aria-busy={appointments.isFetching}>
      {(moveFailed || appointments.isError) && (
        <Text role="alert" size="sm" c="var(--mantine-color-error)" className={classes.calendarError}>
          {moveFailed
            ? 'Não foi possível mudar o horário. A consulta voltou para onde estava.'
            : `Não foi possível carregar as consultas ${day ? 'do dia' : 'da semana'}.`}
        </Text>
      )}
      <FullCalendar
        // initialDate is read once, so a new day is a new calendar.
        key={day?.getTime()}
        plugins={PLUGINS}
        locale={ptBr}
        initialView={day ? 'timeGridDay' : 'timeGridWeek'}
        initialDate={day}
        headerToolbar={day ? false : TOOLBAR}
        dayHeaders={!day}
        {...bounds}
        snapDuration={{ minutes: SNAP_MINUTES }}
        allDaySlot={false}
        nowIndicator
        height="auto"
        editable
        selectable
        selectMirror
        events={events}
        datesSet={onDatesSet}
        select={(info) => {
          info.view.calendar.unselect()
          // A click selects one snap; only a drag over several sets the duration.
          const minutes = minutesBetween(info.start, info.end)
          onCreate(info.start, minutes > SNAP_MINUTES ? minutes : undefined)
        }}
        eventClick={(info) => {
          const appointment = appointments.data?.find((a) => String(a.id) === info.event.id)
          if (appointment) onEdit(appointment)
        }}
        eventDrop={(info) => void onMove(info)}
        eventResize={(info) => void onMove(info)}
      />
    </Paper>
  )
}
