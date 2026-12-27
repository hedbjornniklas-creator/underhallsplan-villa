'use client'
import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Minus, MoveHorizontal, Plus, RefreshCw } from 'lucide-react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import './supplier-invoice-pdf-preview.css'

type Source = File | string
const FirstPdf = createContext<{ source: string; read: () => Promise<Uint8Array> } | null>(null)

function pdfRequest(source: string) {
  let active: { controller: AbortController; bytes: Promise<Uint8Array> } | undefined
  return {
    source,
    read() {
      if (!active) {
        const controller = new AbortController()
        active = { controller, bytes: pdfBytes(source, controller.signal, INVOICE_MAX_BYTES) }
      }
      return active.bytes
    },
    cancel() { active?.controller.abort(); active = undefined },
  }
}

export function LoadInvoicePdf({ source, children }: { source: string; children: ReactNode }) {
  const load = useMemo(() => pdfRequest(source), [source])
  useEffect(() => {
    void load.read().catch(() => {}) // The mounted preview handles the failure.
    return load.cancel
  }, [load])
  return <FirstPdf.Provider value={load}>{children}</FirstPdf.Provider>
}
const INVOICE_MAX_BYTES = 4 * 1024 * 1024
async function pdfBytes(source: Source, signal: AbortSignal, maxBytes: number) {
  if (typeof source !== 'string') {
    if (source.size > maxBytes) throw Error('SIZE')
    return new Uint8Array(await source.arrayBuffer())
  }
  const response = await fetch(source, { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]), referrerPolicy: 'no-referrer' })
  if (!response.ok) throw Error(response.status === 401 || response.status === 403 ? 'AUTH' : 'FETCH')
  const reader = response.body?.getReader()
  if (!reader) throw Error('FETCH')
  const chunks: Uint8Array[] = []; let length = 0
  try {
    if (Number(response.headers.get('content-length')) > maxBytes) throw Error('SIZE')
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.length
      if (length > maxBytes) throw Error('SIZE')
      chunks.push(value)
    }
  } finally { await reader.cancel().catch(() => undefined) }
  const result = new Uint8Array(length); let offset = 0
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length }
  return result
}

// Keep a lightweight page box in the stack even after the canvas is released.
function PdfPage({ pdf, number, width, visible, label, onReady }: {
  pdf: PDFDocumentProxy; number: number; width: number; visible: boolean; label: string
  onReady: (ready: boolean) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [aspect, setAspect] = useState(595 / 842)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [text, setText] = useState('')
  useEffect(() => {
    const root = box.current
    if (!visible || !root) return
    let stopped = false, task: RenderTask | undefined
    const canvas = document.createElement('canvas')
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', `${label}, sida ${number} av ${pdf.numPages}`)
    canvas.setAttribute('aria-busy', 'true')
    root.appendChild(canvas)
    async function render() {
      try {
        const page = await pdf.getPage(number)
        if (stopped) return
        const base = page.getViewport({ scale: 1 })
        if (!Number.isFinite(base.width + base.height) || base.width <= 0 || base.height <= 0) throw Error('SIZE')
        setAspect(base.width / base.height)
        const area = page.getViewport({ scale: Math.min(width / base.width, 8192 / base.height) })
        const pixels = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(8_000_000 / (area.width * area.height)))
        canvas.width = Math.max(1, Math.floor(area.width * pixels))
        canvas.height = Math.max(1, Math.floor(area.height * pixels))
        task = page.render({ canvas, viewport: area, transform: [pixels, 0, 0, pixels, 0, 0] })
        await task.promise
        if (stopped) return
        canvas.setAttribute('aria-busy', 'false')
        setError(false)
        onReady(true)
        const content = await page.getTextContent().catch(() => null)
        if (!stopped && content) setText(content.items.flatMap(item => 'str' in item ? [item.str] : []).join(' ').slice(0, 50000))
      } catch {
        if (!stopped) { canvas.remove(); setError(true); onReady(true) }
      }
    }
    void render()
    return () => { stopped = true; task?.cancel(); canvas.width = 1; canvas.height = 1; canvas.remove() }
  }, [label, number, pdf, retry, visible, width, onReady])

  return <div className="supplier-pdf-page" style={{ width, height: Math.min(8192, Math.max(1, Math.round(width / aspect))) }}>
    <div ref={box} />
    {visible && text && <p className="sr-only" aria-label={`Text på PDF-sida ${number}`}>{text}</p>}
    {error && <div role="alert" className="supplier-pdf-message">Sida {number} kunde inte visas.
      <button type="button" className="gizmo-text-button" onClick={() => { setError(false); setRetry(n => n + 1) }}><RefreshCw size={16} />Försök igen</button>
    </div>}
  </div>
}

function pageAt(pages: HTMLCollection, y: number) {
  let lo = 0, hi = pages.length - 1
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if ((pages[mid] as HTMLElement).offsetTop <= y) lo = mid
    else hi = mid - 1
  }
  return lo
}

export default function SupplierInvoicePdfPreview({ source, label = 'Fakturans original-PDF', maxBytes = INVOICE_MAX_BYTES }: { source: Source; label?: string; maxBytes?: number }) {
  const firstPdf = useContext(FirstPdf)
  const passwordId = useId()
  const [loaded, setLoaded] = useState<{ source: Source; document: PDFDocumentProxy } | null>(null)
  const [page, setPage] = useState(1), [zoom, setZoom] = useState(1), [width, setWidth] = useState(0), [retry, setRetry] = useState(0)
  const [range, setRange] = useState([0, 1])
  const position = useRef({ index: 0, fraction: 0 })
  const [error, setError] = useState(''), [rendered, setRendered] = useState(false)
  const [passwordRequest, setPasswordRequest] = useState<{ source: Source; incorrect: boolean } | null>(null), [password, setPassword] = useState('')
  const providePassword = useRef<((password: string) => void) | null>(null), viewport = useRef<HTMLDivElement>(null), paper = useRef<HTMLDivElement>(null)
  const document = loaded?.source === source ? loaded.document : null

  useEffect(() => {
    const root = viewport.current
    if (!root) return
    const measure = () => { if (root.clientWidth >= 32) setWidth(root.clientWidth) }
    const observer = new ResizeObserver(measure)
    observer.observe(root); measure()
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const controller = new AbortController(); let stopped = false, task: PDFDocumentLoadingTask | undefined
    async function load() {
      setLoaded(null); setError(''); setPage(1); setZoom(1); setRendered(false); setPasswordRequest(null); setPassword('')
      position.current = { index: 0, fraction: 0 }
      setRange([0, 1])
      viewport.current?.scrollTo(0, 0)
      try {
        const [bytes, pdf] = await Promise.all([
          !retry && firstPdf?.source === source && maxBytes === INVOICE_MAX_BYTES
            ? firstPdf.read().then(b => b.slice()) : pdfBytes(source, controller.signal, maxBytes),
          import('pdfjs-dist'),
        ])
        if (stopped) return
        const assets = new URL(`/vendor/pdfjs/${pdf.version}/`, window.location.origin).href
        pdf.GlobalWorkerOptions.workerSrc = assets + 'pdf.worker.min.mjs'
        task = pdf.getDocument({ data: bytes, cMapUrl: assets + 'cmaps/', cMapPacked: true, standardFontDataUrl: assets + 'standard_fonts/', wasmUrl: assets + 'wasm/', iccUrl: assets + 'iccs/',
          disableWorkerRendering: true, enableXfa: false, canvasMaxAreaInBytes: 32 * 1024 * 1024 })
        task.onPassword = (update: (password: string) => void, reason: number) => {
          if (stopped) return
          providePassword.current = update; setPassword(''); setPasswordRequest({ source, incorrect: reason === pdf.PasswordResponses.INCORRECT_PASSWORD })
        }
        const result = await task.promise
        if (!stopped) { setPasswordRequest(null); providePassword.current = null; setLoaded({ source, document: result }) }
      } catch (e) {
        if (!stopped) setError((e as Error).message === 'AUTH' ? 'Du saknar åtkomst till PDF:en. Kontrollera att du är inloggad.'
          : (e as Error).message === 'SIZE' ? 'PDF:en är för stor för att förhandsvisa.'
          : 'PDF:en kunde inte visas. Försök igen eller öppna originalet separat.')
      }
    }
    void load()
    return () => { stopped = true; controller.abort(); providePassword.current = null; void task?.destroy().catch(() => undefined) }
  }, [source, maxBytes, retry, firstPdf])
  const pageWidth = Math.min(8192, Math.floor((width - 18) * zoom))
  useLayoutEffect(() => {
    const view = viewport.current, stack = paper.current
    if (!document || !view || !stack || pageWidth < 1) return
    const pages = stack.children
    // Restore the same place after zooming or fitting to a new pane width.
    const { index, fraction } = position.current
    const anchor = pages[index] as HTMLElement
    if (anchor) view.scrollTop = anchor.offsetTop - 8 + anchor.offsetHeight * fraction
    const measure = () => {
      if (!view.clientHeight || !pages.length) return
      const top = view.scrollTop + 8
      const first = pageAt(pages, top)
      const last = pageAt(pages, view.scrollTop + view.clientHeight)
      const start = pages[first] as HTMLElement
      position.current = { index: first, fraction: (top - start.offsetTop) / start.offsetHeight }
      const bottom = view.scrollTop > 0 && view.scrollTop + view.clientHeight >= view.scrollHeight - 1
      const current = bottom ? last : pageAt(pages, top + Math.min(view.clientHeight / 3, start.offsetHeight / 2))
      setPage(current + 1)
      setRange(old => old[0] === first - 1 && old[1] === last + 1 ? old : [first - 1, last + 1])
    }
    const observer = new ResizeObserver(measure)
    observer.observe(stack); observer.observe(view)
    view.addEventListener('scroll', measure, { passive: true })
    measure()
    return () => { observer.disconnect(); view.removeEventListener('scroll', measure) }
  }, [document, pageWidth])

  function goToPage(number: number) {
    const slot = paper.current?.children[number - 1] as HTMLElement | undefined
    if (!slot || !viewport.current) return
    viewport.current.scrollTop = slot.offsetTop - 8
    setPage(number)
  }

  const protectedPdf = passwordRequest?.source === source
  return <section className="supplier-pdf-preview" aria-label={label} aria-busy={!error && !protectedPdf && !rendered}>
    <div className="supplier-pdf-toolbar" role="group" aria-label="PDF-kontroller">
      <button type="button" className="gizmo-text-button" title="Föregående sida" aria-label="Föregående PDF-sida" disabled={!document || page <= 1} onClick={() => goToPage(page - 1)}><ChevronLeft size={17} /></button>
      <span className="supplier-pdf-counter" aria-live="polite">{document ? `${page} / ${document.numPages}` : '– / –'}</span>
      <button type="button" className="gizmo-text-button" title="Nästa sida" aria-label="Nästa PDF-sida" disabled={!document || page >= document.numPages} onClick={() => goToPage(page + 1)}><ChevronRight size={17} /></button>
      <span className="supplier-pdf-tools-gap" />
      <button type="button" className="gizmo-text-button" title="Zooma ut" aria-label="Zooma ut PDF" disabled={!document || zoom <= .5} onClick={() => setZoom(z => Math.max(.5, z - .25))}><Minus size={16} /></button>
      <span className="supplier-pdf-zoom">{Math.round(zoom * 100)} %</span>
      <button type="button" className="gizmo-text-button" title="Zooma in" aria-label="Zooma in PDF" disabled={!document || zoom >= 3} onClick={() => setZoom(z => Math.min(3, z + .25))}><Plus size={16} /></button>
      <button type="button" className="gizmo-text-button" title="Anpassa till bredden" aria-label="Anpassa PDF till bredden" disabled={!document} onClick={() => setZoom(1)}><MoveHorizontal size={17} /></button>
    </div>
    <div className="supplier-pdf-viewport" ref={viewport} tabIndex={0} role="region" aria-label="PDF-sidor">
      <div className="supplier-pdf-paper" ref={paper} hidden={!document || !!error || protectedPdf}>
        {document && pageWidth > 0 && Array.from({ length: document.numPages }, (_, index) =>
          <PdfPage key={index} pdf={document} number={index + 1} width={pageWidth} label={label}
            visible={index >= range[0] && index <= range[1]} onReady={setRendered} />)}
      </div>
      {!error && !protectedPdf && !document && <p className="supplier-pdf-message" role="status">Läser PDF…</p>}
      {error && <div className="supplier-pdf-message" role="alert"><p>{error}</p><button type="button" className="gizmo-text-button" onClick={() => setRetry(n => n + 1)}><RefreshCw size={16} />Försök igen</button></div>}
      {protectedPdf && <form className="supplier-pdf-message" onSubmit={e => { e.preventDefault(); providePassword.current?.(password); setPasswordRequest(null); setPassword('') }}><label htmlFor={passwordId}>{passwordRequest.incorrect ? 'Fel lösenord. Försök igen.' : 'PDF:en är lösenordsskyddad.'}</label><input id={passwordId} type="password" value={password} autoComplete="off" onChange={e => setPassword(e.target.value)} /><button type="submit" className="gizmo-button" disabled={!password}>Öppna PDF</button></form>}
    </div>
  </section>
}
