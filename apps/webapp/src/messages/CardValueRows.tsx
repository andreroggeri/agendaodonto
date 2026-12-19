import { Button, Select, Stack, TextInput } from '@mantine/core'
import { Plus } from 'lucide-react'
import type { Dispatch, ReactNode, SetStateAction } from 'react'
import { parseApiErrors } from '../api/form-errors'
import { useApiDentalPlansCreate, useApiDentalPlansList } from '../api/generated/endpoints'
import type { CardRead, CardReadPatient, CardValuesRequest, DentalPlan } from '../api/generated/model'
import { useRefreshDentalPlans } from '../dental-plans/queries'
import { iconSize } from '../tokens'
import classes from './Messages.module.css'

// "0012345678901234" → "0012 3456 7890 1234"
const formatCardNumber = (n: string) => n.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ')

// "2015-04-03" → "03/04/2015"
export const formatBirthDate = (iso: string) => iso.split('-').reverse().join('/')

// Like the backend's card_key: letters and digits only, any case.
const cardKey = (n: string) => n.replace(/[\W_]/g, '').toLowerCase()

// Same message as the Patient form's check on the server.
const FUTURE_BIRTH_DATE = 'A data de nascimento não pode ser no futuro.'

// What Salvar saves: the read's values as she left them. `plan` is a Dental plan id.
export type CardValues = { plan: string | null; number: string; birth: string }

// A plan read as "outra" (or not on file) has no Dental plan until she picks or creates one.
export const planUnknown = (read: CardRead) => !read.dental_plan || read.plan_name === 'outra'
// A plan read as "outra" with its text: she can pick or create the Dental plan without Editar.
const otherPlanText = (read: CardRead) => (read.plan_name === 'outra' ? read.plan_text_read.trim() : '')

export const valuesOf = (read: CardRead): CardValues => ({
  plan: read.dental_plan && !planUnknown(read) ? String(read.dental_plan.id) : null,
  number: read.card_number,
  birth: read.birth_date ?? '',
})

// Only what she changed, as Salvar's `values`.
export function valuesToSave(read: CardRead, v: CardValues): CardValuesRequest | undefined {
  const original = valuesOf(read)
  const out: CardValuesRequest = {}
  if (v.plan !== null && v.plan !== original.plan) out.dental_plan_id = Number(v.plan)
  if (v.number.trim() !== original.number) out.card_number = v.number.trim()
  if (v.birth !== original.birth) out.birth_date = v.birth || null
  return Object.keys(out).length ? out : undefined
}

const today = () => new Date().toLocaleDateString('en-CA')

// Checked like the Patient form; the card number's 50-character limit is the input's maxLength.
export function valueErrors(v: CardValues): { birth?: string } {
  return v.birth && v.birth > today() ? { birth: FUTURE_BIRTH_DATE } : {}
}

type Change = [now: string, next: string] | null

// "Atual → Novo" only when the Patient has a value and the card's differs. An empty card value never overwrites.
const change = (now: string | null | undefined, next: string, same: boolean): Change =>
  now && next && !same ? [now, next] : null

function planNameOf(read: CardRead, plan: string | null, plans: readonly DentalPlan[]) {
  if (plan !== null && plan === String(read.dental_plan?.id)) return read.dental_plan?.name ?? ''
  return plans.find((p) => String(p.id) === plan)?.name ?? ''
}

function changesFor(patient: CardReadPatient | null, v: CardValues, planName: string) {
  const number = v.number.trim()
  return {
    plan: change(patient?.dental_plan?.name, planName, String(patient?.dental_plan?.id) === v.plan),
    number: change(
      patient?.card_number && formatCardNumber(patient.card_number),
      number && formatCardNumber(number),
      cardKey(patient?.card_number ?? '') === cardKey(number),
    ),
    birth: change(
      patient?.birth_date && formatBirthDate(patient.birth_date),
      v.birth && formatBirthDate(v.birth),
      patient?.birth_date === v.birth,
    ),
  }
}

// Shown for an empty value: "ilegível" when the read couldn't make it out.
const emptyText = (read: CardRead, field: string) => (read.unreadable.includes(field) ? 'ilegível' : '—')

function emptyHint(read: CardRead, field: string): ReactNode {
  if (field === 'card_number') return <mark className={classes.cardReadWarn}>Confira o número na foto</mark>
  return read.unreadable.includes(field) ? <span className={classes.muted}>peça outra foto</span> : null
}

type RowsProps = {
  read: CardRead
  values: CardValues
  // A state setter: updates apply to the latest values, so late async results don't undo edits.
  onChange: Dispatch<SetStateAction<CardValues>>
  editing: boolean
  // The Patient Salvar writes to, to show what changes; null for a new Patient.
  patient: CardReadPatient | null
}

// The plan, card number and birth date rows: the read values, or inputs while editing.
export function CardValueRows({ read, values, onChange, editing, patient }: RowsProps) {
  const plans = useApiDentalPlansList({ query: { enabled: editing || !!otherPlanText(read) } }).data ?? []
  const set = (patch: Partial<CardValues>) => onChange((latest) => ({ ...latest, ...patch }))
  const planName = planNameOf(read, values.plan, plans)
  const changes = changesFor(patient, values, planName)
  const number = values.number.trim()
  return (
    <>
      <ValueRow
        label="Convênio"
        shown={planName || read.plan_text_read || emptyText(read, 'plan')}
        input={
          (editing || !!otherPlanText(read)) && (
            <PlanInput
              read={read}
              value={values.plan}
              plans={plans}
              onChange={(plan) => set({ plan })}
              // A created plan only fills the plan, and not when she picked another one meanwhile.
              onCreated={(plan) => onChange((latest) => (latest.plan === null ? { ...latest, plan } : latest))}
            />
          )
        }
        change={changes.plan}
        hint={values.plan === null && emptyHint(read, 'plan')}
      />
      <ValueRow
        label="Nº"
        shown={number ? formatCardNumber(number) : emptyText(read, 'card_number')}
        input={
          editing && (
            <TextInput
              size="xs"
              aria-label="Número da carteirinha"
              className={classes.cardReadPicker}
              maxLength={50}
              autoComplete="off"
              value={values.number}
              onChange={(e) => set({ number: e.currentTarget.value })}
            />
          )
        }
        change={changes.number}
        hint={!number && emptyHint(read, 'card_number')}
      />
      <ValueRow
        label="Nascimento"
        shown={values.birth ? formatBirthDate(values.birth) : emptyText(read, 'birth_date')}
        input={
          editing && (
            <TextInput
              size="xs"
              type="date"
              aria-label="Data de nascimento"
              className={classes.cardReadPicker}
              max={today()}
              value={values.birth}
              error={valueErrors(values).birth}
              onChange={(e) => set({ birth: e.currentTarget.value })}
            />
          )
        }
        change={changes.birth}
        hint={!values.birth && emptyHint(read, 'birth_date')}
      />
    </>
  )
}

type RowProps = { label: string; shown: string; input: ReactNode; change: Change; hint: ReactNode }

function ValueRow({ label, shown, input, change: diff, hint }: RowProps) {
  return (
    <div>
      <dt className={classes.muted}>{label}:</dt>{' '}
      <dd className="ao-num">
        {input || (diff ? null : shown)}
        {diff && (
          <span className={classes.cardReadNote}>
            Atual: {diff[0]} → Novo: {diff[1]}
          </span>
        )}
        {hint && <span className={classes.cardReadNote}>{hint}</span>}
      </dd>
    </div>
  )
}

function createError(error: unknown) {
  if (!error) return undefined
  const { fieldErrors, formError } = parseApiErrors(error, ['name'])
  return fieldErrors.name ?? formError
}

type PlanInputProps = {
  read: CardRead
  value: string | null
  plans: readonly DentalPlan[]
  onChange: (plan: string) => void
  onCreated: (plan: string) => void
}

// Pick a Dental plan; for a plan read as "outra", also create it from the text read, in one tap.
function PlanInput({ read, value, plans, onChange, onCreated }: PlanInputProps) {
  const refresh = useRefreshDentalPlans()
  // Mutation-level onSuccess is awaited: the button stays busy until the list has the plan and it's selected.
  const create = useApiDentalPlansCreate({
    mutation: {
      onSuccess: async (plan) => {
        await refresh()
        onCreated(String(plan.id))
      },
    },
  })
  const text = otherPlanText(read)
  return (
    <Stack gap={4} className={classes.cardReadPicker}>
      <Select
        size="xs"
        aria-label="Convênio"
        placeholder="Escolher convênio"
        description={text ? `Lido: ${text}` : undefined}
        data={plans.map((p) => ({ value: String(p.id), label: p.name }))}
        searchable
        nothingFoundMessage="Nenhum convênio encontrado"
        allowDeselect={false}
        value={value}
        onChange={(v) => {
          if (!v) return
          create.reset()
          onChange(v)
        }}
        error={createError(create.error)}
      />
      {text && value === null && (
        <Button
          size="xs"
          variant="subtle"
          leftSection={<Plus size={iconSize.sm} aria-hidden />}
          loading={create.isPending}
          onClick={() => create.mutate({ data: { name: text } })}
        >
          Criar convênio {text}
        </Button>
      )}
    </Stack>
  )
}
