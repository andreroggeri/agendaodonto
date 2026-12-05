import { Badge } from '@mantine/core'
import { STATUS_LABEL, type Status } from './appointments'
import classes from './Agenda.module.css'

export function StatusBadge({ status }: { status: Status }) {
  return (
    <Badge className={classes.badge} data-status={status} variant="light">
      {STATUS_LABEL[status]}
    </Badge>
  )
}
