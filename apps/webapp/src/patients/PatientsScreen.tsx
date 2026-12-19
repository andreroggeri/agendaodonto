import { Button, Pagination, Paper, Skeleton, Text, TextInput, Title } from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import { keepPreviousData } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { MessageCircle, Plus, Search } from 'lucide-react'
import { useState } from 'react'
import { useApiPatientsList } from '../api/generated/endpoints'
import type { Patient } from '../api/generated/model'
import { iconSize } from '../tokens'
import { formatBirthDate } from './birth-date'
import { PatientFormModal, type PatientFormTarget } from './PatientFormModal'
import classes from './Patients.module.css'
import { formatPhone } from './phone'

// Sent with every request, so the page count here always matches the server's pages.
export const PAGE_SIZE = 50
const SEARCH_DEBOUNCE_MS = 300

export function PatientsScreen() {
  const [query, setQuery] = useState('')
  const [search] = useDebouncedValue(query.trim(), SEARCH_DEBOUNCE_MS)
  const [page, setPage] = useState(1)
  const [formTarget, setFormTarget] = useState<PatientFormTarget>(null)
  const patients = useApiPatientsList(
    { search: search || undefined, page, page_size: PAGE_SIZE },
    { query: { placeholderData: keepPreviousData } },
  )
  const pages = patients.data ? Math.ceil(patients.data.count / PAGE_SIZE) : 0

  return (
    <div className={classes.page}>
      <div className={classes.heading}>
        <Title order={1}>Pacientes</Title>
        <Button leftSection={<Plus size={iconSize.md} aria-hidden />} onClick={() => setFormTarget('new')}>
          Novo paciente
        </Button>
      </div>

      <TextInput
        className={classes.search}
        size="md"
        classNames={{ input: classes.searchInput }}
        aria-label="Buscar paciente"
        placeholder="Nome, telefone ou carteirinha"
        leftSection={<Search size={iconSize.md} aria-hidden />}
        type="search"
        autoComplete="off"
        value={query}
        onChange={(event) => {
          setQuery(event.currentTarget.value)
          setPage(1)
        }}
      />

      <Paper className={classes.list} aria-busy={patients.isFetching}>
        {patients.isPending ? (
          <LoadingRows />
        ) : patients.isError ? (
          <div className={classes.message} role="alert">
            <Text>Não foi possível carregar os pacientes.</Text>
            <Button variant="default" onClick={() => void patients.refetch()} loading={patients.isFetching}>
              Tentar de novo
            </Button>
          </div>
        ) : patients.data.results.length === 0 ? (
          <div className={classes.message}>
            {search ? (
              <Text fw={500}>Nenhum paciente encontrado para “{search}”.</Text>
            ) : (
              <>
                <Text fw={500}>Nenhum paciente cadastrado.</Text>
                <Text c="dimmed" size="sm">
                  Use “Novo paciente” para cadastrar o primeiro.
                </Text>
              </>
            )}
          </div>
        ) : (
          <ul className={classes.rows} aria-label="Pacientes">
            {patients.data.results.map((patient) => (
              <PatientRow key={patient.id} patient={patient} onEdit={() => setFormTarget(patient)} />
            ))}
          </ul>
        )}
      </Paper>

      {pages > 1 && (
        <div className={classes.pager}>
          <Text c="dimmed" size="sm" className="ao-num">
            {patients.data?.count} pacientes
          </Text>
          <Pagination total={pages} value={page} onChange={setPage} size="sm" getControlProps={pageLabel} />
        </div>
      )}

      <PatientFormModal target={formTarget} onClose={() => setFormTarget(null)} />
    </div>
  )
}

function pageLabel(control: 'first' | 'previous' | 'last' | 'next') {
  const labels = {
    first: 'Primeira página',
    previous: 'Página anterior',
    next: 'Próxima página',
    last: 'Última página',
  }
  return { 'aria-label': labels[control] }
}

function PatientRow({ patient, onEdit }: { patient: Patient; onEdit: () => void }) {
  const details = [formatPhone(patient.phone), patient.dental_plan_name].filter(Boolean).join(' · ')
  return (
    <li className={classes.rowItem}>
      <button type="button" className={classes.row} onClick={onEdit} aria-label={`Editar ${patient.name}`}>
        <span className={classes.avatar} aria-hidden>
          {initials(patient.name)}
        </span>
        <span className={classes.rowText}>
          <span className={classes.name}>{patient.name}</span>
          <span className={`${classes.details} ao-num`}>{details}</span>
          {/* Own line, so a long plan name can't push it out of view on phone. */}
          {patient.birth_date && (
            <span className={`${classes.details} ao-num`}>Nasc. {formatBirthDate(patient.birth_date)}</span>
          )}
        </span>
      </button>
      {patient.phone.trim() && (
        <Link
          to="/mensagens"
          search={{ patientId: patient.id }}
          className={classes.messageLink}
          aria-label={`Abrir conversa de ${patient.name}`}
          title="Abrir conversa"
        >
          <MessageCircle size={iconSize.md} aria-hidden />
        </Link>
      )}
    </li>
  )
}

// "Paciente Teste" -> "PT". Words that do not start with a letter (numbers) are skipped.
function initials(name: string) {
  const words = name.split(/\s+/).filter((word) => /^\p{L}/u.test(word))
  const letters = words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0] ?? '').slice(0, 2)
  return letters.toUpperCase()
}

function LoadingRows() {
  return (
    <div className={classes.rows} aria-label="Carregando pacientes">
      {[0, 1, 2].map((i) => (
        <div key={i} className={classes.row}>
          <Skeleton circle height="var(--ao-avatar)" />
          <Skeleton height="1em" width="40%" radius="sm" />
        </div>
      ))}
    </div>
  )
}
