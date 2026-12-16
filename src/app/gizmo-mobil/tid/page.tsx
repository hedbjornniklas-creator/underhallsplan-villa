import { redirect } from 'next/navigation'
import TimeApp from '@/components/gizmo-mobile/TimeApp'
import { demoProjects } from '@/lib/gizmo-mobile/time'

export const dynamic = 'force-dynamic'

export default function TimePage() {
  if (process.env.NODE_ENV !== 'development' || process.env.GIZMO_MOBILE_DEMO !== '1') {
    redirect('/gizmo-mobil/projekt')
  }
  return <TimeApp demo projects={demoProjects} initials="AL" company="Exempelbygg AB" scope="demo:exempelbygg:al" />
}
