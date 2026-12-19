import { Button, Group, Modal, Radio, Select, TextInput } from '@mantine/core'
import { useForm } from '@mantine/form'
import { useMediaQuery } from '@mantine/hooks'
import { useState } from 'react'
import { useApiDentalPlansList, useApiPatientsCreate, useApiPatientsPartialUpdate } from '../api/generated/endpoints'
import type { Patient, PatientRequest } from '../api/generated/model'
import { SexEnum } from '../api/generated/model'
import { useApiSubmit } from '../api/use-api-submit'
import { FormError } from '../components/FormError'
import { media } from '../tokens'
import classes from './Patients.module.css'
import { localToday } from './birth-date'
import { formatPhone } from './phone'
import { useRefreshPatients } from './queries'

// `patient` is the one being edited, or 'new'; null closes the dialog.
export type PatientFormTarget = Patient | 'new' | null

export function PatientFormModal({ target, onClose }: { target: PatientFormTarget; onClose: () => void }) {
  const phone = useMediaQuery(media.phone, false, { getInitialValueInEffect: false })
  // Keep the last Patient on screen while the dialog fades out after `target` turns null.
  const [shown, setShown] = useState(target)
  if (target !== null && target !== shown) setShown(target)
  const editing = shown !== null && shown !== 'new'
  return (
    <Modal
      opened={target !== null}
      onClose={onClose}
      title={editing ? 'Editar paciente' : 'Novo paciente'}
      fullScreen={phone}
      centered
    >
      {/* Keyed so the form starts fresh for each Patient. */}
      {shown !== null && (
        <PatientForm key={editing ? shown.id : 'new'} patient={editing ? shown : null} onDone={onClose} />
      )}
    </Modal>
  )
}

type Values = {
  name: string
  phone: string
  sex: string
  dental_plan: string | null
  card_number: string
  birth_date: string // YYYY-MM-DD, or '' for none
}

// Same text as the API's check, so both read alike.
const FUTURE_BIRTH_DATE = 'A data de nascimento não pode ser no futuro.'

function PatientForm({ patient, onDone }: { patient: Patient | null; onDone: () => void }) {
  const refresh = useRefreshPatients()
  const plans = useApiDentalPlansList()
  const create = useApiPatientsCreate()
  const update = useApiPatientsPartialUpdate()

  const form = useForm<Values, PatientRequest>({
    mode: 'uncontrolled',
    initialValues: {
      name: patient?.name ?? '',
      phone: patient ? formatPhone(patient.phone) : '',
      sex: patient?.sex ?? '',
      dental_plan: patient?.dental_plan != null ? String(patient.dental_plan) : null,
      card_number: patient?.card_number ?? '',
      birth_date: patient?.birth_date ?? '',
    },
    validate: {
      name: (v) => (v.trim() ? null : 'Informe o nome do paciente.'),
      phone: (v) => (v.trim() ? null : 'Informe o telefone.'),
      sex: (v) => (v ? null : 'Informe o sexo.'),
      // ISO dates compare as strings.
      birth_date: (v) => (v && v > localToday() ? FUTURE_BIRTH_DATE : null),
    },
    transformValues: (v) => ({
      name: v.name.trim(),
      phone: v.phone.trim(),
      sex: v.sex as SexEnum,
      dental_plan: v.dental_plan === null ? null : Number(v.dental_plan),
      card_number: v.card_number.trim(),
      birth_date: v.birth_date || null,
    }),
  })

  const { onSubmit, formError } = useApiSubmit(form, async (data) => {
    if (patient) await update.mutateAsync({ id: patient.id, data })
    else await create.mutateAsync({ data })
    await refresh()
    onDone()
  })

  const planOptions = (plans.data ?? []).map((plan) => ({ value: String(plan.id), label: plan.name }))

  return (
    <form className={classes.form} onSubmit={onSubmit} noValidate>
      <TextInput
        label="Nome"
        maxLength={100}
        autoComplete="off"
        data-autofocus
        key={form.key('name')}
        {...form.getInputProps('name')}
      />
      <TextInput
        label="Telefone"
        type="tel"
        inputMode="tel"
        placeholder="(11) 91234-5678"
        autoComplete="off"
        key={form.key('phone')}
        {...form.getInputProps('phone')}
      />
      <Radio.Group label="Sexo" key={form.key('sex')} {...form.getInputProps('sex')}>
        <Group gap="lg" mt="xs">
          <Radio value={SexEnum.F} label="Feminino" />
          <Radio value={SexEnum.M} label="Masculino" />
        </Group>
      </Radio.Group>
      <Select
        label="Convênio"
        placeholder={plans.isPending ? 'Carregando convênios…' : 'Sem convênio'}
        data={planOptions}
        clearable
        searchable
        nothingFoundMessage="Nenhum convênio encontrado"
        key={form.key('dental_plan')}
        {...form.getInputProps('dental_plan')}
        error={form.errors.dental_plan ?? (plans.isError ? 'Não foi possível carregar os convênios.' : undefined)}
      />
      <TextInput
        label="Carteirinha"
        maxLength={50}
        autoComplete="off"
        key={form.key('card_number')}
        {...form.getInputProps('card_number')}
      />
      <TextInput
        label="Data de nascimento"
        type="date"
        max={localToday()}
        key={form.key('birth_date')}
        {...form.getInputProps('birth_date')}
      />
      {formError && <FormError message={formError} />}
      <div className={classes.formActions}>
        <Button variant="default" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" loading={create.isPending || update.isPending}>
          Salvar
        </Button>
      </div>
    </form>
  )
}
