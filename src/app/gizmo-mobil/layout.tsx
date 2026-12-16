import type { Metadata, Viewport } from 'next'
import Install from '@/components/gizmo-mobile/Install'

export const metadata: Metadata = {
  title: { absolute: 'Gizmo Mobil' },
  description: 'Rapportera och granska arbetstid per projekt i Gizmo.',
  applicationName: 'Gizmo Mobil',
  manifest: '/gizmo-mobil/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'Gizmo Mobil' },
  icons: {
    icon: '/gizmo-mobil/icon-192.png',
    shortcut: '/gizmo-mobil/icon-192.png',
    apple: '/gizmo-mobil/apple-touch-icon.png',
  },
  robots: { index: false, follow: false },
  openGraph: null,
  twitter: null,
}
export const viewport: Viewport = { themeColor: '#ffffff', viewportFit: 'cover' }

export default function GizmoMobileLayout({ children }: { children: React.ReactNode }) {
  return <><Install />{children}</>
}
