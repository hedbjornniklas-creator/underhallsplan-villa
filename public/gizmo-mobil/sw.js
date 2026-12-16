// Only handle failed navigations inside Gizmo Mobil. Never cache account data or responses.
self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.mode !== 'navigate' || request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || !['/gizmo-mobil/tid', '/gizmo-mobil/projekt', '/gizmo-mobil/logga-in'].includes(url.pathname)) return

  event.respondWith(
    fetch(request).catch(() => new Response(
      `<!doctype html>
      <html lang="sv">
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Gizmo Mobil</title>
        <style>
          body { max-width: 28rem; margin: 12vh auto; padding: 1.5rem; color: #252a2d; font: 1rem/1.5 system-ui, sans-serif }
          a { display: inline-block; padding: .8rem 1.5rem; border-radius: .6rem; color: white; background: #252a2d; text-decoration: none }
        </style>
        <strong>Gizmo Mobil</strong>
        <h1>Ingen anslutning</h1>
        <p>Kontrollera anslutningen och öppna Min dag igen. En redan startad klocka fortsätter gå tills du stoppar den.</p>
        <a href="">Försök igen</a>
      </html>`,
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
    )),
  )
})
