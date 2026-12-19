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
  SendMessageRequest,
  SuggestedReplyAction,
} from '../api/generated/model'
import { formatPhone } from '../patients/phone'
import { iconSize } from '../tokens'
import { type DraftActionState, useDraftAction } from './DraftAction'
import {
  useConversationMessages,
  useRetryTranscription,
  useSendReply,
  useSendSuggestion,
  useToggleMute,
} from './queries'
import classes from './Messages.module.css'
import {
  type ActionEdit,
  type Delivery,
  appointmentNotice,
  deliveryOf,
  lessSure,
  sendFailure,
} from './schedulingAction'
import { SuggestionCard } from './SuggestionCard'
import { CardReview, cardReadShown } from './CardReview'

const MEDIA: Record<string, string> = {
  audioMessage: '🎵 Áudio — ouvir no WhatsApp',
  imageMessage: '📷 Imagem — ver no WhatsApp',
  documentMessage: '📄 Documento — ver no WhatsApp',
  videoMessage: '🎬 Vídeo — ver no WhatsApp',
}

const NEAR_BOTTOM_PX = 80

export const mediaPlaceholder = (type: string) => MEDIA[type] ?? '📎 Mídia — ver no WhatsApp'

export const conversationTitle = (c: Conversation) =>
  c.patients.map((p) => p.name).join(', ') || c.push_name || (c.phone ? formatPhone(c.phone) : c.remote_jid)

function formatShortDateTime(iso: string) {
  const d = new Date(iso)
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às ${formatTime(d)}`
}

function replyErrorMessage(error: unknown) {
  const detail = error instanceof ApiError ? (error.data as Partial<ReplyError> | undefined)?.detail : undefined
  return typeof detail === 'string' && detail ? detail : 'Não foi possível enviar a mensagem. Tente novamente.'
}

const hasStatus = (error: unknown, status: number) => error instanceof ApiError && error.status === status

const CHECK_DELIVERY = 'A mensagem anterior pode já ter sido entregue. Confira no WhatsApp antes de enviar novamente.'

// A timed-out send may have been delivered, so its warning outlives the suggestion it came from.
function composerAlert(error: unknown, maybeSent: string | null) {
  if (!error) return maybeSent
  if (hasStatus(error, 409)) {
    return maybeSent
      ? CHECK_DELIVERY
      : 'Esta sugestão mudou. O texto foi preservado. Envie novamente como resposta manual.'
  }
  return hasStatus(error, 504) ? maybeSent : replyErrorMessage(error)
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
  const retry = useRetryTranscription()
  const { reset: resetRetry } = retry
  // Every in-flight retry, not only the latest, so a pending one cannot be clicked again.
  const [retrying, setRetrying] = useState<ReadonlySet<number>>(new Set())
  const startRetry = (messageId: number) => {
    setRetrying((ids) => new Set(ids).add(messageId))
    void retry
      .mutateAsync({ id: p.conversation.id, messageId: String(messageId) })
      .catch(() => {}) // The mutation's own error state shows the alert.
      .finally(() =>
        setRetrying((ids) => {
          const next = new Set(ids)
          next.delete(messageId)
          return next
        }),
      )
  }
  const messages = messagesQuery.data ?? []

  const { isError, isLoading } = messagesQuery
  useEffect(() => {
    resetRetry()
  }, [p.conversation.id, resetRetry])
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
      <ThreadHeader conversation={conversation} phone={p.phone} onBack={p.onBack} />

      <div className={classes.messages} onScroll={trackBottom}>
        <StatusNote isError={isError} isLoading={isLoading} empty={messages.length === 0} noun="mensagens" />
        {messages.map((m) => (
          <article key={m.id} className={classes.bubble} data-from-me={m.from_me || undefined}>
            <MessageBody
              message={m}
              conversationId={conversation.id}
              canRetry={!conversation.muted}
              retrying={retrying.has(m.id)}
              onRetry={() => startRetry(m.id)}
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
        {retry.isError && (
          <p role="alert" className={classes.error}>
            Não foi possível transcrever o áudio. Tente novamente.
          </p>
        )}
        <div ref={endRef} />
      </div>

      <ReplyComposer key={conversation.id} conversation={conversation} composerSlot={p.composerSlot} />
    </Paper>
  )
}

function ThreadHeader({
  conversation,
  phone,
  onBack,
}: {
  conversation: Conversation
  phone: boolean
  onBack?: () => void
}) {
  const toggleMute = useToggleMute()
  const { reset: resetMute } = toggleMute
  useEffect(() => {
    resetMute()
  }, [conversation.id, resetMute])
  return (
    <header className={classes.bar}>
      <Group gap="xs" justify="space-between" wrap="wrap">
        <Group gap="xs" wrap="wrap">
          {phone && onBack && (
            <Button variant="subtle" size="xs" leftSection={<ArrowLeft size={iconSize.sm} />} onClick={onBack}>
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
      {toggleMute.isError && (
        <p role="alert" className={classes.error}>
          Não foi possível atualizar a conversa. Tente novamente.
        </p>
      )}
    </header>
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

// A failed card send: a booking error goes by the action (or the card's alert once the action is gone); a
// timeout is said by the composer, as the Draft is closed.
function splitCardError(error: unknown, hasAction: boolean) {
  if (!error || hasStatus(error, 504)) return { sendError: null, actionError: null }
  const { actionError } = sendFailure(error)
  if (!actionError) return { sendError: replyErrorMessage(error), actionError: null }
  return hasAction ? { sendError: null, actionError } : { sendError: actionError, actionError: null }
}

// What the card says about the last failed send of the active Draft. Each send resets the other, so at most one
// has failed. A composer send that carried the action puts its booking error by the action too.
function cardErrorsFor(
  card: { isError: boolean; error: unknown; variables?: { suggestionId: number } },
  composer: { error: unknown; variables?: { data: SendMessageRequest } },
  activeId: number | undefined,
  hasAction: boolean,
) {
  const cardErrors = splitCardError(
    card.isError && card.variables?.suggestionId === activeId ? card.error : null,
    hasAction,
  )
  const data = composer.variables?.data
  const carried = hasAction && data?.suggestion_id === activeId && data?.action
  return carried
    ? { ...cardErrors, actionError: cardErrors.actionError ?? sendFailure(composer.error).actionError }
    : cardErrors
}

// Changing or removing the action answers the last booking error.
function resettingOnChange(shown: DraftActionState | null, reset: () => void): DraftActionState | null {
  return (
    shown && {
      ...shown,
      edit: (change: ActionEdit) => {
        reset()
        shown.edit(change)
      },
      remove: () => {
        reset()
        shown.remove()
      },
    }
  )
}

function ReplyComposer({ conversation, composerSlot }: { conversation: Conversation; composerSlot?: ReactNode }) {
  const [draft, setDraft] = useState('')
  const [suggestionId, setSuggestionId] = useState<number>()
  const [maybeSent, setMaybeSent] = useState<string | null>(null)
  // The action ran but the message failed: said here, as the card may be gone by now. What it did is kept
  // apart from what is known of the delivery, which a later failure can make less sure.
  const [ran, setRan] = useState<{ type?: SuggestedReplyAction['type']; appointment: ConversationAppointment }>()
  const [delivery, setDelivery] = useState<Delivery>('unsent')
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const sendReply = useSendReply()
  const sendSuggestion = useSendSuggestion()
  const sending = sendReply.isPending || sendSuggestion.isPending
  const draftAction = useDraftAction(conversation.active_suggestion)
  const editAction = draftAction.forSuggestion(suggestionId, draft)
  const canSend = Boolean(conversation.phone && draft.trim() && !sending && !editAction.held)
  const cardErrors = cardErrorsFor(
    sendSuggestion,
    sendReply,
    conversation.active_suggestion?.id,
    draftAction.shown !== null,
  )
  const shownAction = resettingOnChange(draftAction.shown, () => {
    sendSuggestion.reset()
    sendReply.reset()
  })

  function sendFailed(error: unknown, type: SuggestedReplyAction['type'] | undefined) {
    const failed = deliveryOf(error)
    if (failed === 'maybe') setMaybeSent(replyErrorMessage(error))
    const { appointment } = sendFailure(error)
    // A different Appointment starts its own notice; a retry of the same one can only get less sure.
    const fresh = appointment ? appointment.id !== ran?.appointment.id : false
    setDelivery((prev) => (fresh ? failed : lessSure(prev, failed)))
    // Kept through later failed retries: only a successful send clears it.
    if (appointment) setRan({ type, appointment })
  }

  function sent() {
    setMaybeSent(null)
    setRan(undefined)
    setDelivery('unsent')
  }

  function sendFromCard(id: number) {
    sendReply.reset()
    sendSuggestion.mutate(
      { id: conversation.id, suggestionId: id, data: draftAction.body },
      {
        onSuccess: () => {
          sent()
          if (suggestionId !== id) return
          setDraft('')
          setSuggestionId(undefined)
        },
        onError: (error) => sendFailed(error, draftAction.body.action?.type),
      },
    )
  }

  function submit() {
    if (!canSend) return
    sendSuggestion.reset()
    sendReply.mutate(
      {
        id: conversation.id,
        data: { text: draft.trim(), suggestion_id: suggestionId, ...editAction.body },
      },
      {
        onSuccess: () => {
          sent()
          setDraft('')
          setSuggestionId(undefined)
        },
        onError: (error) => {
          sendFailed(error, editAction.body.action?.type)
          if (hasStatus(error, 409)) setSuggestionId(undefined)
        },
      },
    )
  }

  function editSuggestion(id: number, text: string) {
    sendReply.reset()
    setDraft(text)
    setSuggestionId(id)
    inputRef.current?.focus()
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

  const alert = composerAlert(sendReply.error, maybeSent)
  const ranNotice = ran && appointmentNotice(ran.type, ran.appointment, delivery)
  const composer = (
    <form className={classes.composer} onSubmit={handleSubmit}>
      {[ranNotice, alert].map(
        (text) =>
          text && (
            <p key={text} role="alert" className={classes.error}>
              {text}
            </p>
          ),
      )}
      {editAction.stale && <p className={classes.muted}>A ação mudou. Revise o texto antes de enviar.</p>}
      <div className={classes.composerRow}>
        <Textarea
          ref={inputRef}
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
  return (
    <>
      {composerSlot ?? (
        <SuggestionCard
          conversation={conversation}
          sending={sending}
          action={shownAction}
          actionUnknown={draftAction.unknown}
          actionHeld={draftAction.held}
          sendError={cardErrors.sendError}
          actionError={cardErrors.actionError}
          onSend={sendFromCard}
          onEdit={editSuggestion}
        />
      )}
      {composer}
    </>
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

function MessageBody(p: {
  message: ChatMessage
  conversationId: number
  canRetry: boolean
  retrying: boolean
  onRetry: () => void
}) {
  const { message } = p
  // A failed read with nothing to do (photo gone, AI off, muted chat) keeps the plain placeholder.
  if (message.card_read && cardReadShown(message.card_read, p.canRetry)) {
    return (
      <Stack gap="xs">
        <CardReview read={message.card_read} conversationId={p.conversationId} />
        {message.text && <p>{message.text}</p>}
      </Stack>
    )
  }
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
