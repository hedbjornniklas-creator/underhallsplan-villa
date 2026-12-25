export type SupplierCustomerBilling = { version: 1; mode: 'agreement' | 'none' } | {
  version: 1 | 2; mode: 'separate'; description: string; markupPercent: number | null; vatRate: 0 | 6 | 12 | 25 | null; evidence: string
} | { version: 2; mode: 'fixed' | 'pending' | 'none' } | {
  version: 2; mode: 'agreement'; agreementKey: string; fingerprint: string
}

export function normalizeSupplierCustomerBilling(value: unknown): SupplierCustomerBilling {
  const invalid = (): never => { throw new Error('INVOICE_INVALID') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  const v = value as Record<string, unknown>
  if (![1, 2].includes(Number(v.version)) || typeof v.version !== 'number' || !(v.version === 1 ? ['agreement', 'separate', 'none'] : ['agreement', 'separate', 'none', 'fixed', 'pending']).includes(String(v.mode))) invalid()
  const bound = v.version === 2 && v.mode === 'agreement'
  const allowed = v.mode === 'separate' ? ['version', 'mode', 'description', 'markupPercent', 'vatRate', 'evidence'] : bound ? ['version', 'mode', 'agreementKey', 'fingerprint'] : ['version', 'mode']
  if (Object.keys(v).some(key => !allowed.includes(key))) invalid()
  if (bound) {
    if (typeof v.agreementKey !== 'string' || !/^(base|change):[^\s\x00-\x1f]{1,240}$/.test(v.agreementKey) || typeof v.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(v.fingerprint)) invalid()
    return { version: 2, mode: 'agreement', agreementKey: v.agreementKey as string, fingerprint: v.fingerprint as string }
  }
  if (v.mode !== 'separate') return v.version === 1 ? { version: 1, mode: v.mode as 'agreement' | 'none' } : { version: 2, mode: v.mode as 'fixed' | 'pending' | 'none' }
  if (typeof v.description !== 'string' || v.description.length > 1500 || typeof v.evidence !== 'string' || v.evidence.length > 2000 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v.description + v.evidence) ||
    v.markupPercent !== null && (typeof v.markupPercent !== 'number' || !Number.isFinite(v.markupPercent) || v.markupPercent < 0 || v.markupPercent > 1000 || Math.abs(v.markupPercent * 100 - Math.round(v.markupPercent * 100)) > .00001) ||
    v.vatRate !== null && (typeof v.vatRate !== 'number' || ![0, 6, 12, 25].includes(v.vatRate))) invalid()
  return { version: v.version as 1 | 2, mode: 'separate', description: (v.description as string).trim(), evidence: (v.evidence as string).trim(), markupPercent: v.markupPercent as number | null, vatRate: v.vatRate as 0 | 6 | 12 | 25 | null }
}

// Only pass this project's allocations. An explicit legacy review remains valid
// for older common costs. The queue checks each row's billing choice separately.
export function supplierTargetAssigned(row: { itemId?: unknown; changeId?: unknown; otherTarget?: unknown }) {
  return Boolean(row.itemId || row.changeId || row.otherTarget === true)
}

export function supplierProjectDistributionReady(status: unknown, rows: ReadonlyArray<{ id?: unknown; itemId?: unknown; changeId?: unknown; otherTarget?: unknown }>) {
  return status === 'approved' || (status === 'registered' && rows.length > 0 &&
    rows.every(row => typeof row.id === 'string' && row.id.length > 0 && supplierTargetAssigned(row)))
}

export function supplierCustomerBillingIssues(value: SupplierCustomerBilling | undefined): string[] {
  if (value?.mode !== 'separate') return []
  return [!value.description && 'Ange kundtext.', value.markupPercent === null && 'Ange entreprenörsarvode, även om det är 0 %.',
    value.vatRate === null && 'Välj kundmoms.'].filter((v): v is string => Boolean(v))
}
