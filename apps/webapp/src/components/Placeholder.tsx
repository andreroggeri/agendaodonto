import { Text, Title } from '@mantine/core'

export function Placeholder({ title }: { title: string }) {
  return (
    <>
      <Title order={1}>{title}</Title>
      <Text c="var(--ao-text-muted)" mt="sm">
        Esta tela ainda está em construção.
      </Text>
    </>
  )
}
