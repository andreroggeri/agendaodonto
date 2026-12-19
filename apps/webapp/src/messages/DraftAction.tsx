import { Button, Group, NumberInput, Select, Text, TextInput } from '@mantine/core'
import { useState } from 'react'
import type { Conversation, SuggestedReply, SuggestedReplyAction } from '../api/generated/model'
import { MAX_DURATION, MIN_DURATION } from '../agenda/appointments'
import { formatPhone } from '../patients/phone'
import { useAiScheduling } from './queries'
import {
  type ActionEdit,
  NEW_PATIENT,
  actionHold,
  actionLine,
  actionRan,
  actionSendBody,
  doneLine,
  editedAction,
  isRetimed,
  isTimed,
  patientOptions,
  slotInputs,
  slotStart,
} from './schedulingAction'
import classes from './Messages.module.css'

export type DraftActionState = {
  proposed: SuggestedReplyAction
  // As shown and sent: the proposal with her edits on top.
  action: SuggestedReplyAction
  edit: (change: ActionEdit) => void
  remove: () => void
}

type DraftActionProps = { state: DraftActionState; conversation: Conversation; busy: boolean }

// The Draft's scheduling action, above its text: what Enviar will do, its time and Patient to edit,
// and a way to send the text alone. `error`: why the last Enviar couldn't run it.
export function DraftAction({ state, conversation, busy, error }: DraftActionProps & { error?: string | null }) {
  const { action } = state
  const failed = error && (
    <p role="alert" className={classes.error}>
      {error} Nada foi enviado.
    </p>
  )
  if (actionRan(action)) {
    return (
      <div className={classes.draftAction}>
        <Text size="sm" fw={500} className="ao-num">
          {doneLine(action)}
        </Text>
        {failed}
      </div>
    )
  }
  const hold = actionHold(action)
  return (
    <div className={classes.draftAction}>
      <Group gap="xs" justify="space-between">
        <Text size="sm" fw={500} className="ao-num">
          {actionLine(action)}
        </Text>
        <Button size="xs" variant="subtle" disabled={busy} onClick={state.remove}>
          Remover ação
        </Button>
      </Group>
      {isTimed(action) && <SlotFields state={state} busy={busy} />}
      {action.type === 'book' && <PatientFields state={state} conversation={conversation} busy={busy} />}
      {failed}
      {hold && <p className={classes.error}>{hold} Remova a ação para enviar só o texto.</p>}
      {action.times_unverified && <p className={classes.warning}>Alguns horários não foram conferidos na agenda.</p>}
    </div>
  )
}

function SlotFields({ state, busy }: { state: DraftActionState; busy: boolean }) {
  // Kept here so clearing one input doesn't wipe the other.
  const [slot, setSlot] = useState(() => slotInputs(state.action.start))
  const change = (next: typeof slot) => {
    setSlot(next)
    state.edit({ start: slotStart(next.date, next.time) })
  }
  return (
    <div className={classes.actionFields}>
      <TextInput
        size="xs"
        label="Data"
        type="date"
        value={slot.date}
        disabled={busy}
        onChange={(e) => change({ ...slot, date: e.currentTarget.value })}
      />
      <TextInput
        size="xs"
        label="Horário"
        type="time"
        step={300}
        value={slot.time}
        disabled={busy}
        onChange={(e) => change({ ...slot, time: e.currentTarget.value })}
      />
      <NumberInput
        size="xs"
        label="Duração (min)"
        min={MIN_DURATION}
        max={MAX_DURATION}
        step={MIN_DURATION}
        allowDecimal={false}
        value={state.action.duration ?? ''}
        disabled={busy}
        onChange={(v) => state.edit({ duration: typeof v === 'number' ? v : null })}
      />
    </div>
  )
}

function PatientFields({ state, conversation, busy }: DraftActionProps) {
  const { action, proposed } = state
  const options = patientOptions(proposed, conversation.patients)
  const isNew = action.patient_id === null && (action.new_patient !== null || options === null)
  const picked =
    action.patient_id !== null ? String(action.patient_id) : action.new_patient !== null ? NEW_PATIENT : null
  return (
    <>
      {options && (
        <Select
          size="xs"
          label="Paciente"
          placeholder="Escolha o paciente"
          data={options}
          value={picked}
          allowDeselect={false}
          disabled={busy}
          onChange={(v) =>
            state.edit(
              v === NEW_PATIENT
                ? { patient_id: null, new_patient: proposed.new_patient ?? conversation.push_name }
                : { patient_id: Number(v), new_patient: null },
            )
          }
        />
      )}
      {isNew && (
        <div className={classes.actionFields}>
          <TextInput
            size="xs"
            label="Nome do paciente novo"
            maxLength={100}
            value={action.new_patient ?? ''}
            disabled={busy}
            onChange={(e) => state.edit({ new_patient: e.currentTarget.value })}
          />
          <TextInput
            size="xs"
            label="Telefone"
            className="ao-num"
            value={conversation.phone ? formatPhone(conversation.phone) : ''}
            readOnly
          />
        </div>
      )}
    </>
  )
}

// None when off. A removed one still shows once it ran: another tab may have run it.
const shownProposal = (enabled: boolean, action: SuggestedReplyAction | null | undefined, removed: boolean) =>
  enabled && action && (!removed || actionRan(action)) ? action : null

// The Draft has an action but the AI scheduling flag isn't known yet, so Enviar waits.
export type ActionUnknown = { failed: boolean; retry: () => void }

export function DraftActionUnknown({ unknown: p }: { unknown: ActionUnknown | null }) {
  if (!p) return null
  if (!p.failed) return <output className={classes.muted}>Carregando opções de agendamento…</output>
  return (
    <Group gap="xs">
      <p className={classes.error}>Não foi possível carregar as opções de agendamento.</p>
      <Button size="xs" variant="subtle" onClick={p.retry}>
        Tentar de novo
      </Button>
    </Group>
  )
}

// The active Draft's action as shown and as sent. Removal and edits are kept per Draft, so a new Draft
// shows its own.
export function useDraftAction(active: SuggestedReply | null) {
  const flag = useAiScheduling()
  const aiScheduling = flag.enabled
  const [removedFor, setRemovedFor] = useState<number>()
  const [edits, setEdits] = useState<{ id?: number; edit: ActionEdit }>({ edit: {} })
  const id = active?.id
  const removed = id !== undefined && removedFor === id
  const edit = id !== undefined && edits.id === id ? edits.edit : {}
  const proposed = shownProposal(aiScheduling === true, active?.action, removed)
  const ran = proposed !== null && actionRan(proposed)
  const action = proposed && (ran ? proposed : editedAction(proposed, edit))
  // Until the flag is known, a Draft with an action waits: sent without it, the backend refuses.
  const unknown = aiScheduling === undefined && Boolean(active?.action)
  const held = unknown || (action !== null && !ran && actionHold(action) !== null)
  const body = actionSendBody(aiScheduling === true, active?.action, removed, edit)
  const shown: DraftActionState | null =
    proposed && action
      ? {
          proposed,
          action,
          edit: (change) => setEdits((prev) => ({ id, edit: { ...(prev.id === id ? prev.edit : {}), ...change } })),
          remove: () => setRemovedFor(id),
        }
      : null
  return {
    shown,
    unknown: unknown ? ({ failed: flag.failed, retry: flag.retry } satisfies ActionUnknown) : null,
    held,
    body,
    // From the composer: the action only when it edits the active Draft, held while retimed with its own text.
    forSuggestion: (sendId: number | undefined, text: string) => {
      if (sendId === undefined || sendId !== id) return { held: false, stale: false, body: {} }
      const stale =
        proposed !== null && action !== null && isRetimed(proposed, action) && text.trim() === active?.draft_text.trim()
      return { held: held || stale, stale, body }
    },
  }
}
