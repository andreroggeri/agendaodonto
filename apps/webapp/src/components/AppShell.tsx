import { Badge, VisuallyHidden } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import { Link, useLocation } from '@tanstack/react-router'
import { Settings } from 'lucide-react'
import { useLayoutEffect, type ReactNode } from 'react'
import { useApiMeRetrieve } from '../api/generated/endpoints'
import { useAwaitingReplySummary } from '../messages/queries'
import { iconSize, media } from '../tokens'
import { BANNER_POLL_MS, useWhatsAppStatus } from '../whatsapp/queries'
import { SessionBanner } from '../whatsapp/SessionBanner'
import { NAV_ITEMS } from './nav'
import classes from './AppShell.module.css'

const PRACTICE = { full: 'Dra. Luana Elisa Doretto Campos', short: 'Dra. Luana Doretto' }

export function AppShell({ children }: { children: ReactNode }) {
  const phone = useMediaQuery(media.phone, false, { getInitialValueInEffect: false })
  const isOnMessages = useLocation({ select: (location) => location.pathname === '/mensagens' })
  const awaitingCount = useAwaitingReplySummary(isOnMessages).data?.awaiting_reply_count ?? 0

  // Mirrored on <html> so phone styles in global.css also reach portals (dialogs, dropdowns).
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute('data-phone', phone)
    return () => document.documentElement.removeAttribute('data-phone')
  }, [phone])

  return (
    <div className={classes.shell} data-phone={phone || undefined}>
      <header className={classes.header}>
        <div className={classes.headerInner}>
          <span className={classes.wordmark}>{phone ? PRACTICE.short : PRACTICE.full}</span>
          {!phone && (
            <nav aria-label="Menu" className={classes.topNav}>
              {NAV_ITEMS.map((item) => (
                <Link key={item.to} to={item.to} className={classes.navItem}>
                  {item.label}
                  {item.to === '/mensagens' && awaitingCount > 0 && (
                    <Badge
                      size="xs"
                      variant="light"
                      className={`${classes.navBadge} ao-num`}
                      aria-label={`${awaitingCount} aguardando resposta`}
                    >
                      {awaitingCount}
                    </Badge>
                  )}
                </Link>
              ))}
            </nav>
          )}
          <div className={classes.headerActions}>
            <WhatsAppHeaderLink phone={phone} />
            <Link
              to="/configuracoes"
              className={`${classes.navItem} ${classes.settingsLink}`}
              aria-label="Configurações"
              title="Configurações"
            >
              <Settings size={iconSize.md} aria-hidden />
            </Link>
          </div>
          {!phone && <SignedInUser />}
        </div>
      </header>

      <main className={classes.main}>
        <SessionBanner />
        {children}
      </main>

      {phone && (
        <nav aria-label="Abas" className={classes.tabBar}>
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <Link key={to} to={to} className={classes.tab}>
              <span className={classes.tabIcon}>
                <Icon size={iconSize.tab} aria-hidden />
                {to === '/mensagens' && awaitingCount > 0 && (
                  <Badge
                    size="xs"
                    className={`${classes.tabBadge} ao-num`}
                    aria-label={`${awaitingCount} aguardando resposta`}
                  >
                    {awaitingCount}
                  </Badge>
                )}
              </span>
              <span className={classes.tabLabel}>{label}</span>
            </Link>
          ))}
        </nav>
      )}
    </div>
  )
}

const WHATSAPP_LABEL = { connected: 'WhatsApp conectado', down: 'WhatsApp desconectado', connecting: 'WhatsApp' }
// Screen readers on a phone hear the state the dot shows.
const WHATSAPP_A11Y_LABEL = { ...WHATSAPP_LABEL, connecting: 'WhatsApp conectando' }

function WhatsAppHeaderLink({ phone }: { phone: boolean }) {
  const onWhatsAppPage = useLocation({ select: (location) => location.pathname === '/whatsapp' })
  const { data, isError } = useWhatsAppStatus(BANNER_POLL_MS, { enabled: !onWhatsAppPage })
  // A failed refresh keeps the last data, so the error wins over a cached "connected".
  const state = isError || data?.state === 'qr' ? 'down' : data?.state === 'connected' ? 'connected' : 'connecting'
  return (
    <>
      <Link to="/whatsapp" className={classes.navItem} aria-label={phone ? WHATSAPP_A11Y_LABEL[state] : undefined}>
        <span className={classes.whatsappDot} data-state={state} aria-hidden />
        {phone ? 'WhatsApp' : WHATSAPP_LABEL[state]}
      </Link>
      {/* Always present, so screen readers hear state changes (SessionBanner skips "connecting"). */}
      <VisuallyHidden component="output">{WHATSAPP_A11Y_LABEL[state]}</VisuallyHidden>
    </>
  )
}

// Who is signed in, from tinyauth. The name when Pocket ID has one, else the email.
function SignedInUser() {
  const me = useApiMeRetrieve()
  if (!me.data) return null
  return <span className={classes.user}>{me.data.name || me.data.email}</span>
}
