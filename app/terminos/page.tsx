import type { Metadata } from 'next'
import { LegalPage } from '@/components/legal/legal-page'
import { LEGAL_APP } from '@/lib/legal/app'
import { termsDoc } from '@/lib/legal/content'

const doc = termsDoc(LEGAL_APP)

export const metadata: Metadata = { title: `${doc.title} · ${LEGAL_APP.name}` }

export default function Page() {
  return <LegalPage doc={doc} />
}
