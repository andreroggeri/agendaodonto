import { ActionIcon, Button, Paper, Skeleton, Text, Title } from '@mantine/core'
import { Pencil, Plus } from 'lucide-react'
import { useState } from 'react'
import { useApiReminderRulesList } from '../api/generated/endpoints'
import { iconSize } from '../tokens'
import { formatLeadTime } from './lead-time'
import classes from './Reminders.module.css'
import { RuleFormModal, type RuleFormTarget } from './RuleFormModal'

export function RemindersScreen() {
  const rules = useApiReminderRulesList()
  const [editing, setEditing] = useState<RuleFormTarget>(null)

  return (
    <div className={classes.page}>
      <div className={classes.header}>
        <div>
          <Title order={1}>Lembretes</Title>
          <Text c="dimmed" mt="xs">
            Cada consulta recebe um lembrete por regra, pelo WhatsApp.
          </Text>
        </div>
        <Button
          variant="default"
          leftSection={<Plus size={iconSize.md} aria-hidden />}
          onClick={() => setEditing('new')}
        >
          Nova regra
        </Button>
      </div>

      <Paper className={classes.list} aria-busy={rules.isPending}>
        {rules.isPending ? (
          <div className={classes.message} aria-label="Carregando regras">
            <Skeleton height="1em" width="30%" radius="sm" />
            <Skeleton height="1em" width="70%" radius="sm" />
          </div>
        ) : rules.isError ? (
          <div className={classes.message} role="alert">
            <Text>Não foi possível carregar as regras.</Text>
            <Button variant="default" onClick={() => void rules.refetch()} loading={rules.isFetching}>
              Tentar de novo
            </Button>
          </div>
        ) : rules.data.length === 0 ? (
          <div className={classes.message}>
            <Text fw={500}>Nenhuma regra cadastrada.</Text>
            <Text c="dimmed" size="sm">
              Sem regras, nenhum lembrete é enviado.
            </Text>
          </div>
        ) : (
          <ul className={classes.rows} aria-label="Regras de lembrete">
            {rules.data.map((rule) => {
              const lead = formatLeadTime(rule.lead_minutes)
              return (
                <li key={rule.id} className={classes.row}>
                  <div className={classes.rowMain}>
                    <Title order={3}>{lead}</Title>
                    <Text size="sm" className={classes.ruleMessage}>
                      {rule.message}
                    </Text>
                  </div>
                  <ActionIcon
                    variant="subtle"
                    size="lg"
                    className={classes.icon}
                    aria-label={`Editar regra de ${lead}`}
                    onClick={() => setEditing(rule)}
                  >
                    <Pencil size={iconSize.md} aria-hidden />
                  </ActionIcon>
                </li>
              )
            })}
          </ul>
        )}
      </Paper>

      <RuleFormModal target={editing} onClose={() => setEditing(null)} />
    </div>
  )
}
