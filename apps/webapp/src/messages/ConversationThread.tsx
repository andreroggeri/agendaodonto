import { Badge, Button, Group, Paper, Stack, Textarea, Title } from '@mantine/core'
import { ArrowLeft, Bell, BellOff, Mic, RotateCw, Send } from 'lucide-react'
import { type FormEvent, type KeyboardEvent, type ReactNode, type UIEvent, useEffect, useRef, useState } from 'react'
import { formatTime } from '../agenda/appointments'
import { StatusBadge } from '../agenda/StatusBadge'
import { ApiError } from '../api/fetcher'
import type {
  ChatMessage,
  Conversation,
  ConversationAppointment,
  ConversationPatient,
  ReplyError,
  ReplyErrorCodeEnum,
} from '../api/generated/model'
import { formatPhone } from '../patients/phone'
import { iconSize } from '../tokens'
import { useConversationMessages, useRetryTranscription, useSendReply, useToggleMute } from './queries'
import classes from './Messages.module.css'

const MEDIA: Record<string, string> = {
  audioMessage: '🎵 Áudio — ouvir no WhatsApp',
  imageMessage: '📷 Imagem — ver no WhatsApp',
  documentMessage: '📄 Documento — ver no WhatsApp',
  videoMessage: '🎬 Vídeo — ver no WhatsApp',
}

const NEAR_BOTTOM_PX = 80

const REPLY_ERRORS: Record<ReplyErrorCodeEnum, string> = {
  no_whatsapp: 'Este número não tem WhatsApp.',
  messaging_unavailable: 'WhatsApp desconectado. Reconecte na aba WhatsApp para enviar.',
  messaging_timeout: 'O envio demorou demais. Tente novamente.',
  invalid_reply: 'Digite uma mensagem válida para enviar.',
  messaging_error: 'Não foi possível enviar pelo WhatsApp. Tente novamente.',
}

export const mediaPlaceholder = (type: string) => MEDIA[type] ?? '📎 Mídia — ver no WhatsApp'

export const conversationTitle = (c: Conversation) =>
  c.patients.map((p) => p.name).join(', ') || c.push_name || (c.phone ? formatPhone(c.phone) : c.remote_jid)

function formatShortDateTime(iso: string) {
  const d = new Date(iso)
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às ${formatTime(d)}`
}

function replyErrorMessage(error: unknown) {
  if (error instanceof ApiError && error.data && typeof error.data === 'object') {
    const data = error.data as Partial<ReplyError>
    if (data.code && data.code in REPLY_ERRORS) return REPLY_ERRORS[data.code]
    if (typeof data.detail === 'string' && data.detail) return data.detail
  }
  return 'Não foi possível enviar a mensagem. Tente novamente.'
}

export function ConversationThread(p: {
  conversation: Conversation
  onBack?: () => void
  phone: boolean
  composerSlot?: ReactNode
}) {
  const endRef = useRef<HTMLDivElement>(null)
  // Follow new messages only while the reader is at the bottom; reset when another thread opens.
  const follow = useRef({ id: p.conversation.id, atBottom: true })
  const messagesQuery = useConversationMessages(p.conversation.id)
  const toggleMute = useToggleMute()
  const retry = useRetryTranscription(p.conversation.id)
  const messages = messagesQuery.data ?? []

  const { isError, isLoading } = messagesQuery
  useEffect(() => {
    if (follow.current.id !== p.conversation.id) follow.current = { id: p.conversation.id, atBottom: true }
    if (follow.current.atBottom) endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [p.conversation.id, messages.length])
  const trackBottom = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    follow.current.atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX
  }

  const { conversation } = p
  return (
    <Paper component="section" className={classes.panel} data-phone={p.phone || undefined} aria-label="Conversa">
      <header className={classes.bar}>
        <Group gap="xs" justify="space-between" wrap="wrap">
          <Group gap="xs" wrap="wrap">
            {p.phone && p.onBack && (
              <Button variant="subtle" size="xs" leftSection={<ArrowLeft size={iconSize.sm} />} onClick={p.onBack}>
                Voltar
              </Button>
            )}
            <Title order={3}>{conversationTitle(conversation)}</Title>
          </Group>
          <Button
            variant="default"
            size="xs"
            radius="xl"
            leftSection={conversation.muted ? <Bell size={iconSize.sm} /> : <BellOff size={iconSize.sm} />}
            disabled={toggleMute.isPending}
            onClick={() => toggleMute.mutate({ id: conversation.id, data: { muted: !conversation.muted } })}
          >
            {conversation.muted ? 'Reativar' : 'Silenciar'}
          </Button>
        </Group>
        {conversation.patients.length > 0 && <PatientContextStrip patients={conversation.patients} />}
      </header>

      <div className={classes.messages} onScroll={trackBottom}>
        <StatusNote isError={isError} isLoading={isLoading} empty={messages.length === 0} noun="mensagens" />
        {messages.map((m) => (
          <article key={m.id} className={classes.bubble} data-from-me={m.from_me || undefined}>
            <MessageBody
              message={m}
              canRetry={!conversation.muted}
              retrying={retry.isPending && retry.variables?.messageId === String(m.id)}
              onRetry={() => retry.mutate({ id: conversation.id, messageId: String(m.id) })}
            />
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

      {p.composerSlot}
      <ReplyComposer key={conversation.id} conversation={conversation} />
    </Paper>
  )
}

function PatientContextStrip({ patients }: { patients: readonly ConversationPatient[] }) {
  return (
    <div className={classes.patientStrip} aria-label="Pacientes vinculados">
      {patients.map((pt) => (
        <div key={pt.id} className={classes.patientItem}>
          <Group gap="xs" wrap="wrap">
            <span className={classes.patientName}>{pt.name}</span>
            <span className={classes.muted}>{pt.dental_plan_name || 'Particular'}</span>
          </Group>
          <Group gap="xs" wrap="wrap">
            {pt.next_appointment && <AppointmentSummary label="Próxima" appointment={pt.next_appointment} />}
            {pt.recent_appointment && <AppointmentSummary label="Última" appointment={pt.recent_appointment} />}
          </Group>
        </div>
      ))}
    </div>
  )
}

function AppointmentSummary({ label, appointment }: { label: string; appointment: ConversationAppointment }) {
  return (
    <span className={`${classes.apptSummary} ao-num`}>
      <span className={classes.muted}>
        {label}: {formatShortDateTime(appointment.start)}
      </span>
      <StatusBadge status={appointment.status} />
    </span>
  )
}

function ReplyComposer({ conversation }: { conversation: Conversation }) {
  const [draft, setDraft] = useState('')
  const sendReply = useSendReply(conversation.id)
  const canSend = Boolean(conversation.phone && draft.trim() && !sendReply.isPending)

  function submit() {
    const text = draft.trim()
    if (!text || !conversation.phone || sendReply.isPending) return
    sendReply.mutate({ id: conversation.id, data: { text } }, { onSuccess: () => setDraft('') })
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    submit()
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
  }

  return (
    <form className={classes.composer} onSubmit={handleSubmit}>
      {sendReply.isError && (
        <p role="alert" className={classes.error}>
          {replyErrorMessage(sendReply.error)}
        </p>
      )}
      <div className={classes.composerRow}>
        <Textarea
          className={classes.composerInput}
          aria-label="Escreva uma resposta"
          placeholder={conversation.phone ? 'Escreva uma resposta…' : 'Conversa sem número para resposta'}
          autosize
          minRows={1}
          maxRows={4}
          value={draft}
          disabled={!conversation.phone || sendReply.isPending}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={handleKeyDown}
        />
        <Button
          type="submit"
          variant="filled"
          disabled={!canSend}
          loading={sendReply.isPending}
          rightSection={<Send size={iconSize.sm} aria-hidden />}
        >
          Enviar
        </Button>
      </div>
    </form>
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

function MessageBody(p: { message: ChatMessage; canRetry: boolean; retrying: boolean; onRetry: () => void }) {
  const { message } = p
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
  const showRetry = p.canRetry && message.transcript_status === 'failed' && message.source === 'live'
  return (
    <Group gap="xs" wrap="wrap">
      <span className={classes.muted}>
        {message.transcript_status === 'pending' ? '🎵 Transcrevendo áudio…' : mediaPlaceholder(message.type)}
      </span>
      {showRetry && (
        <Button
          variant="subtle"
          size="compact-xs"
          leftSection={<RotateCw size={iconSize.sm} aria-hidden />}
          disabled={p.retrying}
          onClick={p.onRetry}
        >
          Tentar novamente
        </Button>
      )}
    </Group>
  )
}
