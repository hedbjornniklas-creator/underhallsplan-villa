'use client'

import { useEffect } from 'react'

export default function Install() {
  useEffect(() => {
    if (!window.isSecureContext || !('serviceWorker' in navigator)) return

    navigator.serviceWorker
      .register('/gizmo-mobil/sw.js', { scope: '/gizmo-mobil/' })
      .catch(() => console.warn('Gizmo Mobil kunde inte aktivera sidan för avbruten anslutning.'))
  }, [])

  return null
}
