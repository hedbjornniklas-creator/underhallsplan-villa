'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, CircleHelp, Search, X } from 'lucide-react'
import {
  recommendedTuHelp, searchTuHelp, TU_HELP_ARTICLES, TU_HELP_CATEGORIES,
  type TuHelpArticle, type TuHelpCategory, type TuHelpContext,
} from '@/lib/tu/help'
import './tu-help.css'

export default function TuHelp({ context = 'overview' }: { context?: TuHelpContext }) {
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const articleTitle = useRef<HTMLHeadingElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<TuHelpCategory | ''>('')
  const [article, setArticle] = useState<TuHelpArticle | null>(null)
  const results = searchTuHelp(query, category || undefined)
  const browsing = !query.trim() && !category

  useEffect(() => {
    if (!open) return
    const body = document.body
    const previousOverflow = body.style.overflow
    const previousPadding = body.style.paddingRight
    const gap = window.innerWidth - document.documentElement.clientWidth
    if (gap > 0) body.style.paddingRight = `${parseFloat(getComputedStyle(body).paddingRight) + gap}px`
    body.style.overflow = 'hidden'
    return () => {
      body.style.overflow = previousOverflow
      body.style.paddingRight = previousPadding
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    content.current?.scrollTo(0, 0)
    if (article) articleTitle.current?.focus({ preventScroll: true })
    else search.current?.focus({ preventScroll: true })
  }, [open, article])

  function show() {
    setQuery('')
    setCategory('')
    setArticle(null)
    dialog.current?.showModal()
    setOpen(true)
  }

  function close() {
    dialog.current?.close()
  }

  function articleList(articles: readonly TuHelpArticle[]) {
    return <ul className="tu-help-list">{articles.map(item => <li key={item.id}>
      <button type="button" onClick={() => setArticle(item)}>
        <span><strong>{item.title}</strong><span>{item.summary}</span></span>
        <ChevronRight size={18} aria-hidden />
      </button>
    </li>)}</ul>
  }

  return <>
    <button ref={trigger} type="button" className="tu-help-trigger" onClick={show}
      aria-haspopup="dialog" aria-controls={id} aria-expanded={open} title="Hjälp för tekniska utredningar">
      <CircleHelp size={18} aria-hidden /><span>Hjälp</span>
    </button>
    <dialog ref={dialog} id={id} className="tu-help-dialog" aria-labelledby={`${id}-title`}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); close() }}
      onClose={event => {
        event.stopPropagation()
        setOpen(false)
        if (trigger.current?.isConnected) trigger.current.focus({ preventScroll: true })
      }}
      onClick={event => {
        if (event.target !== dialog.current) return
        const rect = dialog.current.getBoundingClientRect()
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close()
      }}>
      <header className="tu-help-header">
        <div><p>Tekniska utredningar</p><h2 id={`${id}-title`}>Hjälp för TU</h2></div>
        <button type="button" className="tu-help-icon" onClick={close} aria-label="Stäng hjälpen" title="Stäng hjälpen"><X size={21} aria-hidden /></button>
      </header>
      <div className="tu-help-content" ref={content}>
        {article ? <>
          <button type="button" className="tu-help-back" onClick={() => setArticle(null)}><ArrowLeft size={18} aria-hidden />Tillbaka till frågorna</button>
          <article>
            <p className="tu-help-category">{TU_HELP_CATEGORIES.find(item => item.id === article.category)?.title}</p>
            <h3 ref={articleTitle} tabIndex={-1}>{article.title}</h3>
            <p className="tu-help-summary">{article.summary}</p>
            <ol className="tu-help-steps">{article.steps.map(step => <li key={step}>{step}</li>)}</ol>
            {article.note ? <p className="tu-help-note">{article.note}</p> : null}
          </article>
          <section aria-label="Relaterade frågor"><h4>Relaterade frågor</h4>
            {articleList(article.related.map(related => TU_HELP_ARTICLES.find(item => item.id === related)!))}
          </section>
        </> : <>
          <label className="tu-help-label" htmlFor={`${id}-search`}>Sök i TU-hjälpen</label>
          <div className="tu-help-search">
            <Search size={18} aria-hidden />
            <input ref={search} id={`${id}-search`} type="search" value={query} placeholder="Uppdragsnummer, bilder, skicka…"
              onChange={event => setQuery(event.target.value)} />
            {query ? <button type="button" className="tu-help-icon" aria-label="Rensa sökning" title="Rensa sökning" onClick={() => { setQuery(''); search.current?.focus() }}><X size={17} aria-hidden /></button> : null}
          </div>
          <label className="tu-help-label" htmlFor={`${id}-category`}>Område</label>
          <select id={`${id}-category`} className="tu-help-select" value={category} onChange={event => setCategory(event.target.value as TuHelpCategory | '')}>
            <option value="">Alla områden</option>
            {TU_HELP_CATEGORIES.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
          {browsing ? <>
            <section aria-label="Vanliga frågor här"><h3>Vanliga frågor här</h3>{articleList(recommendedTuHelp(context))}</section>
            <nav className="tu-help-topics" aria-label="Alla hjälpområden"><h3>Alla områden</h3>{TU_HELP_CATEGORIES.map(item =>
              <button type="button" key={item.id} onClick={() => { setCategory(item.id); content.current?.scrollTo(0, 0); search.current?.focus({ preventScroll: true }) }}>
                <span>{item.title}</span><ChevronRight size={18} aria-hidden />
              </button>)}</nav>
          </> : <section aria-label="Sökresultat">
            <p className="tu-help-result-count" role="status">{results.length} {results.length === 1 ? 'fråga' : 'frågor'}</p>
            {results.length ? articleList(results) : <div className="tu-help-empty">
              <h3>Inga frågor hittades</h3><p>Prova ett kortare sökord eller välj ett annat område.</p>
              <button type="button" className="tu-help-back" onClick={() => { setQuery(''); setCategory(''); search.current?.focus() }}>Visa alla frågor</button>
            </div>}
          </section>}
        </>}
      </div>
    </dialog>
  </>
}
