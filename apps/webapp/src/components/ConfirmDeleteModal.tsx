import { Button, Group, Modal, Text } from '@mantine/core'
import { useState } from 'react'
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

  const close = () => {
    setError(null)
    onClose()
  }

  const confirm = async () => {
    setError(null)
    try {
      await onConfirm()
      close()
    } catch (e) {
      setError(parseApiErrors(e, []).formError)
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
        <Button color="var(--ao-danger)" loading={deleting} onClick={() => void confirm()}>
          Excluir
        </Button>
      </Group>
    </Modal>
  )
}
