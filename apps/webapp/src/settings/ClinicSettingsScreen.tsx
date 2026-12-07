import { Box, Button, Group, Paper, Skeleton, Stack, Text, Textarea, Title } from '@mantine/core'
import { useForm } from '@mantine/form'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import {
  getApiSettingsClinicRetrieveQueryKey,
  useApiSettingsClinicPartialUpdate,
  useApiSettingsClinicRetrieve,
} from '../api/generated/endpoints'
import type { ClinicSettings, PatchedClinicSettingsRequest } from '../api/generated/model'
import { useApiSubmit } from '../api/use-api-submit'
import { FormError } from '../components/FormError'

export function ClinicSettingsScreen() {
  const settings = useApiSettingsClinicRetrieve()

  return (
    <Box maw="var(--ao-page-width-settings)">
      <Title order={1}>Configurações</Title>

      <Paper mt="xl" p="lg" aria-busy={settings.isPending}>
        {settings.data ? (
          <ClinicSettingsForm settings={settings.data} />
        ) : settings.isError ? (
          <Stack align="flex-start" gap="sm">
            <Text role="alert">Não foi possível carregar as configurações.</Text>
            <Button variant="default" loading={settings.isFetching} onClick={() => void settings.refetch()}>
              Tentar de novo
            </Button>
          </Stack>
        ) : (
          <Stack gap="md" aria-label="Carregando configurações">
            <Skeleton height="1em" width="35%" radius="sm" />
            <Skeleton height="4em" />
            <Skeleton height="4em" />
          </Stack>
        )}
      </Paper>
    </Box>
  )
}

function editableValues(settings: ClinicSettings) {
  return { clinic_faq: settings.clinic_faq ?? '', style_profile: settings.style_profile ?? '' }
}

function ClinicSettingsForm({ settings }: { settings: ClinicSettings }) {
  const queryClient = useQueryClient()
  const update = useApiSettingsClinicPartialUpdate()
  const form = useForm({ initialValues: editableValues(settings) })
  const [saved, setSaved] = useState(false)
  const { onSubmit, formError } = useApiSubmit(form, async (values) => {
    if (!form.isDirty()) return

    setSaved(false)
    const data: PatchedClinicSettingsRequest = {}
    if (form.isDirty('clinic_faq')) data.clinic_faq = values.clinic_faq
    if (form.isDirty('style_profile')) data.style_profile = values.style_profile

    const response = await update.mutateAsync({ data })
    const next = editableValues(response)
    queryClient.setQueryData(getApiSettingsClinicRetrieveQueryKey(), response)
    form.setValues(next)
    form.resetDirty(next)
    setSaved(true)
  })

  return (
    <form onSubmit={onSubmit}>
      <Stack gap="lg">
        <Textarea
          label="Informações da clínica"
          description="Endereço, horários, formas de pagamento e regras de cancelamento ou valores."
          autosize
          minRows={5}
          readOnly={form.submitting}
          {...form.getInputProps('clinic_faq')}
        />
        <Textarea
          label="Estilo de resposta"
          description="Em cerca de 200 palavras, descreva o tom, as saudações e os emojis que você usa no WhatsApp."
          autosize
          minRows={5}
          readOnly={form.submitting}
          {...form.getInputProps('style_profile')}
        />
        {formError && <FormError message={formError} />}
        <Group justify="space-between">
          <Text component="output" size="sm" c="dimmed">
            {saved && !form.isDirty() ? 'Configurações salvas.' : ''}
          </Text>
          <Button type="submit" disabled={!form.isDirty()} loading={form.submitting}>
            Salvar
          </Button>
        </Group>
      </Stack>
    </form>
  )
}
