import { Button, Group, Modal, Text } from '@mantine/core'
import { useRef, useState } from 'react'
import { parseApiErrors } from '../api/form-errors'
import { FormError } from './FormError'

type Props = {
  title: string
  // What is being deleted, as shown in "Excluir <name>?"; null closes the modal.
  name: string | null
  deleting: boolean
  onConfirm: () => Promise<unknown>
  onClose: () => void
}

// Asks before a delete that can't be undone. A failed delete stays open with the error.
export function ConfirmDeleteModal({ title, name, deleting, onConfirm, onClose }: Props) {
  const [error, setError] = useState<string | null>(null)
  // Keep the name on screen while the modal fades out after `name` turns null.
  const [shown, setShown] = useState(name)
  if (name !== null && name !== shown) setShown(name)

  // True for the whole onConfirm, including any refresh after the delete itself.
  const [confirming, setConfirming] = useState(false)
  // Bumped on every close, so a delete that finishes after its dialog closed leaves the next one alone.
  const opening = useRef(0)

  const close = () => {
    opening.current += 1
    setError(null)
    setConfirming(false)
    onClose()
  }

  const confirm = async () => {
    if (confirming) return
    const mine = opening.current
    setConfirming(true)
    setError(null)
    try {
      await onConfirm()
      if (mine === opening.current) close()
    } catch (e) {
      if (mine !== opening.current) return
      setError(parseApiErrors(e, []).formError)
      setConfirming(false)
    }
  }

  return (
    <Modal opened={name !== null} onClose={close} title={title} centered withCloseButton={false}>
      <Text>
        Excluir <strong>{shown}</strong>? Isso não pode ser desfeito.
      </Text>
      {error && <FormError message={error} />}
      <Group justify="flex-end" mt="lg" gap="sm">
        <Button variant="default" onClick={close}>
          Cancelar
        </Button>
        <Button color="var(--ao-danger)" loading={deleting || confirming} onClick={() => void confirm()}>
          Excluir
        </Button>
      </Group>
    </Modal>
  )
}
