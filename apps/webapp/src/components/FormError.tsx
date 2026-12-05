import { Text } from '@mantine/core'

// A form-level error, for messages that belong to no single field (see api/form-errors.ts).
export function FormError({ message }: { message: string }) {
  return (
    <Text role="alert" size="sm" c="var(--mantine-color-error)" mt="xs">
      {message}
    </Text>
  )
}
