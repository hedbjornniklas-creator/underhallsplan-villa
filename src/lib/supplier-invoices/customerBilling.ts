export type SupplierCustomerBilling = { version: 1; mode: 'agreement' | 'none' } | {
  version: 1; mode: 'separate'; description: string; markupPercent: number | null; vatRate: 0 | 6 | 12 | 25 | null; evidence: string
}

export function normalizeSupplierCustomerBilling(value: unknown): SupplierCustomerBilling {
  const invalid = (): never => { throw new Error('INVOICE_INVALID') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  const v = value as Record<string, unknown>
  if (v.version !== 1 || !['agreement', 'separate', 'none'].includes(String(v.mode))) invalid()
  const allowed = v.mode === 'separate' ? ['version', 'mode', 'description', 'markupPercent', 'vatRate', 'evidence'] : ['version', 'mode']
  if (Object.keys(v).some(key => !allowed.includes(key))) invalid()
  if (v.mode !== 'separate') return { version: 1, mode: v.mode as 'agreement' | 'none' }
  if (typeof v.description !== 'string' || v.description.length > 1500 || typeof v.evidence !== 'string' || v.evidence.length > 2000 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v.description + v.evidence) ||
    v.markupPercent !== null && (typeof v.markupPercent !== 'number' || !Number.isFinite(v.markupPercent) || v.markupPercent < 0 || v.markupPercent > 1000 || Math.abs(v.markupPercent * 100 - Math.round(v.markupPercent * 100)) > .00001) ||
    v.vatRate !== null && (typeof v.vatRate !== 'number' || ![0, 6, 12, 25].includes(v.vatRate))) invalid()
  return { version: 1, mode: 'separate', description: (v.description as string).trim(), evidence: (v.evidence as string).trim(), markupPercent: v.markupPercent as number | null, vatRate: v.vatRate as 0 | 6 | 12 | 25 | null }
}

export function supplierCustomerBillingIssues(value: SupplierCustomerBilling | undefined): string[] {
  if (value?.mode !== 'separate') return []
  return [!value.description && 'Ange kundtext.', value.markupPercent === null && 'Ange entreprenörsarvode, även om det är 0 %.',
    value.vatRate === null && 'Välj kundmoms.', !value.evidence && 'Ange hänvisning till överenskommelsen med kunden.'].filter((v): v is string => Boolean(v))
}
