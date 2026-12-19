const pad = (n: number) => String(n).padStart(2, '0')

// A local Date as the value of <input type="date"> (YYYY-MM-DD) and <input type="time"> (HH:MM).
export const toDateInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const toTimeInput = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
