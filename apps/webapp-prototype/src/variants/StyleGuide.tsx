// PROTOTYPE: living style guide. Shows every token from tokens.ts and the few shared components.
import { Badge, Box, Button, Group, MantineProvider, Paper, SimpleGrid, Stack, Text, TextInput, Title } from '@mantine/core'
import { Plus } from 'lucide-react'
import { STATUS_LABEL, type Status } from '../data'
import { cssVariablesResolver, salviaTheme } from '../theme'
import { color, font, fontSize, palette, radius, space, status } from '../tokens'

const Swatch = ({ name, value, note }: { name: string; value: string; note?: string }) => (
  <Group gap="sm" wrap="nowrap">
    <Box w={40} h={40} bg={value} style={{ borderRadius: radius.md, border: `1px solid ${color.border}`, flexShrink: 0 }} />
    <div><Text fz="sm" fw={500}>{name}</Text><Text fz="xs" c={color.textMuted}>{value}{note ? ` · ${note}` : ''}</Text></div>
  </Group>
)

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <Stack gap="md"><Title order={2}>{title}</Title>{children}</Stack>
)

const NOTES: Partial<Record<keyof typeof color, string>> = {
  primary: 'botões, menu ativo',
  accent: 'só destaques: Próximo, hoje, +',
  page: 'fundo da página',
  surface: 'cartões',
}

export default function StyleGuide() {
  return (
    <MantineProvider theme={salviaTheme} cssVariablesResolver={cssVariablesResolver} forceColorScheme="light">
      <Box bg={color.page} c={color.text} mih="100vh" p={{ base: 'md', sm: 'xl' }} pb={100}>
        <Stack maw={1000} mx="auto" gap={48}>
          <div>
            <Title order={1}>Guia de estilo</Title>
            <Text c={color.textMuted}>Tudo vem de <code>tokens.ts</code>. Nenhuma tela usa cor ou tamanho fora daqui.</Text>
          </div>

          <Section title="Cores do sistema">
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="lg">
              {(Object.keys(color) as (keyof typeof color)[]).map((k) => <Swatch key={k} name={k} value={color[k]} note={NOTES[k]} />)}
            </SimpleGrid>
          </Section>

          <Section title="Status da consulta">
            <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="lg">
              {(Object.keys(status) as Status[]).map((s) => (
                <Paper key={s} p="md">
                  <Badge styles={{ root: { background: status[s].bg, color: status[s].fg } }}>{STATUS_LABEL[s]}</Badge>
                  <Box mt="sm" h={28} bg={status[s].solid} style={{ borderRadius: radius.sm }} />
                  <Text fz="xs" c={color.textMuted} mt={4}>no calendário</Text>
                </Paper>
              ))}
            </SimpleGrid>
          </Section>

          <Section title="Paletas base">
            {(['salvia', 'terracota', 'areia'] as const).map((r) => (
              <div key={r}>
                <Text fz="sm" fw={500} mb={4}>{r}</Text>
                <Group gap={0} style={{ borderRadius: radius.md, overflow: 'hidden' }}>
                  {palette[r].map((c, i) => <Box key={c} h={36} style={{ flex: 1 }} bg={c} title={`${r}.${i} ${c}`} />)}
                </Group>
              </div>
            ))}
          </Section>

          <Section title="Tipografia">
            <Paper p="lg">
              <Stack gap="xs">
                <Title order={1}>Título da página · Fraunces {fontSize.h1}</Title>
                <Title order={2}>Seção · Fraunces {fontSize.h2}</Title>
                <Title order={3}>Nome do paciente · Fraunces {fontSize.h3}</Title>
                <Text fz="lg">Texto grande · Inter {fontSize.lg}</Text>
                <Text>Texto normal · Inter {fontSize.md}</Text>
                <Text fz="sm" c={color.textMuted}>Texto secundário · Inter {fontSize.sm}</Text>
                <Text fz="xs" tt="uppercase" c={color.textMuted} style={{ letterSpacing: 1 }}>Rótulo · Inter {fontSize.xs}</Text>
              </Stack>
              <Text fz="xs" c={color.textFaint} mt="md">{font.heading} / {font.body}</Text>
            </Paper>
          </Section>

          <Section title="Espaço e cantos">
            <Group align="end" gap="lg">
              {Object.entries(space).map(([k, v]) => (
                <Stack key={k} gap={4} align="center"><Box w={v} h={v} bg={color.primary} /><Text fz="xs">{k} {v}</Text></Stack>
              ))}
            </Group>
            <Group gap="lg">
              {Object.entries(radius).map(([k, v]) => (
                <Stack key={k} gap={4} align="center"><Box w={64} h={40} bg={color.primarySoft} style={{ borderRadius: v, border: `1px solid ${color.border}` }} /><Text fz="xs">{k} {v}</Text></Stack>
              ))}
            </Group>
          </Section>

          <Section title="Componentes">
            <Paper p="lg">
              <Stack>
                <Group>
                  <Button leftSection={<Plus size={16} />}>Primário (um por tela)</Button>
                  <Button variant="default">Secundário</Button>
                  <Button variant="light">Suave</Button>
                  <Button variant="subtle" color="red">Perigo</Button>
                </Group>
                <TextInput label="Campo" placeholder="Mariana Lopes" description="Texto de ajuda" maw={360} />
                <Paper p="md" bg="terracota.0" style={{ border: `1px solid ${color.accentBorder}` }} maw={360}>
                  <Text fz="xs" tt="uppercase" c="terracota.7" style={{ letterSpacing: 1 }}>Próximo</Text>
                  <Title order={3}>Destaque com acento</Title>
                </Paper>
              </Stack>
            </Paper>
          </Section>

          <Section title="Regras">
            <Paper p="lg">
              <Stack gap={6} fz="sm">
                <Text>• Sálvia é a cor principal. No máximo um botão primário cheio por tela.</Text>
                <Text>• Terracota é só para destaque: "Próximo", o dia de hoje, a linha de agora, o botão +. Nunca para status.</Text>
                <Text>• Status sempre com as 4 cores de status, iguais em todas as telas.</Text>
                <Text>• Fraunces só em títulos e nomes. Todo o resto em Inter.</Text>
                <Text>• Botões, badges e itens de menu são arredondados (pill). Cartões usam canto lg.</Text>
                <Text>• No celular (até 768px): barra de abas embaixo, uma coluna, toques de no mínimo 44px.</Text>
                <Text>• Só tema claro na Fase 1.</Text>
              </Stack>
            </Paper>
          </Section>
        </Stack>
      </Box>
    </MantineProvider>
  )
}
