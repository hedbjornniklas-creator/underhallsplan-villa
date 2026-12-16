import Login from '@/components/gizmo-mobile/Login'

export default async function MobileLoginPage({ searchParams }: {
  searchParams: Promise<{ reset?: string | string[] }>
}) {
  const { reset } = await searchParams
  return <Login resetSuccess={reset === 'success'} />
}
