import '@fullcalendar/react/skeleton.css'
import '@fullcalendar/react/themes/classic/theme.css'
import '@fullcalendar/react/themes/classic/palette.css'
import FullCalendar, { type DatesSetInfo, type EventChangeInfo } from '@fullcalendar/react'
import interactionPlugin from '@fullcalendar/react/interaction'
import ptBr from '@fullcalendar/react/locales/pt-br'
import classicTheme from '@fullcalendar/react/themes/classic'
import timeGridPlugin from '@fullcalendar/react/timegrid'
import { Button, Group, Paper, Text } from '@mantine/core'
import { keepPreviousData } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import {
  useApiAppointmentsList,
  useApiAppointmentsPartialUpdate,
  useApiSettingsTimeOffList,
  useApiSettingsWorkingHoursRetrieve,
} from '../api/generated/endpoints'
import type { Appointment, TimeOff } from '../api/generated/model'
import { addDays, calendarBounds, minutesBetween, movedTimes, toCalendarEvent } from './appointments'
import { businessHours, opensOnSunday, timeOffBlocks } from './availability'
import classes from './Agenda.module.css'
import { useRefreshAppointments } from './queries'

const PLUGINS = [timeGridPlugin, interactionPlugin, classicTheme]
const TOOLBAR = { left: 'prev,next today', center: 'title', right: 'timeGridDay,timeGridWeek' }
const SNAP_MINUTES = 15

type Range = { start: string; end: string }

// Time off on every day of `range`, as FullCalendar background events with its label.
function timeOffEvents(range: Range | null, timeOff: readonly TimeOff[] = []) {
  const days: Date[] = []
  if (range) for (let day = new Date(range.start); day < new Date(range.end); day = addDays(day, 1)) days.push(day)
  return days
    .flatMap((day) => timeOffBlocks(day, timeOff))
    .map(({ start, end, label }) => ({ start, end, title: label, display: 'background', className: classes.timeOff }))
}

const errorText = (moveFailed: boolean, day?: Date) =>
  moveFailed
    ? 'Não foi possível mudar o horário. A consulta voltou para onde estava.'
    : `Não foi possível carregar as consultas ${day ? 'do dia' : 'da semana'}.`

// A click selects one snap; only a drag over several sets the duration.
function selectedDuration(info: { start: Date; end: Date }) {
  const minutes = minutesBetween(info.start, info.end)
  return minutes > SNAP_MINUTES ? minutes : undefined
}

type Props = {
  // The phone's Horários: just this day, without the toolbar and day header.
  day?: Date
  onCreate: (start: Date, duration?: number) => void
  onEdit: (appointment: Appointment) => void
}

// The week (or day) calendar. It asks the API for the visible range only; drag to move and
// resize, click an empty slot (or drag over several) to create, click an event to edit.
export function WeekCalendar({ day, onCreate, onEdit }: Props) {
  const [range, setRange] = useState<Range | null>(null)
  const appointments = useApiAppointmentsList(range ? { start__gte: range.start, start__lt: range.end } : undefined, {
    query: { enabled: range !== null, placeholderData: keepPreviousData },
  })
  const workingHours = useApiSettingsWorkingHoursRetrieve()
  const timeOff = useApiSettingsTimeOffList()
  const update = useApiAppointmentsPartialUpdate()
  const refresh = useRefreshAppointments()
  const [moveFailed, setMoveFailed] = useState(false)
  // Without them nothing is greyed out, which looks like they were never set up; say so instead.
  const availabilityFailed = workingHours.isError || timeOff.isError
  const retryAvailability = () => {
    if (workingHours.isError) void workingHours.refetch()
    if (timeOff.isError) void timeOff.refetch()
  }

  // Closed hours (outside business hours) and time off are greyed out behind the Appointments;
  // she can still book over them.
  const events = useMemo(
    () => [
      ...(appointments.data ?? []).map((a) => toCalendarEvent(a, classes.cancelledEvent)),
      ...timeOffEvents(range, timeOff.data),
    ],
    [appointments.data, range, timeOff.data],
  )
  const openHours = useMemo(() => businessHours(workingHours.data?.ranges), [workingHours.data])
  const bounds = useMemo(() => {
    const { hiddenDays, ...hours } = calendarBounds(appointments.data ?? [], opensOnSunday(workingHours.data?.ranges))
    // A day view must not hide its own day (a Sunday).
    return day ? hours : { ...hours, hiddenDays }
  }, [appointments.data, day, workingHours.data])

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
          {errorText(moveFailed, day)}
        </Text>
      )}
      {availabilityFailed && (
        <Group role="alert" gap="sm" className={classes.calendarError}>
          <Text size="sm" c="var(--mantine-color-error)">
            Não foi possível carregar o horário de atendimento.
          </Text>
          <Button
            size="xs"
            variant="default"
            onClick={retryAvailability}
            loading={workingHours.isFetching || timeOff.isFetching}
          >
            Tentar de novo
          </Button>
        </Group>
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
        businessHours={openHours}
        // Kept beside the theme's own class, so tests can find closed hours.
        nonBusinessHoursClass="ao-closed-time"
        events={events}
        datesSet={onDatesSet}
        select={(info) => {
          info.view.calendar.unselect()
          onCreate(info.start, selectedDuration(info))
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
