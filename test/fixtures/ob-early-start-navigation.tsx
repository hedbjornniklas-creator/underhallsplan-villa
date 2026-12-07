import type { ReactNode } from 'react'

export const useParams = () => ({ id: 'test-assignment' })
export const usePathname = () => window.location.pathname
export const useOrganizationContext = () => ({
  organization: { id: 'test-org', name: 'Testorganisation', isDefault: true }, error: null,
})
const router = { push: (url: string) => { document.body.dataset.navigation = url } }
export const useRouter = () => router
export default function PreviewProtected({ children }: { children: ReactNode }) { return <>{children}</> }
