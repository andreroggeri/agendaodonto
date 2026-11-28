// PROTOTYPE: Estatísticas tab. Four questions, each answered with a numeral, a verdict and one chart.
import { useState } from 'react'
import { ActionIcon, Box, Button, Group, Paper, SegmentedControl, Stack, Text, Title } from '@mantine/core'
import { BarChart } from '@mantine/charts'
import { useMediaQuery } from '@mantine/hooks'
import { AlertTriangle, Check, ChevronLeft, ChevronRight, Equal, MessageCircle, TrendingDown, TrendingUp } from 'lucide-react'
import { color, font, layout, palette, radius, shadow, space, status } from '../tokens'
import { statsFor, type Period, type PeriodKind, type Stats } from './data'

const num = (n: number) => new Intl.NumberFormat('pt-BR').format(n)
const pct = (n: number) => `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 }).format(n * 100)}%`
const plural = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`

// Color says good or bad (tone); the icon says what happened (direction of change).
type Tone = 'better' | 'worse' | 'watch' | 'same'
const TONE: Record<Tone, { bg: string; fg: string }> = {
  better: status.confirmed, worse: status['no-show'], watch: status.pending, same: status.cancelled,
}
type Dir = 'up' | 'down' | 'none' | 'equal' | 'alert'
const DIR_ICON: Record<Dir, React.ReactNode> = {
  up: <TrendingUp size={15} />, down: <TrendingDown size={15} />, none: <Check size={15} />, equal: <Equal size={15} />, alert: <AlertTriangle size={15} />,
}

// The signature move: a one-line comparison with the previous period, written as a sentence.
function Verdict({ tone, dir, children }: { tone: Tone; dir: Dir; children: React.ReactNode }) {
  const t = TONE[tone]
  return (
    <Group gap={6} wrap="nowrap" px={12} py={5} style={{ background: t.bg, color: t.fg, borderRadius: radius.pill, width: 'fit-content' }}>
      {DIR_ICON[dir]}
      <Text fz="sm" fw={500} c={t.fg}>{children}</Text>
    </Group>
  )
}

function Question({ q, answer, caption, verdict, children, mobile }: {
  q: string; answer: string; caption: string; verdict: React.ReactNode; children: React.ReactNode; mobile: boolean
}) {
  return (
    <Box component="section" py={mobile ? space.lg : space.xxl}
      style={{ display: 'grid', gridTemplateColumns: mobile ? '1fr' : '340px 1fr', gap: mobile ? space.lg : 48, borderTop: `1px solid ${color.border}` }}>
      <Stack gap={space.sm}>
        <Title order={2}>{q}</Title>
        <div>
          <Text className="ao-num" ff={font.heading} fw={500} lh={1} fz={mobile ? 44 : 56} c={color.text}>{answer}</Text>
          <Text fz="sm" c={color.textMuted} mt={6}>{caption}</Text>
        </div>
        <Box mt={space.xs}>{verdict}</Box>
      </Stack>
      <Paper p={mobile ? 'md' : 'lg'}>{children}</Paper>
    </Box>
  )
}

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <Group gap="lg" mt="sm">
      {items.map((i) => (
        <Group key={i.label} gap={6} wrap="nowrap">
          <Box w={10} h={10} bg={i.color} style={{ borderRadius: 3 }} />
          <Text fz="sm" c={color.textMuted}>{i.label}</Text>
        </Group>
      ))}
    </Group>
  )
}

// Ruled list of labelled bars: the system's chart for categorical splits.
function Breakdown({ rows }: { rows: { label: string; value: number; color: string; note?: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return (
    <Stack gap={0}>
      {rows.map((r, i) => (
        <Box key={r.label} py={10} style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 200px) 1fr 56px', alignItems: 'center', gap: space.md, borderTop: i ? `1px solid ${palette.areia[2]}` : undefined }}>
          <div>
            <Text fz="sm">{r.label}</Text>
            {r.note && <Text fz="xs" c={color.textMuted}>{r.note}</Text>}
          </div>
          <Box h={10} style={{ background: palette.areia[2], borderRadius: radius.pill }}>
            <Box h={10} w={`${(r.value / max) * 100}%`} bg={r.color} style={{ borderRadius: radius.pill, minWidth: r.value ? 4 : 0 }} />
          </Box>
          <Text className="ao-num" fz="sm" fw={500} ta="right">{num(r.value)}</Text>
        </Box>
      ))}
    </Stack>
  )
}

const KINDS: { value: PeriodKind; label: string }[] = [
  { value: 'week', label: 'Semana' }, { value: 'month', label: 'Mês' }, { value: 'year', label: 'Ano' },
]

export default function Estatisticas() {
  const mobile = useMediaQuery(`(max-width: ${layout.mobileBreakpoint}px)`) ?? false
  const [period, setPeriod] = useState<Period>({ kind: 'month', offset: 0 })
  const s: Stats = statsFor(period)
  const chartH = mobile ? 180 : 220
  const axis = {
    valueFormatter: num,
    styles: { tooltip: { background: color.surface, border: `1px solid ${color.border}`, borderRadius: radius.md, boxShadow: shadow.float, fontVariantNumeric: 'tabular-nums' as const } },
    tickLine: 'none' as const, gridAxis: 'y' as const, strokeDasharray: '0', gridColor: palette.areia[2], textColor: color.textMuted }

  const noShowDiff = s.noShow - s.prev.noShow
  const totalDiff = s.total - s.prev.total
  const newDiff = s.newPatients - s.prev.newPatients
  const delivered = s.reminders.sent / Math.max(1, s.reminders.sent + s.reminders.failed)

  return (
    <Stack gap={0} maw={1180} mx="auto" pb={mobile ? space.xl : 64}>
      <Group justify="space-between" align="center" wrap="wrap" gap={mobile ? 'md' : 'md'} pb={mobile ? space.lg : space.xl}>
        <Stack gap={6}>
        <Group gap="sm" align="baseline" wrap="wrap">
          <Title order={1} fz={mobile ? 26 : undefined}>{s.title}</Title>
          {s.note && (
            <Text fz="sm" fw={500} px={10} py={2} c="terracota.7" style={{ background: color.accentSoft, border: `1px solid ${color.accentBorder}`, borderRadius: radius.pill }}>
              {s.note}
            </Text>
          )}
        </Group>
          <Text fz="sm" c={color.textMuted}>
            {period.kind === 'week' ? 'Comparado com a semana anterior.' : s.isCurrent
              ? `Comparado com os mesmos ${period.kind === 'month' ? 'dias' : 'meses'} de ${s.prevName}.`
              : `Comparado com ${s.prevName}.`}{' '}Protótipo com dados de exemplo.
          </Text>
        </Stack>
        <Group gap="xs" wrap="nowrap">
          <ActionIcon variant="default" radius="xl" size={36} aria-label="Período anterior" onClick={() => setPeriod({ ...period, offset: period.offset - 1 })}>
            <ChevronLeft size={18} />
          </ActionIcon>
          <ActionIcon variant="default" radius="xl" size={36} aria-label="Próximo período" disabled={period.offset >= 0}
            onClick={() => setPeriod({ ...period, offset: Math.min(0, period.offset + 1) })}>
            <ChevronRight size={18} />
          </ActionIcon>
          <SegmentedControl radius="xl" value={period.kind} data={KINDS} onChange={(v) => setPeriod({ kind: v as PeriodKind, offset: 0 })}
            styles={{ root: { background: palette.areia[2] } }} />
        </Group>
      </Group>
      <div key={`${period.kind}${period.offset}`} className="ao-reanswer">

      <Question mobile={mobile} q="Os pacientes estão vindo?" answer={pct(s.attended / Math.max(1, s.attended + s.noShow))}
        caption="dos pacientes vieram, sem contar as consultas canceladas"
        verdict={noShowDiff < 0 ? <Verdict tone="better" dir="down">{plural(-noShowDiff, 'falta', 'faltas')} a menos que {s.prevPhrase}</Verdict>
          : noShowDiff > 0 ? <Verdict tone="worse" dir="up">{plural(noShowDiff, 'falta', 'faltas')} a mais que {s.prevPhrase}</Verdict>
          : <Verdict tone="same" dir="equal">Mesmo número de faltas que {s.prevPhrase}</Verdict>}>
        <BarChart h={chartH} data={s.buckets} dataKey="label" type="stacked" {...axis} barProps={{ radius: 3 }} maxBarWidth={mobile ? 28 : 44}
          series={[
            { name: 'attended', label: 'Compareceu', color: status.confirmed.solid },
            { name: 'noShow', label: 'Faltou', color: status['no-show'].solid },
            { name: 'cancelled', label: 'Cancelou', color: status.cancelled.solid },
          ]} />
        <Legend items={[{ label: `Compareceu ${num(s.attended)}`, color: status.confirmed.solid }, { label: `Faltou ${num(s.noShow)}`, color: status['no-show'].solid }, { label: `Cancelou ${num(s.cancelled)}`, color: status.cancelled.solid }]} />
      </Question>

      <Question mobile={mobile} q="A agenda está cheia?" answer={num(s.total)} caption="consultas marcadas"
        verdict={totalDiff > 0 ? <Verdict tone="better" dir="up">{plural(totalDiff, 'consulta', 'consultas')} a mais que {s.prevPhrase}</Verdict>
          : totalDiff < 0 ? <Verdict tone="watch" dir="down">{plural(-totalDiff, 'consulta', 'consultas')} a menos que {s.prevPhrase}</Verdict>
          : <Verdict tone="same" dir="equal">Igual {s.prevPhrase}</Verdict>}>
        <BarChart h={chartH} data={s.buckets.map((b, i) => ({ label: b.label, total: b.future ? 0 : b.total, prev: s.prevTotals[i] ?? 0 }))} dataKey="label" {...axis}
          barProps={{ radius: 3 }} maxBarWidth={mobile ? 14 : 22}
          series={[{ name: 'prev', label: `${s.prevName[0].toUpperCase()}${s.prevName.slice(1)}`, color: palette.areia[4] }, { name: 'total', label: 'Este período', color: color.primary }]} />
        <Legend items={[{ label: 'Este período', color: color.primary }, { label: `${s.prevName[0].toUpperCase()}${s.prevName.slice(1)}`, color: palette.areia[4] }]} />
      </Question>

      <Question mobile={mobile} q="Os lembretes funcionam?" answer={pct(delivered)} caption="dos lembretes saíram sem falha"
        verdict={s.reminders.failed > 0 ? <Verdict tone="watch" dir="alert">{plural(s.reminders.failed, 'lembrete falhou', 'lembretes falharam')}</Verdict>
          : <Verdict tone="better" dir="none">Nenhum lembrete falhou</Verdict>}>
        <Breakdown rows={[
          { label: 'Enviados', value: s.reminders.sent, color: color.primary },
          { label: 'Pulados', note: 'o horário já tinha passado', value: s.reminders.skipped, color: palette.areia[5] },
          { label: 'Falharam', value: s.reminders.failed, color: status['no-show'].solid },
        ]} />
        {s.reminders.failed > 0 && (
          <Button mt="md" variant="default" leftSection={<MessageCircle size={16} />}>Ver falhas no WhatsApp</Button>
        )}
      </Question>

      <Question mobile={mobile} q="Quem são os pacientes?" answer={`${s.newPatients}`} caption={s.newPatients === 1 ? 'paciente novo' : 'pacientes novos'}
        verdict={newDiff > 0 ? <Verdict tone="better" dir="up">{plural(newDiff, 'paciente novo', 'pacientes novos')} a mais que {s.prevPhrase}</Verdict>
          : newDiff < 0 ? <Verdict tone="watch" dir="down">{plural(-newDiff, 'paciente novo', 'pacientes novos')} a menos que {s.prevPhrase}</Verdict>
          : <Verdict tone="same" dir="equal">Igual {s.prevPhrase}</Verdict>}>
        <Text fz="sm" c={color.textMuted} mb={4}>Pacientes atendidos por convênio</Text>
        <Breakdown rows={s.plans.map((p) => ({ label: p.name, value: p.patients, color: color.primary }))} />
      </Question>
      </div>
    </Stack>
  )
}
