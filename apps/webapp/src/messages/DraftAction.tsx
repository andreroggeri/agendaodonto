import { Button, Group, Text } from '@mantine/core'
import { useState } from 'react'
import type { SuggestedReply, SuggestedReplyAction } from '../api/generated/model'
import { useAiScheduling } from './queries'
import { actionHold, actionLine, actionSendBody } from './schedulingAction'
import classes from './Messages.module.css'

// The Draft's scheduling action, above its text: what Enviar will do, and a way to send the text alone.
export function DraftAction(p: { action: SuggestedReplyAction; busy: boolean; onRemove: () => void }) {
  const hold = actionHold(p.action)
  return (
    <div className={classes.draftAction}>
      <Group gap="xs" justify="space-between">
        <Text size="sm" fw={500} className="ao-num">
          {actionLine(p.action)}
        </Text>
        <Button size="xs" variant="subtle" disabled={p.busy} onClick={p.onRemove}>
          Remover ação
        </Button>
      </Group>
      {hold && <p className={classes.error}>{hold} Remova a ação para enviar só o texto.</p>}
      {p.action.times_unverified && <p className={classes.warning}>Alguns horários não foram conferidos na agenda.</p>}
    </div>
  )
}

// The active Draft's action as shown and as sent. Removing it is kept per Draft, so a new Draft shows its own.
export function useDraftAction(active: SuggestedReply | null) {
  const aiScheduling = useAiScheduling()
  const [removedFor, setRemovedFor] = useState<number>()
  const removed = active !== null && removedFor === active.id
  const action = aiScheduling && !removed ? (active?.action ?? null) : null
  // Until the flag is known, a Draft with an action waits: sent without it, the backend refuses.
  const unknown = aiScheduling === undefined && Boolean(active?.action)
  const held = unknown || (action !== null && actionHold(action) !== null)
  const body = actionSendBody(aiScheduling === true, active?.action, removed)
  return {
    action,
    held,
    body,
    remove: () => setRemovedFor(active?.id),
    // A send from the composer carries the action only when it edits the active Draft.
    forSuggestion: (id: number | undefined) =>
      id !== undefined && id === active?.id ? { held, body } : { held: false, body: {} },
  }
}
