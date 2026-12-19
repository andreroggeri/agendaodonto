import { ActionIcon, Button, Group, Paper, Skeleton, Stack, Text, TextInput, Title } from '@mantine/core'
import { useForm } from '@mantine/form'
import { useQueryClient } from '@tanstack/react-query'
import { Plus, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import {
  getApiSettingsWorkingHoursRetrieveQueryKey,
  useApiSettingsWorkingHoursRetrieve,
  useApiSettingsWorkingHoursUpdate,
} from '../api/generated/endpoints'
import type { WorkingWeek } from '../api/generated/model'
import { useApiSubmit } from '../api/use-api-submit'
import { FormError } from '../components/FormError'
import { iconSize } from '../tokens'
import classes from './Settings.module.css'
import { nextRange, toRanges, toWeek, validateWeek, WEEKDAYS } from './working-hours'

export function WorkingHoursSection() {
  const week = useApiSettingsWorkingHoursRetrieve()

  return (
    <Paper mt="xl" p="lg" aria-busy={week.isPending}>
      <Title order={2}>Horário de atendimento</Title>
      <Text size="sm" c="dimmed" mt="xs">
        Um ou mais horários por dia. O intervalo entre eles é o almoço; um dia sem horário fica fechado.
      </Text>
      {week.data ? (
        <WorkingHoursForm week={week.data} />
      ) : week.isError ? (
        <Stack align="flex-start" gap="sm" mt="lg">
          <Text role="alert">Não foi possível carregar o horário de atendimento.</Text>
          <Button variant="default" loading={week.isFetching} onClick={() => void week.refetch()}>
            Tentar de novo
          </Button>
        </Stack>
      ) : (
        <Stack gap="md" mt="lg" aria-label="Carregando horário de atendimento">
          <Skeleton height="2.5em" />
          <Skeleton height="2.5em" />
        </Stack>
      )}
    </Paper>
  )
}

function WorkingHoursForm({ week }: { week: WorkingWeek }) {
  const queryClient = useQueryClient()
  const update = useApiSettingsWorkingHoursUpdate()
  const form = useForm({
    initialValues: { days: toWeek(week) },
    validate: (values) => validateWeek(values.days),
  })
  const [saved, setSaved] = useState(false)
  const lastWeek = useRef(week)

  // A refetch replaces the form only when there are no unsaved edits; otherwise it waits until
  // the edits are saved or undone.
  const dirty = form.isDirty()
  useLayoutEffect(() => {
    if (lastWeek.current === week || dirty) return
    lastWeek.current = week
    const next = { days: toWeek(week) }
    form.setValues(next)
    form.resetDirty(next)
  }, [form, week, dirty])

  const { onSubmit, formError, clearFormError } = useApiSubmit(form, async (values) => {
    setSaved(false)
    const response = await update.mutateAsync({ data: { ranges: toRanges(values.days) } })
    const queryKey = getApiSettingsWorkingHoursRetrieveQueryKey()
    await queryClient.cancelQueries({ queryKey })
    lastWeek.current = response
    queryClient.setQueryData(queryKey, response)
    const next = { days: toWeek(response) }
    form.setValues(next)
    form.resetDirty(next)
    setSaved(true)
  })
  form.watch('days', clearFormError)

  return (
    <form onSubmit={onSubmit} noValidate>
      <ul className={classes.days}>
        {form.values.days.map((ranges, d) => {
          const day = WEEKDAYS[d]
          const next = nextRange(ranges)
          return (
            <li key={day} className={classes.day}>
              <Text fw={500} className={classes.dayName}>
                {day}
              </Text>
              <Stack gap="xs" className={classes.ranges}>
                {ranges.length === 0 && (
                  <Text c="dimmed" className={classes.closed}>
                    Fechado
                  </Text>
                )}
                {ranges.map((_, i) => {
                  const label = `${i + 1}º horário de ${day}`
                  return (
                    <Group key={i} gap="xs" align="flex-start" wrap="nowrap">
                      <TextInput
                        type="time"
                        step={300}
                        aria-label={`Início do ${label}`}
                        className={`${classes.time} ao-num`}
                        readOnly={form.submitting}
                        {...form.getInputProps(`days.${d}.${i}.start`)}
                      />
                      <Text className={classes.dash} aria-hidden>
                        –
                      </Text>
                      <TextInput
                        type="time"
                        step={300}
                        aria-label={`Fim do ${label}`}
                        className={`${classes.time} ao-num`}
                        readOnly={form.submitting}
                        {...form.getInputProps(`days.${d}.${i}.end`)}
                      />
                      <ActionIcon
                        variant="subtle"
                        className={classes.remove}
                        aria-label={`Remover ${label}`}
                        disabled={form.submitting}
                        onClick={() => form.removeListItem(`days.${d}`, i)}
                      >
                        <X size={iconSize.md} aria-hidden />
                      </ActionIcon>
                    </Group>
                  )
                })}
                <Button
                  variant="subtle"
                  className={classes.add}
                  leftSection={<Plus size={iconSize.sm} aria-hidden />}
                  aria-label={`Adicionar horário em ${day}`}
                  aria-describedby={next ? undefined : `full-${d}`}
                  disabled={form.submitting || !next}
                  onClick={() => next && form.insertListItem(`days.${d}`, next)}
                >
                  Adicionar horário
                </Button>
                {!next && (
                  <Text id={`full-${d}`} size="sm" c="dimmed">
                    Não há mais horário livre neste dia.
                  </Text>
                )}
              </Stack>
            </li>
          )
        })}
      </ul>
      {formError && <FormError message={formError} />}
      <Group justify="space-between" mt="lg">
        <Text component="output" size="sm" c="dimmed">
          {saved && !form.isDirty() ? 'Horário salvo.' : ''}
        </Text>
        <Button type="submit" variant="default" disabled={!form.isDirty()} loading={form.submitting}>
          Salvar horário
        </Button>
      </Group>
    </form>
  )
}
