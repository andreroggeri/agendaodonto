import { Button, Group, Modal, Paper, Skeleton, Text, Title } from '@mantine/core'
import { QRCodeSVG } from 'qrcode.react'
import { useState } from 'react'
import { useApiWhatsappLogout, useApiWhatsappQr } from '../api/generated/endpoints'
import { FormError } from '../components/FormError'
import { formatPhone } from '../patients/phone'
import {
  BANNER_POLL_MS,
  PAIRING_POLL_MS,
  isConnected,
  messagingErrorText,
  useRefreshWhatsApp,
  useWhatsAppStatus,
} from './queries'
import classes from './WhatsApp.module.css'

const QR_SIZE = 240

export function WhatsAppScreen() {
  // Poll fast until paired, then slowly to notice a drop.
  const status = useWhatsAppStatus((query) => (isConnected(query) ? BANNER_POLL_MS : PAIRING_POLL_MS), { retry: false })
  // Spin only on a manual retry, not on every background poll.
  const [retrying, setRetrying] = useState(false)
  const retry = () => {
    setRetrying(true)
    void status.refetch().finally(() => setRetrying(false))
  }

  return (
    <div className={classes.page}>
      <Title order={1}>WhatsApp</Title>
      <Text c="dimmed" mt="xs">
        Os lembretes saem por este WhatsApp.
      </Text>

      <Paper className={classes.card} aria-busy={status.isPending}>
        {status.isPending ? (
          <div className={classes.section} aria-label="Carregando WhatsApp">
            <Skeleton height="1.25em" width="40%" radius="sm" />
            <Skeleton height="1em" width="70%" radius="sm" />
          </div>
        ) : status.isError ? (
          <div className={classes.section} role="alert">
            <StateTitle tone="down">WhatsApp indisponível</StateTitle>
            <Text size="sm">{messagingErrorText(status.error)}</Text>
            <Button variant="default" onClick={retry} loading={retrying}>
              Tentar de novo
            </Button>
          </div>
        ) : status.data.state === 'connected' ? (
          <Connected phone={status.data.phone} />
        ) : status.data.state === 'qr' ? (
          <Pairing />
        ) : (
          <div className={classes.section}>
            <StateTitle tone="waiting">Conectando…</StateTitle>
            <Text size="sm" c="dimmed">
              Isso leva alguns segundos.
            </Text>
          </div>
        )}
      </Paper>
    </div>
  )
}

function StateTitle({ tone, children }: { tone: 'up' | 'waiting' | 'down'; children: string }) {
  return (
    <div className={classes.stateTitle}>
      <span className={classes.dot} data-tone={tone} aria-hidden />
      <Title order={2} className={classes.stateName}>
        {children}
      </Title>
    </div>
  )
}

function Connected({ phone }: { phone: string | null }) {
  const [confirming, setConfirming] = useState(false)
  const logout = useApiWhatsappLogout()
  const refresh = useRefreshWhatsApp()

  const close = () => {
    logout.reset()
    setConfirming(false)
  }
  const disconnect = () =>
    logout.mutate(undefined, {
      onSuccess: () => {
        setConfirming(false)
        void refresh()
      },
    })

  return (
    <div className={classes.section}>
      <StateTitle tone="up">Conectado</StateTitle>
      {phone && <Text c="dimmed">{formatPhone(`+${phone}`)}</Text>}
      <Button variant="default" className={classes.start} onClick={() => setConfirming(true)}>
        Desconectar
      </Button>

      <Modal opened={confirming} onClose={close} title="Desconectar WhatsApp" centered withCloseButton={false}>
        <Text>Os lembretes param de sair até você conectar de novo pelo código QR.</Text>
        {logout.isError && <FormError message={messagingErrorText(logout.error)} />}
        <Group justify="flex-end" mt="lg" gap="sm">
          <Button variant="default" onClick={close}>
            Cancelar
          </Button>
          <Button color="var(--ao-danger)" loading={logout.isPending} onClick={disconnect}>
            Desconectar
          </Button>
        </Group>
      </Modal>
    </div>
  )
}

function Pairing() {
  // The QR expires every few seconds; this poll stops when the screen leaves the "qr" state.
  const qr = useApiWhatsappQr({ query: { retry: false, refetchInterval: PAIRING_POLL_MS } })
  const code = qr.data?.qr

  return (
    <div className={classes.section}>
      <StateTitle tone="waiting">Aguardando conexão</StateTitle>
      <ol className={classes.steps}>
        <li>Abra o WhatsApp no celular do consultório.</li>
        <li>Toque em Mais opções ou Configurações e depois em Dispositivos conectados.</li>
        <li>Toque em Conectar dispositivo e aponte a câmera para o código.</li>
      </ol>
      <div className={classes.qr}>
        {code ? (
          // An <svg> cannot be an <img>; role="img" is how an SVG gets a text name.
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
          <QRCodeSVG value={code} size={QR_SIZE} marginSize={2} role="img" aria-label="Código QR do WhatsApp" />
        ) : qr.isError ? (
          <Text size="sm" role="alert">
            {messagingErrorText(qr.error)}
          </Text>
        ) : (
          <Skeleton height={QR_SIZE} width={QR_SIZE} aria-label="Gerando código QR" />
        )}
      </div>
    </div>
  )
}
