import type { ReactNode } from 'react'
import { useOwner } from '@/lib/access/owner'
import { COMPANY_NOTICE, picksDateNote, PICKS_NOTICE, productFacts, shortName, type Option, type Product, type ProductPick, type TypePicks } from '@/lib/axis/guide/picks'
import type { PickFit } from '@/lib/axis/guide/choose'
import { formatNumber, formatWholeCurrency } from '@/lib/format'
import { todayISO } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { ChevronDown } from './icons'
import { AxisMark } from './axis-mark'

/** Nombre y ficha (tipo, ISIN, comisión). El ISIN se puede seleccionar para copiarlo en la plataforma. */
export function ProductLine({ product, strong = false }: { product: Product; strong?: boolean }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <p className={cn('break-words leading-snug text-grafito text-pretty', strong ? 'text-[14px] font-extrabold' : 'text-[12.5px] font-bold')}>{product.name}</p>
      <p className="select-text break-words text-[11.5px] font-medium leading-snug text-muted-foreground text-pretty">{productFacts(product)}</p>
    </div>
  )
}

/** El segundo fondo, cuando el elegido va acompañado. */
export function CompanionLine({ companion }: { companion: NonNullable<ProductPick['companion']> }) {
  return (
    <div className="space-y-0.5 pt-1">
      <p className="text-[11.5px] font-semibold text-axis-indigo">Y un {companion.pct} % de esa parte, en este otro:</p>
      <ProductLine product={companion.product} strong />
    </div>
  )
}

const costLabel = (cents: number) => (cents < 100 ? '< 1 €' : formatWholeCurrency(cents / 100))

/** Con qué datos tuyos se ha elegido: por qué, dónde y lo que costaría cada uno de los comparados. */
function FitDetails({ fit }: { fit: PickFit }) {
  return (
    <div className="space-y-2.5">
      <ul className="list-disc space-y-1 pl-4 text-[12.5px] font-medium leading-snug text-grafito/85 text-pretty">
        {fit.reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      <p className="text-[12.5px] font-medium leading-snug text-grafito/85 text-pretty">
        <span className="font-bold text-grafito">Dónde: </span>
        {fit.where}
        {fit.stale && <span className="font-bold text-negative"> Las miré hace más de tres meses: pueden haber cambiado.</span>}
      </p>
      {fit.missing.length > 0 && (
        <p className="rounded-xl bg-axis-soft px-3 py-2 text-[12px] font-semibold leading-snug text-axis-indigo text-pretty">Para afinar más, dime en «Tu perfil»: {fit.missing.join('; ')}.</p>
      )}
      {fit.compared.length > 1 && (
        <details className="group rounded-xl border border-border px-3">
          <summary className="flex cursor-pointer list-none items-center justify-between py-2.5 text-[12.5px] font-semibold text-axis-indigo [&::-webkit-details-marker]:hidden">
            Lo que he comparado
            <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
          </summary>
          <div className="space-y-2 pb-3">
            <ul className="divide-y divide-border">
              {fit.compared.map((c, i) => (
                <li key={`${c.product.name}|${c.companion?.name ?? ''}`} className="flex items-baseline justify-between gap-3 py-2">
                  <span className={cn('min-w-0 break-words text-[12px] leading-snug text-grafito text-pretty', i === 0 ? 'font-bold' : 'font-medium')}>
                    {shortName(c.product)}
                    {c.companion ? ` + ${shortName(c.companion)}` : ''} · {c.product.kind}
                    {c.note ? <span className="block text-muted-foreground">{c.note}</span> : null}
                  </span>
                  <span className="whitespace-nowrap text-right text-[12px] font-bold tabular-nums text-grafito">
                    {costLabel(c.cost.totalCents)}
                    <span className="block font-medium text-muted-foreground">{formatNumber(c.cost.pct, 2)} % al año</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-[11.5px] font-medium leading-snug text-muted-foreground text-pretty">
              Coste en {fit.years} años (comisiones y compras). {fit.basis} Al ordenar, también resta puntos no poder traspasar sin impuestos, estar menos repartido, alejarse de tu mezcla o tener que llevar dos fondos, y suma tenerlo ya: eso es criterio de Finax.
            </p>
          </div>
        </details>
      )}
    </div>
  )
}

/** Las demás opciones, cada una con en qué se diferencia. */
function Options({ title, options }: { title: string; options: readonly Option[] }) {
  return (
    <div className="space-y-2.5 border-t border-border pt-2.5">
      <p className="text-[11.5px] font-semibold text-grafito/80">{title}</p>
      {options.map(({ product, why }) => (
        <div key={product.name} className="space-y-0.5">
          <ProductLine product={product} />
          <p className="text-[12px] font-medium leading-snug text-grafito/80 text-pretty">{why}</p>
        </div>
      ))}
    </div>
  )
}

/** Una elección: el producto, por qué ese y las otras opciones. Si el tipo no encaja con tu plan, no es «la mejor para ti». */
export function PickBody({ pick, recommended = true }: { pick: ProductPick; recommended?: boolean }) {
  return (
    <div className="space-y-2">
      <p className="w-fit rounded-full bg-axis-soft px-2.5 py-0.5 text-[11px] font-bold text-axis-indigo">{recommended ? 'La mejor para ti' : 'La que elegiría de estas'}</p>
      <ProductLine product={pick.main} strong />
      {pick.companion && <CompanionLine companion={pick.companion} />}
      <p className="text-[12.5px] font-medium leading-snug text-grafito/80 text-pretty">{pick.why}</p>
      {pick.fit && <FitDetails fit={pick.fit} />}
      <Options title="Otras opciones" options={pick.alternatives} />
    </div>
  )
}

/** Con qué criterio se elige y de cuándo son los datos. */
export function PicksFootnote({ products }: { products: readonly Product[] }) {
  const date = picksDateNote(todayISO(), products)
  return (
    <p className="text-[11.5px] font-medium leading-snug text-muted-foreground text-pretty">
      {products[0]?.kind === 'Acción' ? COMPANY_NOTICE : PICKS_NOTICE} <span className={cn(date.stale && 'font-bold text-negative')}>{date.text}</span>
    </p>
  )
}

export function PickBox({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-2.5 rounded-2xl border border-axis-blue/30 bg-background/60 p-3.5">
      <p className="flex items-center gap-1.5 text-[12px] font-bold text-axis-indigo">
        <AxisMark size={14} />
        {title}
      </p>
      {children}
    </div>
  )
}

/** «Cuál elegiría»: el producto exacto de un tipo de la guía; uno por país, sector o tema si los tiene. */
export function TypePicksBox({ picks, recommended }: { picks: TypePicks; recommended: boolean }) {
  // Solo en la cuenta del dueño (lib/access/owner.ts).
  const owner = useOwner()
  if (!owner) return null
  const title = recommended ? 'Cuál elegiría' : 'Si algún día quieres uno, cuál elegiría'
  if (picks.kind === 'none')
    return (
      <PickBox title="Cuál elegiría">
        <p className="text-[12.5px] font-semibold leading-snug text-grafito text-pretty">{picks.reason}</p>
        <Options title="En su lugar miraría, por este orden" options={picks.instead} />
        <PicksFootnote products={picks.instead.map((x) => x.product)} />
      </PickBox>
    )
  const products = picks.picks.flatMap((p) => [p.main, ...p.alternatives.map((a) => a.product)])
  return (
    <PickBox title={title}>
      {picks.picks.length === 1 ? (
        <PickBody pick={picks.picks[0]} recommended={recommended} />
      ) : (
        <div className="divide-y divide-border">
          {picks.picks.map((p) => (
            <details key={p.label} className="group" open={p.keywords.length === 0}>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-2.5 [&::-webkit-details-marker]:hidden">
                <span className="min-w-0">
                  <span className="block text-[12.5px] font-bold text-grafito">{p.label}</span>
                  <span className="block text-[11.5px] font-medium leading-snug text-muted-foreground text-pretty group-open:hidden">{[p.main, ...p.alternatives.map((a) => a.product)].map((x) => shortName(x)).join(' · ')}</span>
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
              </summary>
              <div className="pb-3">
                <PickBody pick={p} recommended={recommended} />
              </div>
            </details>
          ))}
        </div>
      )}
      <PicksFootnote products={products} />
    </PickBox>
  )
}
