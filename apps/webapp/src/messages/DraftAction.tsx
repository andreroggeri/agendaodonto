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
  actionSendBody,
  editedAction,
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
// and a way to send the text alone.
export function DraftAction({ state, conversation, busy }: DraftActionProps) {
  const { action } = state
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
      {hold && <p className={classes.error}>{hold} Remova a ação para enviar só o texto.</p>}
      {action.times_unverified && <p className={classes.warning}>Alguns horários não foram conferidos na agenda.</p>}
    </div>
  )
}

// The Draft has an action but the AI scheduling flag isn't known yet, so Enviar waits.
export type ActionUnknown = { failed: boolean; retry: () => void }

export function DraftActionUnknown(p: ActionUnknown) {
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

// The active Draft's action as shown and as sent. Removing it is kept per Draft, so a new Draft shows its own.
export function useDraftAction(active: SuggestedReply | null) {
  const flag = useAiScheduling()
  const aiScheduling = flag.enabled
  const [removedFor, setRemovedFor] = useState<number>()
  const [edits, setEdits] = useState<{ id?: number; edit: ActionEdit }>({ edit: {} })
  const id = active?.id
  const removed = id !== undefined && removedFor === id
  const edit = id !== undefined && edits.id === id ? edits.edit : {}
  const proposed = aiScheduling && !removed ? (active?.action ?? null) : null
  const action = proposed && editedAction(proposed, edit)
  // Until the flag is known, a Draft with an action waits: sent without it, the backend refuses.
  const unknown = aiScheduling === undefined && Boolean(active?.action)
  const held = unknown || (action !== null && actionHold(action) !== null)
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
    action,
    unknown: unknown ? ({ failed: flag.failed, retry: flag.retry } satisfies ActionUnknown) : null,
    held,
    body,
    // A send from the composer carries the action only when it edits the active Draft.
    forSuggestion: (sendId: number | undefined) =>
      sendId !== undefined && sendId === id ? { held, body } : { held: false, body: {} },
  }
}
