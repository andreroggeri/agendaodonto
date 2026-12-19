import { Button, Group, Modal, Paper, Stack, Text, UnstyledButton } from '@mantine/core'
import { Check, IdCard, X } from 'lucide-react'
import { useState } from 'react'
import { ApiError } from '../api/fetcher'
import { getApiCardReadsPhotoUrl } from '../api/generated/endpoints'
import type { CardRead, CardReviewError } from '../api/generated/model'
import { iconSize } from '../tokens'
import { useCardReview } from './queries'
import classes from './Messages.module.css'

const API_URL = import.meta.env.VITE_API_URL ?? ''

// "0012345678901234" → "0012 3456 7890 1234"
const formatCardNumber = (n: string) => n.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ')

// "2015-04-03" → "03/04/2015"
const formatBirthDate = (iso: string) => iso.split('-').reverse().join('/')

function errorMessage(error: unknown) {
  const detail = error instanceof ApiError ? (error.data as Partial<CardReviewError> | undefined)?.detail : undefined
  return typeof detail === 'string' && detail ? detail : 'Não foi possível concluir. Tente novamente.'
}

// The review card for an Insurance card photo. Pending shows the read; saved or ignored collapse to one line.
export function CardReview({ read, conversationId }: { read: CardRead; conversationId: number }) {
  const { save, ignore } = useCardReview(conversationId)
  if (read.status === 'saved' || read.status === 'ignored') {
    return (
      <Group gap={4} wrap="nowrap">
        <IdCard size={iconSize.sm} aria-hidden />
        <span className={classes.muted}>
          {read.status === 'saved'
            ? `Carteirinha salva em ${read.patient?.name ?? 'paciente'}`
            : 'Carteirinha ignorada'}
        </span>
      </Group>
    )
  }

  const busy = save.isPending || ignore.isPending
  const error = save.error ?? ignore.error
  const blocked = read.save_blocked_reason
  const fields: [string, string][] = [
    ['Paciente', read.patient?.name ?? '—'],
    ['Convênio', read.dental_plan?.name || read.plan_text_read || '—'],
    ['Nº', read.card_number ? formatCardNumber(read.card_number) : '—'],
    ['Nascimento', read.birth_date ? formatBirthDate(read.birth_date) : '—'],
  ]
  return (
    <Paper component="section" aria-label="Carteirinha detectada" withBorder radius="lg" className={classes.cardRead}>
      <Stack gap="xs">
        <Text size="sm" fw={500}>
          Carteirinha detectada
        </Text>
        <div className={classes.cardReadBody}>
          <CardPhoto read={read} />
          <dl className={classes.cardReadFields}>
            {fields.map(([label, value]) => (
              <div key={label}>
                <dt className={classes.muted}>{label}:</dt> <dd className="ao-num">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
        <Group gap="xs" justify="flex-end">
          {blocked && <span className={classes.muted}>{blocked}</span>}
          <Button
            size="xs"
            variant="light"
            leftSection={<Check size={iconSize.sm} aria-hidden />}
            disabled={busy || Boolean(blocked)}
            loading={save.isPending}
            onClick={() => {
              ignore.reset()
              save.mutate({ id: read.id })
            }}
          >
            Salvar
          </Button>
          <Button
            size="xs"
            variant="default"
            leftSection={<X size={iconSize.sm} aria-hidden />}
            disabled={busy}
            loading={ignore.isPending}
            onClick={() => {
              save.reset()
              ignore.mutate({ id: read.id })
            }}
          >
            Ignorar
          </Button>
        </Group>
        {Boolean(error) && (
          <p role="alert" className={classes.error}>
            {errorMessage(error)}
          </p>
        )}
      </Stack>
    </Paper>
  )
}

function CardPhoto({ read }: { read: CardRead }) {
  const [failed, setFailed] = useState(false)
  const [zoomed, setZoomed] = useState(false)
  if (!read.photo_available || failed) {
    return <span className={`${classes.muted} ${classes.cardReadThumb}`}>Foto expirada</span>
  }
  const src = `${API_URL}${getApiCardReadsPhotoUrl(read.id)}`
  return (
    <>
      <UnstyledButton aria-label="Ampliar foto da carteirinha" onClick={() => setZoomed(true)}>
        <img src={src} alt="Foto da carteirinha" className={classes.cardReadThumb} onError={() => setFailed(true)} />
      </UnstyledButton>
      <Modal opened={zoomed} onClose={() => setZoomed(false)} title="Foto da carteirinha" size="xl" centered>
        <img
          src={src}
          alt="Foto da carteirinha ampliada"
          className={classes.cardReadZoom}
          onError={() => {
            setZoomed(false)
            setFailed(true)
          }}
        />
      </Modal>
    </>
  )
}
