'use client'

import { useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'

const collator = new Intl.Collator('sv-SE', { numeric: true, sensitivity: 'base' })
type Value = string | number | boolean | null | undefined

export function useBillingSort<Field extends string>(initial: Field, descending = true) {
  const [sort, setSort] = useState({ field: initial, descending })
  function heading(field: Field, label: string, numeric = false) {
    const active = sort.field === field
    const Icon = sort.descending ? ArrowDown : ArrowUp
    return <th scope="col" className={numeric ? 'gbf-number' : undefined} aria-sort={!active ? 'none' : sort.descending ? 'descending' : 'ascending'}>
      <button type="button" onClick={() => setSort({ field, descending: active ? !sort.descending : numeric || field === 'date' })}>
        <span>{label}</span>{active && <Icon aria-hidden size={13} />}
      </button>
    </th>
  }
  function compare(a: Value, b: Value) {
    if (a == null || b == null) return Number(a == null) - Number(b == null)
    const result = typeof a === 'string' || typeof b === 'string' ? collator.compare(String(a), String(b)) : Number(a) - Number(b)
    return sort.descending ? -result : result
  }
  return { field: sort.field, compare, heading }
}

export function BillingFilters({ label, options, value, onChange, count, colored = false }: {
  label: string; options: [string, string][]; value: string; onChange: (value: string) => void; count: string; colored?: boolean
}) {
  return <div className="sir-tools gbf-list-tools">
    <div role="group" aria-label={label}>{options.map(([key, text]) =>
      <button key={key} type="button" aria-pressed={value === key} data-status={colored ? key : undefined}
        onClick={() => onChange(key)}>{text}</button>)}</div>
    <span role="status">{count}</span>
  </div>
}
