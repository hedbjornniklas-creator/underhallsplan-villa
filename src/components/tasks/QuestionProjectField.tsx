'use client'

import { useEffect, useState } from 'react'
import { Link2 } from 'lucide-react'
import type { ProjectSwitchOption } from '@/lib/action-cases/projectSwitcher'
import type { QuestionProjectLink } from '@/lib/action-cases/questionActivity'

export default function QuestionProjectField({ endpoint, link, canLink, busy, onLink }: {
  endpoint: string; link?: QuestionProjectLink; canLink: boolean; busy: boolean
  onLink: (project: ProjectSwitchOption) => Promise<void>
}) {
  const [open, setOpen] = useState(false), [attempt, setAttempt] = useState(0)
  const [projects, setProjects] = useState<ProjectSwitchOption[] | null>(null)
  const [projectId, setProjectId] = useState(''), [loadError, setLoadError] = useState(''), [saveError, setSaveError] = useState('')
  useEffect(() => {
    if (!open || !canLink || link || projects) return
    const request = new AbortController()
    void fetch(endpoint, { signal: request.signal, cache: 'no-store' }).then(async response => {
      const data = await response.json()
      if (!response.ok || !Array.isArray(data.projects)) throw new Error(data.error || 'Projekten kunde inte hämtas.')
      if (!request.signal.aborted) setProjects(data.projects)
    }).catch(error => {
      if (!request.signal.aborted) setLoadError(error instanceof Error ? error.message : 'Projekten kunde inte hämtas.')
    })
    return () => request.abort()
  }, [open, canLink, link, projects, endpoint, attempt])
  if (link) return <p className="gizmo-secondary break-words"><strong>Projekt:</strong> {link.projectTitle}</p>
  if (!canLink) return null
  const selectedProject = projects?.find(project => project.id === projectId)
  return <section className="min-w-0" aria-label="Projektkoppling">
    {!open ? <button type="button" className="gizmo-button" disabled={busy} onClick={() => setOpen(true)}><Link2 size={17} />Koppla till projekt</button> : <>
      {projects?.length ? <label>Projekt<select className="gizmo-question-field" value={projectId} disabled={busy} onChange={event => { setProjectId(event.target.value); setSaveError('') }}>
        <option value="">Välj projekt</option>
        {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
      </select></label> : loadError ? <p role="alert" className="gizmo-question-error">{loadError}</p> : <p role="status" className="gizmo-secondary">{projects ? 'Det finns inga öppna projekt att välja.' : 'Hämtar projekt…'}</p>}
      {saveError && <p role="alert" className="gizmo-question-error">{saveError}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {loadError ? <button type="button" className="gizmo-button" onClick={() => { setLoadError(''); setAttempt(n => n + 1) }}>Hämta projekt igen</button>
          : <button type="button" className="gizmo-button" disabled={busy || !selectedProject} onClick={async () => {
            if (!selectedProject) return
            setSaveError('')
            try { await onLink(selectedProject) }
            catch (error) { setSaveError(error instanceof Error ? error.message : 'Projektkopplingen kunde inte sparas.') }
          }}>Spara projektkoppling</button>}
        <button type="button" className="gizmo-button" disabled={busy} onClick={() => { setOpen(false); setProjectId(''); setLoadError(''); setSaveError('') }}>Avbryt</button>
      </div>
    </>}
  </section>
}
