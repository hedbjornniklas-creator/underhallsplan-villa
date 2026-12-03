import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import TuHelp from '@/components/tu/TuHelp'
import { type TuHelpContext } from '@/lib/tu/help'

function Preview() {
  const [text, setText] = useState('Osparad rapporttext')
  const parent = useRef<HTMLDialogElement>(null)
  const context = (new URLSearchParams(location.search).get('context') || 'overview') as TuHelpContext
  return <main style={{ padding: 24, minHeight: 1500 }}>
    <h1>TU-hjälp, isolerad testvy</h1>
    <p>Enbart syntetiska uppgifter. Inga kundmejl eller databasanslutningar.</p>
    <TuHelp context={context} />
    <label style={{ display: 'block' }}>Rapporttext<textarea id="draft" value={text} onChange={event => setText(event.target.value)} style={{ display: 'block', width: '100%', maxWidth: 600, border: '1px solid #bbb' }} /></label>
    <button id="open-parent" type="button" onClick={() => parent.current?.showModal()}>Öppna testformulär</button>
    <dialog ref={parent} id="parent-form" style={{ padding: 24, margin: 'auto', border: '1px solid #bbb', maxWidth: '90%' }}>
      <h2>Pågående uppdrag</h2><TuHelp context="assignment" />
      <label>Kundnamn<input id="customer-name" defaultValue="Osparad kund" /></label>
      <button type="button" onClick={() => parent.current?.close()}>Stäng formuläret</button>
    </dialog>
  </main>
}
createRoot(document.getElementById('root')!).render(<Preview />)
