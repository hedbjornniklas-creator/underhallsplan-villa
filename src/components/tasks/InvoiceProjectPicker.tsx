'use client'

import { useId, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { ActionCaseView } from '@/lib/action-cases/contracts'
import { projectLabel } from '@/lib/action-cases/projectNavigation'

function searchKey(value: string) {
  return value.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
}

type Option = { id: string; projectNumber: ActionCaseView['projectNumber']; title: string }

export default function InvoiceProjectPicker({ label, projects, value, allowOutside, onPick, onSearch }: {
  label: string
  projects: readonly Option[]
  value: string
  allowOutside?: boolean
  onPick: (id: string, enter: boolean) => void
  onSearch: (typing: boolean) => void
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState<string | null>(null)
  const [index, setIndex] = useState(0)
  const open = query !== null
  const options = allowOutside ? [...projects, { id: 'outside', projectNumber: null, title: 'Ej projekt' }] : projects
  const selected = options.find(p => p.id === value)
  const display = selected ? projectLabel(selected) : value ? 'Inaktivt projekt' : ''
  const term = searchKey(query ?? '')
  const matches = term ? options.filter(p => /^\d+$/.test(term)
    ? String(p.projectNumber ?? '').startsWith(term) : searchKey(p.title).includes(term)) : options
  const current = matches[index]

  // The invoice pane scrolls separately from the PDF. Anchor the list to the field, not the document.
  useLayoutEffect(() => {
    if (!open) return
    const field = input.current!
    const popup = list.current!
    function position() {
      const box = field.getBoundingClientRect()
      const width = field.closest('tr')?.getBoundingClientRect().width ?? box.width
      const below = window.innerHeight - box.bottom
      const above = below < 270 && box.top > below
      Object.assign(popup.style, {
        left: box.left + 'px', width: Math.min(width, window.innerWidth - box.left - 8) + 'px',
        maxHeight: Math.min(340, (above ? box.top : below) - 10) + 'px',
        top: above ? 'auto' : box.bottom + 'px',
        bottom: above ? window.innerHeight - box.top + 'px' : 'auto',
      })
    }
    position()
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [open])

  useLayoutEffect(() => {
    if (open) list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [open, index, term])

  function search(text: string | null) {
    setQuery(text)
    setIndex(0)
    onSearch(Boolean(text))
  }
  function choose(project: string, enter: boolean) {
    search(null)
    onPick(project, enter)
    const amount = input.current?.closest('tr')?.querySelector<HTMLInputElement>('.sir-amount')
    amount?.focus()
    // React sets the suggested value after onPick returns. Select the new value for immediate replacement.
    requestAnimationFrame(() => { if (amount && document.activeElement === amount) amount.select() })
  }
  return <div className="sir-project-picker">
    <input ref={input} role="combobox" aria-label={label} aria-autocomplete="list" aria-expanded={open}
      aria-controls={open ? id : undefined} aria-activedescendant={open && current ? id + '-' + index : undefined}
      aria-invalid={Boolean(value && !selected)} autoComplete="off" placeholder={display || 'Välj projekt'} title={display}
      value={query ?? display} onFocus={e => e.currentTarget.select()} onBlur={() => search(null)}
      onClick={() => { if (!open) search('') }}
      onChange={event => search(event.target.value)}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Escape' && open) {
          event.stopPropagation()
          event.preventDefault()
          search(null)
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          if (!open) search('')
          else setIndex(Math.max(0, Math.min(matches.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))))
        } else if (event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey && term && current)) {
          event.preventDefault()
          if (event.repeat) return
          if (open && current) choose(current.id, event.key === 'Enter')
          else if (!open && selected) choose(selected.id, true)
          else if (!open) search('')
        }
      }} />
    <button type="button" className="sir-project-arrow" tabIndex={-1} aria-label={'Visa projekt för ' + label.toLowerCase()}
      title="Visa projekt" onMouseDown={e => e.preventDefault()} onClick={() => {
        input.current?.focus()
        search(open ? null : '')
      }}><ChevronDown size={15} aria-hidden /></button>
    {open && <div ref={list} id={id} role="listbox" aria-label="Projektförslag" className="sir-project-options"
      onMouseDown={event => event.preventDefault()}>
      <div aria-hidden className="sir-project-columns"><span>Projektnr</span><span>Projektnamn</span></div>
      {matches.map((project, i) => <div role="option" key={project.id} id={id + '-' + i}
        aria-selected={i === index} onClick={() => choose(project.id, false)}>
        <span>{project.projectNumber}</span><span>{project.title}</span>
      </div>)}
      {!matches.length && <div role="option" aria-disabled="true" aria-selected="false">Inga matchande projekt</div>}
    </div>}
  </div>
}
