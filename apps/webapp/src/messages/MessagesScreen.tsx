import { Paper, SegmentedControl, Stack, TextInput, Title } from '@mantine/core'
import { useDebouncedValue, useMediaQuery } from '@mantine/hooks'
import { Search } from 'lucide-react'
import { useState } from 'react'
import { formatTime, sameDay } from '../agenda/appointments'
import type { ApiConversationsListFilter, Conversation, ConversationLastMessage } from '../api/generated/model'
import { iconSize, media } from '../tokens'
import { ConversationThread, conversationTitle, mediaPlaceholder, StatusNote } from './ConversationThread'
import { useConversations } from './queries'
import classes from './Messages.module.css'

const FILTERS = [
  { value: 'awaiting_reply', label: 'Aguardando' },
  { value: 'all', label: 'Todas' },
  { value: 'muted', label: 'Silenciadas' },
]

const previewOf = (m: ConversationLastMessage | null) => (m ? m.text || m.transcript || mediaPlaceholder(m.type) : '')

function listTime(iso: string | null) {
  if (!iso) return ''
  const d = new Date(iso)
  return sameDay(d, new Date()) ? formatTime(d) : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
}

function resolveActive(list: readonly Conversation[], id: number | null, autoOpen: boolean, phone: boolean) {
  return (id !== null ? list.find((c) => c.id === id) : undefined) ?? (phone && !autoOpen ? null : (list[0] ?? null))
}

export function MessagesScreen(p: { initialPatientId?: number; initialConversationId?: number }) {
  const phone = useMediaQuery(media.phone, false, { getInitialValueInEffect: false })
  const [query, setQuery] = useState<{ filter: ApiConversationsListFilter; search: string; patientId?: number }>({
    filter: p.initialPatientId || p.initialConversationId ? 'all' : 'awaiting_reply',
    search: '',
    patientId: p.initialPatientId,
  })
  const [debouncedSearch] = useDebouncedValue(query.search, 250)
  const [selection, setSelection] = useState({
    id: p.initialConversationId ?? null,
    autoOpen: Boolean(p.initialPatientId),
  })

  const listQuery = useConversations({ filter: query.filter, search: debouncedSearch, patientId: query.patientId })
  const conversations = listQuery.data ?? []
  const active = resolveActive(conversations, selection.id, selection.autoOpen, phone)

  if (phone && active) {
    return <ConversationThread conversation={active} onBack={() => setSelection({ id: null, autoOpen: false })} phone />
  }

  const list = (
    <ConversationList
      conversations={conversations}
      isError={listQuery.isError}
      isLoading={listQuery.isLoading}
      query={query}
      activeId={active?.id ?? null}
      onChange={(patch) => setQuery((q) => ({ ...q, ...patch, patientId: undefined }))}
      onSelect={(id) => setSelection({ id, autoOpen: false })}
    />
  )

  return (
    <Stack gap="md">
      <Title order={1}>Mensagens</Title>
      {phone ? (
        list
      ) : (
        <div className={classes.split}>
          {list}
          <DesktopThread active={active} />
        </div>
      )}
    </Stack>
  )
}

function DesktopThread({ active }: { active: Conversation | null }) {
  if (active) return <ConversationThread conversation={active} phone={false} />
  return (
    <Paper component="section" className={classes.panel} p="xl">
      <p className={classes.muted}>Selecione uma conversa para ver as mensagens.</p>
    </Paper>
  )
}

function ConversationList(p: {
  conversations: readonly Conversation[]
  isError: boolean
  isLoading: boolean
  query: { filter: ApiConversationsListFilter; search: string }
  activeId: number | null
  onChange: (patch: { filter?: ApiConversationsListFilter; search?: string }) => void
  onSelect: (id: number) => void
}) {
  return (
    <Paper component="aside" className={classes.panel} aria-label="Conversas">
      <Stack gap="xs" className={classes.bar}>
        <TextInput
          aria-label="Buscar conversas"
          placeholder="Buscar por paciente ou telefone…"
          leftSection={<Search size={iconSize.sm} aria-hidden />}
          value={p.query.search}
          onChange={(e) => p.onChange({ search: e.currentTarget.value })}
        />
        <SegmentedControl
          size="xs"
          radius="xl"
          fullWidth
          aria-label="Filtros de conversa"
          value={p.query.filter}
          data={FILTERS}
          onChange={(v) => p.onChange({ filter: v as ApiConversationsListFilter })}
        />
      </Stack>
      <div className={classes.scroll}>
        <StatusNote isError={p.isError} isLoading={p.isLoading} empty={p.conversations.length === 0} noun="conversas" />
        {p.conversations.map((c) => (
          <button
            key={c.id}
            type="button"
            className={classes.row}
            data-selected={p.activeId === c.id || undefined}
            onClick={() => p.onSelect(c.id)}
          >
            <span className={classes.line}>
              <span>{conversationTitle(c)}</span>
              <span className={`${classes.muted} ao-num`}>{listTime(c.last_message_at)}</span>
            </span>
            <span className={classes.line}>
              <span className={classes.muted}>{previewOf(c.last_message)}</span>
              {c.awaiting_reply && <span className={classes.dot} aria-label="Aguardando resposta" />}
            </span>
          </button>
        ))}
      </div>
    </Paper>
  )
}
