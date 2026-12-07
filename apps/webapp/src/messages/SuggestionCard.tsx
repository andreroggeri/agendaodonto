import { Button, Group, Paper, Stack, Text, TextInput } from '@mantine/core'
import { type FormEvent, useState } from 'react'
import type { Conversation } from '../api/generated/model'
import { useSuggestionActions } from './queries'
import classes from './Messages.module.css'

export function SuggestionCard(p: {
  conversation: Conversation
  sending: boolean
  sendError: string | null
  onSend: (id: number) => void
  onEdit: (id: number, text: string) => void
}) {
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

  function submitHint(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const hint = new FormData(event.currentTarget).get('hint')
    requestSuggestion(typeof hint === 'string' ? hint.trim() : '')
  }

  return (
    <Paper component="section" aria-label="Sugestão de resposta" withBorder radius="lg" className={classes.suggestion}>
      <Stack gap="xs">
        {generating ? (
          <Text component="output" size="sm" className={classes.muted}>
            Gerando sugestão…
          </Text>
        ) : suggestion?.status === 'ready' ? (
          <>
            <Text size="sm" fw={500}>
              Sugestão de resposta
            </Text>
            <Text size="sm" className={classes.suggestionText}>
              {suggestion.draft_text}
            </Text>
            <Group gap="xs">
              <Button
                size="xs"
                variant="light"
                aria-label="Enviar sugestão"
                disabled={busy || !conversation.phone}
                onClick={() => p.onSend(suggestion.id)}
              >
                Enviar
              </Button>
              <Button
                size="xs"
                variant="default"
                disabled={busy || !conversation.phone}
                onClick={() => p.onEdit(suggestion.id, suggestion.draft_text)}
              >
                Editar
              </Button>
              <Button
                size="xs"
                variant="default"
                aria-expanded={showHint}
                disabled={busy}
                onClick={() => setHintFor(showHint ? undefined : suggestion.id)}
              >
                Regerar
              </Button>
              <Button
                size="xs"
                variant="subtle"
                disabled={busy}
                onClick={() => {
                  generate.reset()
                  dismiss.mutate({ id: conversation.id, suggestionId: suggestion.id })
                }}
              >
                Descartar
              </Button>
            </Group>
          </>
        ) : suggestion?.status === 'needs_dentist' ? (
          <Group gap="xs">
            <Text size="sm" className={classes.muted}>
              {suggestion.abstention_reason || 'Este caso precisa da sua avaliação.'}
            </Text>
            <Button
              size="xs"
              variant="subtle"
              aria-expanded={showHint}
              disabled={busy}
              onClick={() => setHintFor(showHint ? undefined : suggestion.id)}
            >
              Gerar com orientação
            </Button>
          </Group>
        ) : (
          <Group gap="xs">
            {suggestion && (
              <Text component="output" size="sm" className={classes.muted}>
                {suggestion.status === 'unavailable' ? 'Sugestão indisponível no momento' : 'Preparando sugestão…'}
              </Text>
            )}
            <Button size="xs" variant="subtle" disabled={busy} onClick={() => requestSuggestion()}>
              {suggestion?.status === 'unavailable' ? 'Tentar novamente' : 'Gerar agora'}
            </Button>
          </Group>
        )}
        {showHint && !generating && (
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
