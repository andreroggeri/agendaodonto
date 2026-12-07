import { Badge, Button, Group, Paper, Stack, Title } from '@mantine/core'
import { ArrowLeft, Mic } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { formatTime } from '../agenda/appointments'
import type { ChatMessage, Conversation } from '../api/generated/model'
import { formatPhone } from '../patients/phone'
import { iconSize } from '../tokens'
import { useConversationMessages } from './queries'
import classes from './Messages.module.css'

const MEDIA: Record<string, string> = {
  audioMessage: '🎵 Áudio — ouvir no WhatsApp',
  imageMessage: '📷 Imagem — ver no WhatsApp',
  documentMessage: '📄 Documento — ver no WhatsApp',
  videoMessage: '🎬 Vídeo — ver no WhatsApp',
}

export const mediaPlaceholder = (type: string) => MEDIA[type] ?? '📎 Mídia — ver no WhatsApp'

export const conversationTitle = (c: Conversation) =>
  c.patients.map((p) => p.name).join(', ') || c.push_name || (c.phone ? formatPhone(c.phone) : c.remote_jid)

export function ConversationThread(p: { conversation: Conversation; onBack?: () => void; phone: boolean }) {
  const endRef = useRef<HTMLDivElement>(null)
  const messagesQuery = useConversationMessages(p.conversation.id)
  const messages = messagesQuery.data ?? []

  const { isError, isLoading } = messagesQuery
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [p.conversation.id, messages.length])

  return (
    <Paper component="section" className={classes.panel} aria-label="Conversa">
      <Group gap="xs" wrap="wrap" component="header" className={classes.bar}>
        {p.phone && p.onBack && (
          <Button variant="subtle" size="xs" leftSection={<ArrowLeft size={iconSize.sm} />} onClick={p.onBack}>
            Voltar
          </Button>
        )}
        <Title order={3}>{conversationTitle(p.conversation)}</Title>
      </Group>
      <div className={classes.messages}>
        <StatusNote isError={isError} isLoading={isLoading} empty={messages.length === 0} noun="mensagens" />
        {messages.map((m) => (
          <article key={m.id} className={classes.bubble} data-from-me={m.from_me || undefined}>
            <MessageBody message={m} />
            <Group justify="flex-end" gap="xs" mt={4}>
              {m.is_reminder && (
                <Badge size="xs" variant="default">
                  Lembrete automático
                </Badge>
              )}
              <time className={`${classes.muted} ao-num`} dateTime={m.timestamp}>
                {formatTime(new Date(m.timestamp))}
              </time>
            </Group>
          </article>
        ))}
        <div ref={endRef} />
      </div>
    </Paper>
  )
}

export function StatusNote(p: { isError: boolean; isLoading: boolean; empty: boolean; noun: string }) {
  const msg = p.isError
    ? `Não foi possível carregar ${p.noun}.`
    : p.isLoading
      ? `Carregando ${p.noun}…`
      : p.empty
        ? `Sem ${p.noun} por aqui.`
        : ''
  return msg ? (
    <p role={p.isError ? 'alert' : undefined} className={classes.muted}>
      {msg}
    </p>
  ) : null
}

function MessageBody({ message }: { message: ChatMessage }) {
  if (message.type !== 'audioMessage') {
    return message.text ? (
      <p>{message.text}</p>
    ) : (
      <span className={classes.muted}>{mediaPlaceholder(message.type)}</span>
    )
  }
  if (message.transcript) {
    return (
      <Stack gap={4}>
        <Group gap={4}>
          <Mic size={iconSize.sm} aria-hidden />
          <span className={classes.muted}>Áudio transcrito</span>
        </Group>
        <p>{message.transcript}</p>
      </Stack>
    )
  }
  return (
    <span className={classes.muted}>
      {message.transcript_status === 'pending' ? '🎵 Transcrevendo áudio…' : mediaPlaceholder(message.type)}
    </span>
  )
}
