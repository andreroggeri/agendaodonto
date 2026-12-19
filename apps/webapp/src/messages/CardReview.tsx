import { Button, Group, Modal, Paper, SegmentedControl, Stack, Text, UnstyledButton } from '@mantine/core'
import { Check, IdCard, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { PatientPicker } from '../agenda/AppointmentFormModal'
import { ApiError } from '../api/fetcher'
import { getApiCardReadsPhotoUrl } from '../api/generated/endpoints'
import { SexEnum, type CardRead, type CardReadSaveRequest, type CardReviewError } from '../api/generated/model'
import { iconSize } from '../tokens'
import { useCardReview } from './queries'
import classes from './Messages.module.css'

const API_URL = import.meta.env.VITE_API_URL ?? ''

// "0012345678901234" → "0012 3456 7890 1234"
const formatCardNumber = (n: string) => n.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ')

// "2015-04-03" → "03/04/2015"
const formatBirthDate = (iso: string) => iso.split('-').reverse().join('/')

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

// Mirrors the backend's _plan_refusal (apps/backend/cards/review.py): the plan can't be fixed from the card.
const planUnknown = (read: CardRead) => !read.dental_plan || read.plan_name === 'outra'

function blockedReason(read: CardRead, choice: Choice, sex: string) {
  if (planUnknown(read)) return 'Convênio não cadastrado.'
  if (choice === null) return read.save_blocked_reason ?? 'Escolha o paciente.'
  if (choice === NEW && !sex) return 'Escolha o sexo.'
  // The server's reason covers the read as matched; any other pick is the dentist's call.
  return choice === defaultChoice(read) ? read.save_blocked_reason : null
}

function saveBody(choice: Choice, sex: string): CardReadSaveRequest | undefined {
  if (choice === NEW) return { new_patient: { sex: sex as SexEnum } }
  return choice === null ? undefined : { patient_id: choice }
}

function errorMessage(error: unknown) {
  const detail = error instanceof ApiError ? (error.data as Partial<CardReviewError> | undefined)?.detail : undefined
  return typeof detail === 'string' && detail ? detail : 'Não foi possível concluir. Tente novamente.'
}

// The review card for an Insurance card photo. Pending shows the read; saved or ignored collapse to one line.
export function CardReview({ read, conversationId }: { read: CardRead; conversationId: number }) {
  const { save, ignore } = useCardReview(conversationId)
  const [choice, setChoice] = useState<Choice>(() => defaultChoice(read))
  const [sex, setSex] = useState<string>(read.sex_guess)
  if (read.status === 'saved' || read.status === 'ignored') {
    return (
      <Group gap={4} wrap="nowrap">
        <IdCard size={iconSize.sm} aria-hidden />
        <span className={classes.muted}>
          {read.status === 'saved'
            ? `Carteirinha salva em ${read.patient?.name ?? 'paciente'}`
            : 'Carteirinha ignorada'}
        </span>
      </Group>
    )
  }

  const busy = save.isPending || ignore.isPending
  const error = save.error ?? ignore.error
  const blocked = blockedReason(read, choice, sex)
  const fields = readFields(read, <CardPatientPicker read={read} choice={choice} onChange={setChoice} />)
  return (
    <Paper component="section" aria-label="Carteirinha detectada" withBorder radius="lg" className={classes.cardRead}>
      <Stack gap="xs">
        <Text size="sm" fw={500}>
          Carteirinha detectada
        </Text>
        <div className={classes.cardReadBody}>
          <CardPhoto read={read} />
          <dl className={classes.cardReadFields}>
            {fields.map(([label, value]) => (
              <div key={label}>
                <dt className={classes.muted}>{label}:</dt> <dd className="ao-num">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
        {choice === NEW && <SexToggle id={`card-read-${read.id}-sex`} value={sex} onChange={setSex} />}
        <Group gap="xs" justify="flex-end">
          {blocked && <span className={classes.muted}>{blocked}</span>}
          <Button
            size="xs"
            variant="light"
            leftSection={<Check size={iconSize.sm} aria-hidden />}
            disabled={busy || Boolean(blocked)}
            loading={save.isPending}
            onClick={() => {
              ignore.reset()
              save.mutate({ id: read.id, data: saveBody(choice, sex) })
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

function readFields(read: CardRead, patient: ReactNode): [string, ReactNode][] {
  return [
    ['Paciente', patient],
    ['Convênio', read.dental_plan?.name || read.plan_text_read || '—'],
    ['Nº', read.card_number ? formatCardNumber(read.card_number) : '—'],
    ['Nascimento', read.birth_date ? formatBirthDate(read.birth_date) : '—'],
  ]
}

function CardPatientPicker(p: { read: CardRead; choice: Choice; onChange: (choice: Choice) => void }) {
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
      onChange={(v) => p.onChange(v === null || v === NEW ? v : Number(v))}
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
