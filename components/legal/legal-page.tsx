/**
 * Página de un texto legal (Privacidad, Términos, Reembolsos). El texto está en `lib/legal/content.ts`
 * (común a las cuatro apps) y `lib/legal/app.ts` (lo propio de esta). Se abre sin cuenta ni suscripción.
 */
import Link from 'next/link'
import { LEGAL_UPDATED, linkify, type LegalDoc } from '@/lib/legal/content'
import { LEGAL_APP } from '@/lib/legal/app'

const S = {
  page: 'text-grafito',
  title: 'text-[28px] font-extrabold leading-tight tracking-tight',
  heading: 'text-[18px] font-extrabold tracking-tight',
  body: 'text-[15px] leading-relaxed text-muted-foreground',
  small: 'text-[13px] text-muted-foreground',
  link: 'font-semibold text-grafito underline underline-offset-2 break-words',
}

const DOCS = [
  { href: '/privacidad', label: 'Privacidad' },
  { href: '/terminos', label: 'Términos' },
  { href: '/reembolsos', label: 'Reembolsos' },
] as const

function Text({ text }: { text: string }) {
  return (
    <>
      {linkify(text).map((part, i) =>
        part.href ? (
          <a key={i} href={part.href} className={S.link}>
            {part.text}
          </a>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  )
}

/** Los tres enlaces, para el pie de las pantallas de acceso y los ajustes. */
export function LegalLinks({ className = '' }: { className?: string }) {
  return (
    <nav aria-label="Información legal" className={`flex flex-wrap items-center justify-center gap-x-4 gap-y-1 ${S.small} ${className}`}>
      {DOCS.map((d) => (
        <Link key={d.href} href={d.href} className="inline-flex min-h-11 items-center underline underline-offset-2">
          {d.label}
        </Link>
      ))}
    </nav>
  )
}

export function LegalPage({ doc }: { doc: LegalDoc }) {
  return (
    <main className={`mx-auto w-full max-w-[640px] px-6 pb-[calc(2.5rem+env(safe-area-inset-bottom))] pt-[calc(1rem+env(safe-area-inset-top))] ${S.page}`}>
      <Link href="/" className={`inline-flex min-h-11 items-center font-semibold ${S.small}`}>
        ← Volver a {LEGAL_APP.name}
      </Link>
      <h1 className={`mt-4 ${S.title}`}>{doc.title}</h1>
      <p className={`mt-2 ${S.body}`}>{doc.intro}</p>
      <p className={`mt-1 ${S.small}`}>Última actualización: {LEGAL_UPDATED}</p>
      {doc.sections.map((section) => (
        <section key={section.heading} className="mt-8">
          <h2 className={S.heading}>{section.heading}</h2>
          {section.paragraphs?.map((p) => (
            <p key={p} className={`mt-2 ${S.body}`}>
              <Text text={p} />
            </p>
          ))}
          {section.list && (
            <ul className={`mt-2 list-disc space-y-1.5 pl-5 ${S.body}`}>
              {section.list.map((item) => (
                <li key={item}>
                  <Text text={item} />
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
      <LegalLinks className="mt-10" />
    </main>
  )
}
