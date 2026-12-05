import { createRoot } from 'react-dom/client'
import EbDashboardClient from '../../src/components/eb/EbDashboardClient'
import { ebOverviewDemo } from './eb-overview-data'

declare global {
  interface Window {
    __ebRefreshTest: {
      reads: number
      writes: number
      offset: number
      pending: Array<{ finish: (status: number) => void; aborted: boolean }>
      release: (status?: number) => void
    }
  }
}

const empty = new URLSearchParams(location.search).get('state') === 'empty'
const projects = empty ? [] : ebOverviewDemo()
const originalNow = Date.now
const state: Window['__ebRefreshTest'] = {
  reads: 0, writes: 0, offset: 0, pending: [],
  release(status = 200) {
    const request = state.pending.find(item => !item.aborted)
    if (!request) throw new Error('No pending synthetic refresh')
    state.pending.splice(state.pending.indexOf(request), 1)
    request.finish(status)
  },
}
window.__ebRefreshTest = state
Date.now = () => originalNow() + state.offset
window.fetch = async (input, init) => {
  const url = new URL(String(input), location.href)
  if ((init?.method ?? 'GET') !== 'GET') { state.writes++; throw new Error('Preview forbids mutation') }
  if (url.origin !== location.origin || url.pathname !== '/api/eb/projects') throw new Error('Preview forbids unrelated requests')
  state.reads++
  return new Promise((resolve, reject) => {
    const request = {
      aborted: false,
      finish(status: number) {
        resolve(Response.json(status === 200 ? { projects } : { error: `Syntetiskt hämtningsfel ${status}` }, { status }))
      },
    }
    init?.signal?.addEventListener('abort', () => {
      request.aborted = true
      reject(new DOMException('Aborted', 'AbortError'))
    }, { once: true })
    state.pending.push(request)
  })
}

createRoot(document.getElementById('root')!).render(<EbDashboardClient initialProjects={projects} initialError={null} />)
