// Patients' phones are stored in E.164 ("+5511912345678"). Brazilian numbers are shown in
// national format; anything else (foreign or a raw legacy number) is shown as stored.
const BRAZIL = /^\+55(\d{2})(\d{4,5})(\d{4})$/

export function formatPhone(phone: string): string {
  const match = BRAZIL.exec(phone)
  return match ? `(${match[1]}) ${match[2]}-${match[3]}` : phone
}
