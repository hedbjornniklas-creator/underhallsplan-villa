import { createRoot } from 'react-dom/client'
import TimeApp from '@/components/gizmo-mobile/TimeApp'

const root = document.getElementById('root')!
const { projects, scope } = JSON.parse(root.dataset.fixture!)
createRoot(root).render(<TimeApp projects={projects} scope={scope} demo={false} company="Exempelbygg AB" initials="AL" />)
