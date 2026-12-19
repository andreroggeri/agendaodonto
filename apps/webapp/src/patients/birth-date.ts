const pad = (n: number) => String(n).padStart(2, '0')

// Today in the Dentist's time zone, as YYYY-MM-DD (the date input's format).
export function localToday() {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// "1990-05-17" -> "17/05/1990". Not through Date: a date-only string parses as UTC midnight,
// which is the day before in São Paulo.
export function formatBirthDate(iso: string) {
  const [year, month, day] = iso.split('-')
  return `${day}/${month}/${year}`
}
