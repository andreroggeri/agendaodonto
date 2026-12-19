import { ActionIcon, Button, Group, Modal, Paper, Skeleton, Stack, Text, TextInput, Title } from '@mantine/core'
import { useForm } from '@mantine/form'
import { useMediaQuery } from '@mantine/hooks'
import { useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import {
  getApiSettingsTimeOffListQueryKey,
  useApiSettingsTimeOffCreate,
  useApiSettingsTimeOffDestroy,
  useApiSettingsTimeOffList,
  useApiSettingsTimeOffUpdate,
} from '../api/generated/endpoints'
import type { TimeOff } from '../api/generated/model'
import { useApiSubmit } from '../api/use-api-submit'
import { ConfirmDeleteModal } from '../components/ConfirmDeleteModal'
import { FormError } from '../components/FormError'
import { iconSize, media } from '../tokens'
import classes from './Settings.module.css'
import {
  describeTimeOff,
  EMPTY_TIME_OFF,
  LABEL_MAX_LENGTH,
  toRequest,
  toValues,
  upcomingTimeOff,
  validateTimeOff,
} from './time-off'

// The time off being edited, 'new' for a new one, or null when the dialog is closed.
type Editing = TimeOff | 'new' | null

export function TimeOffSection() {
  const list = useApiSettingsTimeOffList({ query: { select: (data) => upcomingTimeOff(data) } })
  const [editing, setEditing] = useState<Editing>(null)
  const [deleting, setDeleting] = useState<TimeOff | null>(null)

  return (
    <Paper mt="xl" p="lg" aria-busy={list.isPending}>
      <Title order={2}>Ausências</Title>
      <Text size="sm" c="dimmed" mt="xs">
        Férias, cursos e outros dias em que você não atende.
      </Text>
      {list.isError && (
        <Stack align="flex-start" gap="sm" mt="lg">
          <Text role="alert">Não foi possível {list.data ? 'atualizar' : 'carregar'} as ausências.</Text>
          <Button variant="default" loading={list.isFetching} onClick={() => void list.refetch()}>
            Tentar de novo
          </Button>
        </Stack>
      )}
      {list.data ? (
        <>
          {list.data.length === 0 ? (
            <Text c="dimmed" mt="lg">
              Nenhuma ausência marcada.
            </Text>
          ) : (
            <ul className={classes.timeOffList}>
              {list.data.map((t) => {
                const summary = describeTimeOff(t)
                return (
                  <li key={t.id} className={classes.timeOff}>
                    <Text className={`${classes.timeOffText} ao-num`}>{summary}</Text>
                    <ActionIcon
                      variant="subtle"
                      color="gray"
                      className={classes.timeOffIcon}
                      aria-label={`Editar ausência ${summary}`}
                      onClick={() => setEditing(t)}
                    >
                      <Pencil size={iconSize.md} aria-hidden />
                    </ActionIcon>
                    <ActionIcon
                      variant="subtle"
                      color="gray"
                      className={classes.timeOffIcon}
                      aria-label={`Excluir ausência ${summary}`}
                      onClick={() => setDeleting(t)}
                    >
                      <Trash2 size={iconSize.md} aria-hidden />
                    </ActionIcon>
                  </li>
                )
              })}
            </ul>
          )}
          <Button
            variant="default"
            mt="lg"
            leftSection={<Plus size={iconSize.sm} aria-hidden />}
            onClick={() => setEditing('new')}
          >
            Adicionar ausência
          </Button>
        </>
      ) : list.isError ? null : (
        <Stack gap="md" mt="lg" aria-label="Carregando ausências">
          <Skeleton height="2.5em" />
          <Skeleton height="2.5em" />
        </Stack>
      )}
      <TimeOffFormModal editing={editing} onClose={() => setEditing(null)} />
      <DeleteTimeOffModal timeOff={deleting} onClose={() => setDeleting(null)} />
    </Paper>
  )
}

function useRefreshTimeOff() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: getApiSettingsTimeOffListQueryKey() })
}

function TimeOffFormModal({ editing, onClose }: { editing: Editing; onClose: () => void }) {
  const phone = useMediaQuery(media.phone, false, { getInitialValueInEffect: false })
  // Keep the form on screen while the dialog fades out after `editing` turns null.
  const [shown, setShown] = useState(editing)
  if (editing !== null && editing !== shown) setShown(editing)
  const existing = shown !== null && shown !== 'new' ? shown : null
  // Bumped on every close, so a save that finishes after its dialog closed leaves the next one alone.
  const session = useRef(0)
  const close = () => {
    session.current += 1
    onClose()
  }
  // Called when a save starts; the returned function closes this dialog only if it is still open.
  const closeAfterSave = () => {
    const mine = session.current
    return () => {
      if (mine === session.current) close()
    }
  }

  return (
    <Modal
      opened={editing !== null}
      onClose={close}
      title={existing ? 'Editar ausência' : 'Nova ausência'}
      fullScreen={phone}
      centered
    >
      {shown !== null && (
        <TimeOffForm key={existing?.id ?? 'new'} timeOff={existing} onCancel={close} closeAfterSave={closeAfterSave} />
      )}
    </Modal>
  )
}

type FormProps = { timeOff: TimeOff | null; onCancel: () => void; closeAfterSave: () => () => void }

function TimeOffForm({ timeOff, onCancel, closeAfterSave }: FormProps) {
  const refresh = useRefreshTimeOff()
  const create = useApiSettingsTimeOffCreate()
  const update = useApiSettingsTimeOffUpdate()
  const form = useForm({ initialValues: timeOff ? toValues(timeOff) : EMPTY_TIME_OFF, validate: validateTimeOff })
  // The last day follows the first until she picks the last day herself.
  const linked = useRef(!timeOff || timeOff.start_date === timeOff.end_date)

  const { onSubmit, formError } = useApiSubmit(form, async (values) => {
    const done = closeAfterSave()
    const data = toRequest(values, timeOff)
    if (timeOff) await update.mutateAsync({ id: timeOff.id, data })
    else await create.mutateAsync({ data })
    await refresh()
    done()
  })

  const startDate = form.getInputProps('start_date')
  const endDate = form.getInputProps('end_date')
  return (
    <form onSubmit={onSubmit} noValidate>
      <Stack gap="md">
        <TextInput
          label="Descrição"
          placeholder="Férias, curso, congresso…"
          maxLength={LABEL_MAX_LENGTH}
          autoComplete="off"
          {...form.getInputProps('label')}
        />
        <div className={classes.formRow}>
          <TextInput
            label="Primeiro dia"
            type="date"
            {...startDate}
            onChange={(event) => {
              const value = event.currentTarget.value
              const end = form.getValues().end_date
              startDate.onChange(value)
              if (linked.current || !end || end < value) form.setFieldValue('end_date', value)
            }}
          />
          <TextInput label="A partir de" type="time" step={300} {...form.getInputProps('start_time')} />
        </div>
        <div className={classes.formRow}>
          <TextInput
            label="Último dia"
            type="date"
            {...endDate}
            onChange={(event) => {
              linked.current = false
              endDate.onChange(event)
            }}
          />
          <TextInput label="Até" type="time" step={300} {...form.getInputProps('end_time')} />
        </div>
        <Text size="sm" c="dimmed">
          Sem horário, vale o dia inteiro. O horário de início vale para o primeiro dia e o de fim para o último.
        </Text>
        {formError && <FormError message={formError} />}
        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="submit" loading={form.submitting}>
            Salvar
          </Button>
        </Group>
      </Stack>
    </form>
  )
}

function DeleteTimeOffModal({ timeOff, onClose }: { timeOff: TimeOff | null; onClose: () => void }) {
  const refresh = useRefreshTimeOff()
  const destroy = useApiSettingsTimeOffDestroy()

  return (
    <ConfirmDeleteModal
      title="Excluir ausência"
      name={timeOff && describeTimeOff(timeOff)}
      deleting={destroy.isPending}
      onConfirm={async () => {
        if (!timeOff) return
        await destroy.mutateAsync({ id: timeOff.id })
        await refresh()
      }}
      onClose={onClose}
    />
  )
}
