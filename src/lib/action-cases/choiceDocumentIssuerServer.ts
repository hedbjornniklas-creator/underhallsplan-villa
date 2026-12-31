import 'server-only'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { normalizeContractSenderProfile } from './contractSenderProfile'

// Only called after project authorization. Archived orders serve the frozen PDF.
export async function choiceDocumentIssuer(orgId: string, caseId: string, kind: 'offer' | 'order') {
  const db = createSupabaseAdminClient()
  const binding = await db.from('action_case_contract_senders').select('snapshot')
    .eq('org_id', orgId).eq('action_case_id', caseId).maybeSingle()
  if (binding.error) throw new Error('CUSTOMER_CHOICE_PDF_FAILED')
  if (binding.data) {
    const sender = normalizeContractSenderProfile(binding.data.snapshot)
    if (sender.organizationId !== orgId) throw new Error('CUSTOMER_CHOICE_PDF_FAILED')
    return kind === 'order' ? sender.legalName : sender.name
  }
  const org = await db.from('organizations').select('name,legal_name').eq('id', orgId).maybeSingle()
  if (org.error || !org.data) throw new Error('CUSTOMER_CHOICE_PDF_FAILED')
  if (kind === 'order') {
    if (!org.data.legal_name?.trim()) throw new Error('ORDER_LEGAL_NAME')
    return org.data.legal_name.trim() as string
  }
  if (!org.data.name?.trim()) throw new Error('CUSTOMER_CHOICE_PDF_FAILED')
  return org.data.name.trim() as string
}
