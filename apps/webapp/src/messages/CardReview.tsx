import { Badge, Button, Group, Modal, Paper, SegmentedControl, Stack, Text, UnstyledButton } from '@mantine/core'
import { Check, IdCard, Pencil, RotateCw, X } from 'lucide-react'
import { useState } from 'react'
import { PatientPicker } from '../agenda/AppointmentFormModal'
import { ApiError } from '../api/fetcher'
import { getApiCardReadsPhotoUrl } from '../api/generated/endpoints'
import {
  SexEnum,
  type CardRead,
  type CardReadPatient,
  type CardReadSaveRequest,
  type CardReviewError,
  type Patient,
} from '../api/generated/model'
import { iconSize } from '../tokens'
import {
  CardValueRows,
  formatBirthDate,
  planUnknown,
  valueErrors,
  valuesOf,
  valuesToSave,
  type CardValues,
} from './CardValueRows'
import { useCardReview } from './queries'
import classes from './Messages.module.css'

const API_URL = import.meta.env.VITE_API_URL ?? ''

const NEW = 'new'
const SEX_OPTIONS = [
  { value: SexEnum.F, label: 'Feminino' },
  { value: SexEnum.M, label: 'Masculino' },
]

// Who Salvar writes to: an existing Patient's id, a new Patient, or nobody picked yet (a tie).
type Choice = number | typeof NEW | null

function defaultChoice(read: CardRead): Choice {
  if (read.match_kind === 'new') return NEW
  if (read.match_kind === 'tie') return null
  return read.patient?.id ?? null
}

// Pinned above the Patient search: a tie's candidates, or the matched Patient, then "Novo paciente".
function pinnedOptions(read: CardRead) {
  const patients = read.match_kind === 'tie' ? read.candidates : read.patient ? [read.patient] : []
  const name = read.beneficiary_name.trim()
  return [
    ...patients.map((p) => ({
      value: String(p.id),
      label: p.birth_date ? `${p.name} · ${formatBirthDate(p.birth_date)}` : p.name,
    })),
    { value: NEW, label: name ? `Novo paciente — ${name}` : 'Novo paciente' },
  ]
}

// Mirrors the backend's _plan_refusal (apps/backend/cards/review.py): no Dental plan until she picks one.
function blockedReason(read: CardRead, choice: Choice, sex: string, values: CardValues) {
  if (values.plan === null) return 'Convênio não cadastrado.'
  if (choice === null) return read.save_blocked_reason ?? 'Escolha o paciente.'
  if (choice === NEW && !sex) return 'Escolha o sexo.'
  // The server's reason covers the read as matched; any other pick is the dentist's call.
  // For an unknown plan its reason was the plan, which she has picked by now.
  return choice === defaultChoice(read) && !planUnknown(read) ? read.save_blocked_reason : null
}

function saveBody(choice: Choice, sex: string, read: CardRead, values: CardValues): CardReadSaveRequest | undefined {
  const edited = valuesToSave(read, values)
  const who = choice === NEW ? { new_patient: { sex: sex as SexEnum } } : choice === null ? {} : { patient_id: choice }
  const body = edited ? { ...who, values: edited } : who
  return Object.keys(body).length ? body : undefined
}

// A Patient picked from the search, in the payload's shape, so the card can compare their values.
const fromSearch = (p: Patient): CardReadPatient => ({
  id: p.id,
  name: p.name,
  birth_date: p.birth_date ?? null,
  dental_plan: p.dental_plan == null ? null : { id: p.dental_plan, name: p.dental_plan_name ?? '' },
  card_number: p.card_number ?? '',
})

// The Patient Salvar writes to, with their current values; null for a new Patient or no pick yet.
function chosenPatient(read: CardRead, choice: Choice, searched: CardReadPatient | null) {
  if (typeof choice !== 'number') return null
  return [read.patient, ...read.candidates, searched].find((p) => p?.id === choice) ?? null
}

function errorMessage(error: unknown) {
  const detail = error instanceof ApiError ? (error.data as Partial<CardReviewError> | undefined)?.detail : undefined
  return typeof detail === 'string' && detail ? detail : 'Não foi possível concluir. Tente novamente.'
}

// A failed read shows only while it is being retried or can be retried; a muted chat gets no retry, as for audio.
export const cardReadShown = (read: CardRead, canRetry: boolean) =>
  read.status !== 'failed' || read.retrying || (read.retry_available && canRetry)

// The review card for an Insurance card photo. Pending shows the read; saved or ignored collapse to one line.
export function CardReview({ read, conversationId }: { read: CardRead; conversationId: number }) {
  if (read.status === 'pending') return <PendingCard read={read} conversationId={conversationId} />
  if (read.status === 'failed') return <FailedRead read={read} conversationId={conversationId} />
  return (
    <Group gap={4} wrap="nowrap">
      <IdCard size={iconSize.sm} aria-hidden />
      <span className={classes.muted}>{doneNote(read)}</span>
    </Group>
  )
}

function doneNote(read: CardRead) {
  if (read.status === 'ignored') return 'Carteirinha ignorada'
  const name = read.patient?.name ?? 'paciente'
  // Auto-saved: the Patient already had these values, so there was nothing to review.
  return read.auto_saved ? `Carteirinha já cadastrada em ${name}` : `Carteirinha salva em ${name}`
}

// The read failed (AI busy or down). Tentar novamente reads the kept photo again; the thread's poll shows the result.
function FailedRead({ read, conversationId }: { read: CardRead; conversationId: number }) {
  const { retry } = useCardReview(conversationId)
  if (read.retrying) {
    return (
      <Group gap={4} wrap="nowrap">
        <IdCard size={iconSize.sm} aria-hidden />
        <span className={classes.muted}>Lendo a carteirinha…</span>
      </Group>
    )
  }
  return (
    <Stack gap={4}>
      <Group gap="xs" wrap="wrap">
        <Group gap={4} wrap="nowrap">
          <IdCard size={iconSize.sm} aria-hidden />
          <span className={classes.muted}>Não foi possível ler a carteirinha</span>
        </Group>
        <Button
          variant="subtle"
          size="compact-xs"
          leftSection={<RotateCw size={iconSize.sm} aria-hidden />}
          disabled={retry.isPending}
          onClick={() => retry.mutate({ id: read.id })}
        >
          Tentar novamente
        </Button>
      </Group>
      {retry.isError && (
        <p role="alert" className={classes.error}>
          {errorMessage(retry.error)}
        </p>
      )}
    </Stack>
  )
}

function PendingCard({ read, conversationId }: { read: CardRead; conversationId: number }) {
  const { save, ignore } = useCardReview(conversationId)
  const [choice, setChoice] = useState<Choice>(() => defaultChoice(read))
  const [searched, setSearched] = useState<CardReadPatient | null>(null)
  const [sex, setSex] = useState<string>(read.sex_guess)
  const [editing, setEditing] = useState(false)
  const [values, setValues] = useState<CardValues>(() => valuesOf(read))

  const busy = save.isPending || ignore.isPending
  const error = save.error ?? ignore.error
  const blocked = blockedReason(read, choice, sex, values)
  const invalid = Object.keys(valueErrors(values)).length > 0
  return (
    <Paper component="section" aria-label="Carteirinha detectada" withBorder radius="lg" className={classes.cardRead}>
      <Stack gap="xs">
        <CardTitle expired={read.expired} onEdit={editing ? null : () => setEditing(true)} />
        <div className={classes.cardReadBody}>
          <CardPhoto read={read} />
          <dl className={classes.cardReadFields}>
            <div>
              <dt className={classes.muted}>Paciente:</dt>{' '}
              <dd>
                <CardPatientPicker read={read} choice={choice} onChange={setChoice} onSearched={setSearched} />
              </dd>
            </div>
            <CardValueRows
              read={read}
              values={values}
              onChange={setValues}
              editing={editing}
              patient={chosenPatient(read, choice, searched)}
            />
          </dl>
        </div>
        {choice === NEW && <SexToggle id={`card-read-${read.id}-sex`} value={sex} onChange={setSex} />}
        <Group gap="xs" justify="flex-end">
          {blocked && <span className={classes.muted}>{blocked}</span>}
          <Button
            size="xs"
            variant="light"
            leftSection={<Check size={iconSize.sm} aria-hidden />}
            disabled={busy || invalid || Boolean(blocked)}
            loading={save.isPending}
            onClick={() => {
              ignore.reset()
              save.mutate({ id: read.id, data: saveBody(choice, sex, read, values) })
            }}
          >
            Salvar
          </Button>
          <Button
            size="xs"
            variant="default"
            leftSection={<X size={iconSize.sm} aria-hidden />}
            disabled={busy}
            loading={ignore.isPending}
            onClick={() => {
              save.reset()
              ignore.mutate({ id: read.id })
            }}
          >
            Ignorar
          </Button>
        </Group>
        {Boolean(error) && (
          <p role="alert" className={classes.error}>
            {errorMessage(error)}
          </p>
        )}
      </Stack>
    </Paper>
  )
}

// The title, the "vencida" badge for an expired card, and Editar until she starts editing.
function CardTitle({ expired, onEdit }: { expired: boolean; onEdit: (() => void) | null }) {
  return (
    <Group gap="xs">
      <Text size="sm" fw={500}>
        Carteirinha detectada
      </Text>
      {expired && (
        <Badge size="sm" variant="light" className={classes.cardReadExpired}>
          vencida
        </Badge>
      )}
      {onEdit && (
        <Button
          size="xs"
          variant="subtle"
          ml="auto"
          leftSection={<Pencil size={iconSize.sm} aria-hidden />}
          onClick={onEdit}
        >
          Editar
        </Button>
      )}
    </Group>
  )
}

type PickerProps = {
  read: CardRead
  choice: Choice
  onChange: (choice: Choice) => void
  onSearched: (patient: CardReadPatient) => void
}

function CardPatientPicker(p: PickerProps) {
  return (
    <PatientPicker
      lazy
      label={undefined}
      aria-label="Paciente"
      size="xs"
      placeholder="Buscar paciente"
      initial={null}
      pinned={pinnedOptions(p.read)}
      value={p.choice === null ? null : String(p.choice)}
      onChange={(v, found) => {
        if (found) p.onSearched(fromSearch(found))
        p.onChange(v === null || v === NEW ? v : Number(v))
      }}
      allowDeselect={false}
      className={classes.cardReadPicker}
    />
  )
}

function SexToggle({ id, value, onChange }: { id: string; value: string; onChange: (sex: string) => void }) {
  return (
    <Group gap="xs">
      <span className={classes.muted} id={id}>
        Sexo:
      </span>
      <SegmentedControl
        size="xs"
        radius="xl"
        aria-labelledby={id}
        value={value}
        data={SEX_OPTIONS}
        onChange={onChange}
      />
    </Group>
  )
}

function CardPhoto({ read }: { read: CardRead }) {
  const [failed, setFailed] = useState(false)
  const [zoomed, setZoomed] = useState(false)
  if (!read.photo_available || failed) {
    return <span className={`${classes.muted} ${classes.cardReadThumb}`}>Foto expirada</span>
  }
  const src = `${API_URL}${getApiCardReadsPhotoUrl(read.id)}`
  return (
    <>
      <UnstyledButton aria-label="Ampliar foto da carteirinha" onClick={() => setZoomed(true)}>
        <img src={src} alt="Foto da carteirinha" className={classes.cardReadThumb} onError={() => setFailed(true)} />
      </UnstyledButton>
      <Modal opened={zoomed} onClose={() => setZoomed(false)} title="Foto da carteirinha" size="xl" centered>
        <img
          src={src}
          alt="Foto da carteirinha ampliada"
          className={classes.cardReadZoom}
          onError={() => {
            setZoomed(false)
            setFailed(true)
          }}
        />
      </Modal>
    </>
  )
}
