import { Button, Modal, NumberInput, Select, TextInput, type SelectProps } from '@mantine/core'
import { useForm } from '@mantine/form'
import { useDebouncedValue, useMediaQuery } from '@mantine/hooks'
import { keepPreviousData } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import {
  useApiAppointmentsCreate,
  useApiAppointmentsPartialUpdate,
  useApiPatientsList,
} from '../api/generated/endpoints'
import type { Appointment, AppointmentRequest, Patient } from '../api/generated/model'
import { useApiSubmit } from '../api/use-api-submit'
import { FormError } from '../components/FormError'
import { formatPhone } from '../patients/phone'
import { media } from '../tokens'
import { AppointmentReminders } from './AppointmentReminders'
import { DEFAULT_DURATION, STATUS_LABEL, durationOf, startOf, statusOf, type Status } from './appointments'
import classes from './Agenda.module.css'
import { useRefreshAppointments } from './queries'

// The Appointment being edited, a new one starting at `start`, or null to close the dialog.
export type AppointmentFormTarget = Appointment | { start: Date; duration?: number } | null

const isExisting = (target: NonNullable<AppointmentFormTarget>): target is Appointment => 'id' in target

export function AppointmentFormModal({ target, onClose }: { target: AppointmentFormTarget; onClose: () => void }) {
  const phone = useMediaQuery(media.phone, false, { getInitialValueInEffect: false })
  // Keep the last target on screen while the dialog fades out after `target` turns null.
  const [shown, setShown] = useState(target)
  if (target !== null && target !== shown) setShown(target)
  const editing = shown !== null && isExisting(shown)
  return (
    <Modal
      opened={target !== null}
      onClose={onClose}
      title={editing ? 'Editar consulta' : 'Nova consulta'}
      fullScreen={phone}
      centered
    >
      {shown !== null && (
        <AppointmentForm
          key={editing ? shown.id : shown.start.getTime()}
          appointment={editing ? shown : null}
          start={editing ? startOf(shown) : shown.start}
          duration={editing ? durationOf(shown) : (shown.duration ?? DEFAULT_DURATION)}
          onDone={onClose}
        />
      )}
    </Modal>
  )
}

type Values = {
  patient: string | null
  date: string // YYYY-MM-DD, local
  time: string // HH:MM, local
  duration: number | string
  status: Status
}

const MIN_DURATION = 5
const MAX_DURATION = 480
const SEARCH_DEBOUNCE_MS = 300
const PATIENT_OPTIONS = 20
const pad = (n: number) => String(n).padStart(2, '0')
const toDateInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const toTimeInput = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const STATUS_OPTIONS = (Object.keys(STATUS_LABEL) as Status[]).map((value) => ({ value, label: STATUS_LABEL[value] }))

type FormProps = { appointment: Appointment | null; start: Date; duration: number; onDone: () => void }

function AppointmentForm({ appointment, start, duration, onDone }: FormProps) {
  const refresh = useRefreshAppointments()
  const create = useApiAppointmentsCreate()
  const update = useApiAppointmentsPartialUpdate()

  const form = useForm<Values, AppointmentRequest>({
    initialValues: {
      patient: appointment ? String(appointment.patient) : null,
      date: toDateInput(start),
      time: toTimeInput(start),
      duration,
      status: appointment ? statusOf(appointment) : 'pending',
    },
    validate: {
      patient: (v) => (v ? null : 'Escolha o paciente.'),
      date: (v) => (v ? null : 'Informe a data.'),
      time: (v) => (v ? null : 'Informe o horário.'),
      duration: (v) =>
        typeof v === 'number' && v >= MIN_DURATION && v <= MAX_DURATION
          ? null
          : `A duração vai de ${MIN_DURATION} a ${MAX_DURATION} minutos.`,
    },
    transformValues: (v) => ({
      patient: Number(v.patient),
      start: new Date(`${v.date}T${v.time}`).toISOString(),
      duration: Number(v.duration),
      status: v.status,
    }),
  })

  const { onSubmit, formError } = useApiSubmit(
    form,
    async (data) => {
      if (appointment) await update.mutateAsync({ id: appointment.id, data })
      else await create.mutateAsync({ data })
      await refresh()
      onDone()
    },
    { start: 'date' },
  )

  return (
    <form className={classes.form} onSubmit={onSubmit} noValidate>
      <PatientPicker
        data-autofocus
        initial={appointment ? { id: appointment.patient, name: appointment.patient_name } : null}
        value={form.values.patient}
        onChange={(patient) => form.setFieldValue('patient', patient)}
        error={form.errors.patient}
      />
      <div className={classes.formRow}>
        <TextInput label="Data" type="date" {...form.getInputProps('date')} />
        <TextInput label="Horário" type="time" step={300} {...form.getInputProps('time')} />
      </div>
      <div className={classes.formRow}>
        <NumberInput
          label="Duração (min)"
          min={MIN_DURATION}
          max={MAX_DURATION}
          step={MIN_DURATION}
          allowDecimal={false}
          {...form.getInputProps('duration')}
        />
        <Select label="Status" data={STATUS_OPTIONS} allowDeselect={false} {...form.getInputProps('status')} />
      </div>
      {appointment && <AppointmentReminders reminders={appointment.reminders} />}
      {formError && <FormError message={formError} />}
      <div className={classes.formActions}>
        <Button variant="default" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" loading={create.isPending || update.isPending}>
          Salvar
        </Button>
      </div>
    </form>
  )
}

type Option = { value: string; label: string }

type PickerProps = Omit<SelectProps, 'value' | 'onChange' | 'data' | 'error'> & {
  initial: { id: number; name: string } | null
  value: string | null
  // `patient` is the search result picked, when the pick came from the search.
  onChange: (value: string | null, patient?: Patient) => void
  error?: ReactNode
  // Listed first, before the search results (e.g. a card's candidates and "Novo paciente").
  pinned?: Option[]
  // Search only once the list is opened, so a screen with many pickers doesn't query on load.
  lazy?: boolean
}

type PhoneOption = Option & { phone: string }

// Pinned options first, then the chosen Patient (if the search dropped them), then the search results.
function pickerOptions(results: readonly Patient[], chosen: PhoneOption | null, pinned: Option[]): PhoneOption[] {
  const found = results.map((p) => ({ value: String(p.id), label: p.name, phone: formatPhone(p.phone) }))
  const listed = chosen && !found.some((o) => o.value === chosen.value) ? [chosen, ...found] : found
  const pinnedValues = new Set(pinned.map((o) => o.value))
  return [...pinned.map((o) => ({ ...o, phone: '' })), ...listed.filter((o) => !pinnedValues.has(o.value))]
}

// Searches Patients on the server as the Dentist types (name, phone digits or card number).
export function PatientPicker({ initial, value, onChange, error, pinned = [], lazy = false, ...rest }: PickerProps) {
  const [search, setSearch] = useState(initial?.name ?? '')
  const [opened, setOpened] = useState(!lazy)
  // A pinned label in the box is a choice, not a search.
  const query = pinned.some((o) => o.label === search) ? '' : search.trim()
  const [debounced] = useDebouncedValue(query, SEARCH_DEBOUNCE_MS)
  // Remembered so the chosen Patient stays an option when a new search no longer lists them.
  const [chosen, setChosen] = useState<PhoneOption | null>(
    initial ? { value: String(initial.id), label: initial.name, phone: '' } : null,
  )
  const patients = useApiPatientsList(
    { search: debounced || undefined, page_size: PATIENT_OPTIONS },
    { query: { placeholderData: keepPreviousData, enabled: opened } },
  )

  const options = pickerOptions(patients.data?.results ?? [], chosen, pinned)
  const pinnedValues = new Set(pinned.map((o) => o.value))
  const phones = new Map(options.map((o) => [o.value, o.phone]))

  return (
    <Select
      label="Paciente"
      placeholder="Buscar por nome ou telefone"
      {...rest}
      searchable
      searchValue={search}
      onSearchChange={setSearch}
      onDropdownOpen={() => setOpened(true)}
      // The server already filtered by the search; show every result it sent.
      filter={({ options: all }) => all}
      data={options.map(({ value, label }) => ({ value, label }))}
      renderOption={({ option }) => (
        <span className={classes.patientOption}>
          <span>{option.label}</span>
          {phones.get(option.value) && <span className={`${classes.caption} ao-num`}>{phones.get(option.value)}</span>}
        </span>
      )}
      nothingFoundMessage={patients.isFetching ? 'Buscando…' : 'Nenhum paciente encontrado'}
      value={value}
      onChange={(next) => {
        setChosen(options.find((o) => o.value === next && !pinnedValues.has(o.value)) ?? null)
        onChange(
          next,
          patients.data?.results.find((p) => String(p.id) === next),
        )
      }}
      error={error ?? (patients.isError ? 'Não foi possível buscar os pacientes.' : undefined)}
    />
  )
}
