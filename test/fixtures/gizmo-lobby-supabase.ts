import { supabase as fixtureStorage } from '../helpers/project-supabase-stub'

const user = { id: 'preview-user', email: 'alex@example.invalid' }
const profile = { id: user.id, full_name: 'Alex Lind', org_name: null, logo_url: null, is_admin: false }

export const supabase = {
  ...fixtureStorage,
  auth: { getUser: async () => ({ data: { user } }), signOut: async () => ({ error: null }) },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: profile, error: null }) }) }) }),
}
