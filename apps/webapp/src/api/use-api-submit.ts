import type { UseFormReturnType } from '@mantine/form'
import { useCallback, useState } from 'react'
import { applyApiErrors, type FieldMap } from './form-errors'

// Submit handler for a @mantine/form form that saves through the API. Runs `save` with the
// validated values; if it throws, DRF field errors go onto the fields and the rest comes back
// as `formError` (show it with <FormError>). `clearFormError` hides it, e.g. once the values change.
//
//   const { onSubmit, formError } = useApiSubmit(form, (values) => create.mutateAsync({ data: values }))
//   <form onSubmit={onSubmit}>…{formError && <FormError message={formError} />}</form>
export function useApiSubmit<Values extends object, TransformedValues = Values>(
  form: UseFormReturnType<Values, TransformedValues>,
  save: (values: TransformedValues) => Promise<unknown>,
  fieldMap?: FieldMap,
) {
  const [formError, setFormError] = useState<string | null>(null)
  const onSubmit = form.onSubmit(async (values) => {
    setFormError(null)
    try {
      await save(values)
    } catch (error) {
      setFormError(applyApiErrors(form, error, fieldMap))
    }
  })
  const clearFormError = useCallback(() => setFormError(null), [])
  return { onSubmit, formError, clearFormError }
}
