import { useMediaQuery } from '@mantine/hooks'
import { Link } from '@tanstack/react-router'
import { useLayoutEffect, type ReactNode } from 'react'
import { useApiMeRetrieve } from '../api/generated/endpoints'
import { iconSize, media } from '../tokens'
import { SessionBanner } from '../whatsapp/SessionBanner'
import { NAV_ITEMS } from './nav'
import classes from './AppShell.module.css'

const PRACTICE = { full: 'Dra. Luana Elisa Doretto Campos', short: 'Dra. Luana Doretto' }

export function AppShell({ children }: { children: ReactNode }) {
  const phone = useMediaQuery(media.phone, false, { getInitialValueInEffect: false })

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
                <Link
                  key={item.to}
                  to={item.to}
                  className={classes.navItem}
                  data-end={item.to === '/whatsapp' || undefined}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          )}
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
              </span>
              <span className={classes.tabLabel}>{label}</span>
            </Link>
          ))}
        </nav>
      )}
    </div>
  )
}

// Who is signed in, from tinyauth. The name when Pocket ID has one, else the email.
function SignedInUser() {
  const me = useApiMeRetrieve()
  if (!me.data) return null
  return <span className={classes.user}>{me.data.name || me.data.email}</span>
}
