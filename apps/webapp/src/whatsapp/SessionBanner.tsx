import { Link, useLocation } from '@tanstack/react-router'
import { BANNER_POLL_MS, useWhatsAppStatus } from './queries'
import classes from './WhatsApp.module.css'

// Shown on every screen while WhatsApp needs pairing or messaging is down, since Reminders stop
// going out. "connecting" is a routine reconnect, back in seconds, so it doesn't count.
// Stays quiet until the first answer arrives, so it never flashes on load.
export function SessionBanner() {
  const status = useWhatsAppStatus(BANNER_POLL_MS)
  const onWhatsAppPage = useLocation({ select: (location) => location.pathname === '/whatsapp' })

  const down = status.isError || (status.isSuccess && status.data.state === 'qr')
  if (!down || onWhatsAppPage) return null

  return (
    <div className={classes.banner} role="status">
      <span>
        {status.isError
          ? 'O WhatsApp está fora do ar. Os lembretes podem não estar saindo.'
          : 'O WhatsApp está desconectado. Os lembretes não estão saindo.'}
      </span>
      <Link to="/whatsapp" className={classes.bannerLink}>
        Ver WhatsApp
      </Link>
    </div>
  )
}
