import { Button, Group, Paper, Stack, Text, TextInput } from '@mantine/core'
import { type FormEvent, useState } from 'react'
import type { Conversation } from '../api/generated/model'
import { type ActionUnknown, DraftAction, type DraftActionState, DraftActionUnknown } from './DraftAction'
import { useSuggestionActions } from './queries'
import { isRetimed } from './schedulingAction'
import classes from './Messages.module.css'

type SuggestionCardProps = {
  conversation: Conversation
  sending: boolean
  // The Draft's scheduling action while it is on; null when off, absent or removed.
  action: DraftActionState | null
  // Set while the Draft has an action but the AI scheduling flag is still loading or failed.
  actionUnknown: ActionUnknown | null
  // The action can't run as it is (see `useDraftAction`): Enviar waits until it is removed.
  actionHeld: boolean
  sendError: string | null
  onSend: (id: number) => void
  onEdit: (id: number, text: string) => void
}

export function SuggestionCard(p: SuggestionCardProps) {
  const { conversation, sending } = p
  const suggestion = conversation.active_suggestion
  const { generate, dismiss } = useSuggestionActions()
  const [hintFor, setHintFor] = useState<number>()
  if (conversation.muted || (!suggestion && !conversation.awaiting_reply)) return null

  const busy = generate.isPending || dismiss.isPending || sending
  const generating = generate.isPending || (suggestion?.status === 'pending' && generate.data?.id === suggestion.id)
  const showHint = Boolean(suggestion && hintFor === suggestion.id)

  function requestSuggestion(hint = '') {
    dismiss.reset()
    generate.mutate({ id: conversation.id, data: { hint } }, { onSuccess: () => setHintFor(undefined) })
  }

  function dismissSuggestion(id: number) {
    generate.reset()
    dismiss.mutate({ id: conversation.id, suggestionId: id })
  }

  function submitHint(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const hint = new FormData(event.currentTarget).get('hint')
    requestSuggestion(typeof hint === 'string' ? hint.trim() : '')
  }

  return (
    <Paper component="section" aria-label="Sugestão de resposta" withBorder radius="lg" className={classes.suggestion}>
      <Stack gap="xs">
        <SuggestionStatus
          conversation={conversation}
          action={p.action}
          actionUnknown={p.actionUnknown}
          actionHeld={p.actionHeld}
          generating={generating}
          busy={busy}
          showHint={showHint}
          onSend={p.onSend}
          onEdit={p.onEdit}
          onToggleHint={() => setHintFor(showHint ? undefined : suggestion?.id)}
          onGenerate={() => requestSuggestion()}
          onDismiss={dismissSuggestion}
        />
        {showHint && (
          <form onSubmit={submitHint}>
            <Group gap="xs" align="flex-end">
              <TextInput
                key={hintFor}
                name="hint"
                label="Orientação para a sugestão"
                placeholder="Opcional"
                maxLength={600}
                className={classes.composerInput}
                disabled={busy}
              />
              <Button type="submit" size="xs" variant="light" disabled={busy}>
                Gerar sugestão
              </Button>
            </Group>
          </form>
        )}
        {(generate.isError || dismiss.isError || p.sendError) && (
          <p role="alert" className={classes.error}>
            {p.sendError ??
              (dismiss.isError ? 'Não foi possível descartar a sugestão.' : 'Não foi possível gerar a sugestão.')}
          </p>
        )}
      </Stack>
    </Paper>
  )
}

type SuggestionStatusProps = Pick<
  SuggestionCardProps,
  'conversation' | 'action' | 'actionUnknown' | 'actionHeld' | 'onSend' | 'onEdit'
> & {
  generating: boolean
  busy: boolean
  showHint: boolean
  onToggleHint: () => void
  onGenerate: () => void
  onDismiss: (id: number) => void
}

function SuggestionStatus(p: SuggestionStatusProps) {
  const { conversation, busy, showHint } = p
  const suggestion = conversation.active_suggestion
  if (p.generating) {
    return (
      <Text component="output" size="sm" className={classes.muted}>
        Gerando sugestão…
      </Text>
    )
  }
  if (suggestion?.status === 'ready') return <ReadyDraft {...p} id={suggestion.id} draft={suggestion.draft_text} />
  if (suggestion?.status === 'needs_dentist') {
    return (
      <Group gap="xs">
        <Text size="sm" className={classes.muted}>
          {suggestion.abstention_reason || 'Este caso precisa da sua avaliação.'}
        </Text>
        <Button size="xs" variant="subtle" aria-expanded={showHint} disabled={busy} onClick={p.onToggleHint}>
          Gerar com orientação
        </Button>
      </Group>
    )
  }

  const unavailable = suggestion?.status === 'unavailable'
  return (
    <Group gap="xs">
      {suggestion && (
        <Text component="output" size="sm" className={classes.muted}>
          {unavailable ? 'Sugestão indisponível no momento' : 'Preparando sugestão…'}
        </Text>
      )}
      <Button size="xs" variant="subtle" disabled={busy} onClick={p.onGenerate}>
        {unavailable ? 'Tentar novamente' : 'Gerar agora'}
      </Button>
    </Group>
  )
}

// A ready Draft: its scheduling action, text and the ways to send, edit, regenerate or drop it.
function ReadyDraft(p: SuggestionStatusProps & { id: number; draft: string }) {
  const { conversation, busy, showHint, id, draft } = p
  const canSend = !busy && Boolean(conversation.phone)
  const retimed = p.action !== null && isRetimed(p.action.proposed, p.action.action)
  return (
    <>
      <Text size="sm" fw={500}>
        Sugestão de resposta
      </Text>
      {p.action && <DraftAction key={id} state={p.action} conversation={conversation} busy={busy} />}
      {p.actionUnknown && <DraftActionUnknown {...p.actionUnknown} />}
      <Text size="sm" className={classes.suggestionText}>
        {draft}
      </Text>
      {retimed && <span className={classes.muted}>O horário mudou. Revise o texto antes de enviar.</span>}
      <Group gap="xs">
        {!retimed && (
          <Button
            size="xs"
            variant="light"
            aria-label="Enviar sugestão"
            disabled={!canSend || p.actionHeld}
            onClick={() => p.onSend(id)}
          >
            Enviar
          </Button>
        )}
        <Button size="xs" variant="default" disabled={!canSend} onClick={() => p.onEdit(id, draft)}>
          {retimed ? 'Revisar texto' : 'Editar'}
        </Button>
        <Button size="xs" variant="default" aria-expanded={showHint} disabled={busy} onClick={p.onToggleHint}>
          Regerar
        </Button>
        <Button size="xs" variant="subtle" disabled={busy} onClick={() => p.onDismiss(id)}>
          Descartar
        </Button>
      </Group>
    </>
  )
}
