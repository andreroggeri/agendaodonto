// Patients' phones are stored in E.164 ("+5511912345678"). Brazilian numbers are shown in
// national format; anything else (foreign or a raw legacy number) is shown as stored.
const BRAZIL = /^\+55(\d{2})(\d{4,5})(\d{4})$/

export function formatPhone(phone: string): string {
  const match = BRAZIL.exec(phone)
  return match ? `(${match[1]}) ${match[2]}-${match[3]}` : phone
}

// E.164: "+", a country code that doesn't start with 0, up to 15 digits in all.
const E164 = /^\+[1-9]\d{7,14}$/

// Dialer and WhatsApp links for a stored phone, or null when it isn't E.164 (a raw legacy
// number would make a broken link, so there is no link at all).
export function contactLinks(phone: string): { call: string; whatsapp: string } | null {
  if (!E164.test(phone)) return null
  return { call: `tel:${phone}`, whatsapp: `https://wa.me/${phone.slice(1)}` }
}
