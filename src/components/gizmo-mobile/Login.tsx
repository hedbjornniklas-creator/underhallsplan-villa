'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import type { AuthChangeEvent, Session } from '@supabase/supabase-js'
import PasswordAuthPanel from '@/components/auth/PasswordAuthPanel'
import { supabase } from '@/lib/supabaseClient'
import './mobile.css'
import './login.css'

const projectPage = '/gizmo-mobil/projekt'
const resetPage = '/auth/reset-password'

export default function Login({ resetSuccess }: { resetSuccess: boolean }) {
  const router = useRouter()
  const redirectTo = typeof window === 'undefined' ? undefined : window.location.origin + resetPage

  useEffect(() => {
    const { search, hash } = window.location
    const query = new URLSearchParams(search)
    const fragment = new URLSearchParams(hash.slice(1))
    if (query.get('type') === 'recovery' || fragment.get('type') === 'recovery' ||
        query.has('code') || fragment.has('access_token')) {
      router.replace(resetPage + search + hash)
      return
    }

    // Never use a caller-supplied return URL. The project page checks access again.
    let active = true
    function finish(path: string) {
      if (!active) return
      active = false
      router.replace(path)
    }
    const { data } = supabase.auth.onAuthStateChange((event: AuthChangeEvent, session: Session | null) => {
      if (event === 'PASSWORD_RECOVERY') finish(resetPage)
      else if (event === 'SIGNED_IN' && session) finish(projectPage)
    })
    async function resume() {
      const { data, error } = await supabase.auth.getUser()
      if (!error && data.user) finish(projectPage)
    }
    // A stale local session must not cause a redirect loop with the server guard.
    void resume().catch(() => { /* Keep password sign-in available. */ })
    return () => {
      active = false
      data.subscription.unsubscribe()
    }
  }, [router])

  return (
    <main className="gm gm-login">
      <header><strong>Gizmo Mobil</strong></header>
      <h1>Logga in</h1>
      <p className="gm-login-intro">Använd ditt befintliga HusHub-konto för att rapportera tid.</p>
      {resetSuccess && <p role="status">Lösenordet är uppdaterat. Logga in med ditt nya lösenord.</p>}
      <PasswordAuthPanel accent="emerald" redirectTo={redirectTo} />
    </main>
  )
}
