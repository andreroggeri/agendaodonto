import { createFileRoute } from '@tanstack/react-router'
import classes from '../messages/Messages.module.css'

const intParam = (v: unknown) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : undefined)

export const Route = createFileRoute('/mensagens')({
  validateSearch: (s: Record<string, unknown>) => ({
    patientId: intParam(s.patientId),
    conversationId: intParam(s.conversationId),
  }),
  component: () => (
    <section className={classes.panel} aria-label="Mensagens">
      <h1>Mensagens</h1>
    </section>
  ),
})
