# Gizmo SharePoint File Pilot

## Status and scope

The first delivery is an opt-in, internal, fictional pilot, not a production
migration or a completed OneDrive integration. All switches default to off.
Vercel production rejects the fictional pilot flag. The hosted project library
has separate opt-in settings, credentials and a distinct SharePoint site.
No database migration, new subscription, live-file move or contract update is
needed for the local preview. The Microsoft connection must be approved and
configured separately before an actual cloud test can run.

### Operator checkpoint: 2026-12-02

- Created the private `GizmoFilpilot` SharePoint site in STYR's existing
  `styrprojektstockholmab` tenant, with Swedish as the default language and
  Stockholm's time zone. No additional members were added.
- The site opened successfully and displayed `Private group`. No customer
  files were uploaded and no app registration, consent or credential exists
  for this pilot yet. Do not treat site creation as a verified connection.
- The production build, TypeScript checks, targeted lint and 61 focused
  regression tests passed. This is not a full-repository regression run.
- Click-tested folder creation, rename, move, reload, failed-save retry,
  cancelled deletion, a stale eTag conflict after a simulated Explorer edit,
  the existing image viewer/download, and multi-file selection in the
  fictional preview. The mobile view had no horizontal
  overflow at 390 px. Upload metadata is simulated; actual cloud bytes,
  OneDrive synchronization and provider CORS remain unverified.
- The preview is loopback-only at `http://127.0.0.1:55019/`. It is not deployed.
  Existing projects and business data were not changed.
- Action-time approval for a dedicated single-tenant app with `Sites.Selected`
  and a write grant to this private site only is pending. Stop before creating
  an authentication credential; that requires a separate secure setup step.

Existing Supabase project files, diary photos, question attachments, supplier
invoices, calculations and frozen contracts remain on their existing paths.
The pilot does not add its editable files to attachment pickers or public
portals. This deliberately prevents editable working files from silently
replacing already-shared evidence. It does not expose a sharing operation.
It has a separate `Projektfiler (pilot)` tab with `?view=filePilot`; the
ordinary `Bilder och filer` tab is not replaced, even on the test project.
The project page only enables the pilot deep link for a bound administrator.

### Operator checkpoint: 2026-12-03

- The site-only read/write pilot and a fictional two-way test were approved.
  After explicit approval of Microsoft's platform policies, the single-tenant
  `Gizmo filpilot` app was registered in Entra. The default delegated `User.Read`
  entry was removed. The only configured and consented API role is Microsoft
  Graph `Sites.Selected` (Application).
- After explicit approval, used the signed-in STYR administrator's delegated
  Graph Explorer grant to assign the `write` role to the app on the private
  `GizmoFilpilot` site only. The site permissions list was empty before the POST;
  Microsoft returned `201 Created` with the exact app ID and `write` role.
- Revoked the new individual Graph Explorer consent through My Apps immediately
  after assignment. Entra showed no individual consent and only the four
  unchanged administrator-consented login scopes; `Sites.FullControl.All` was
  absent. Closed the Graph Explorer tab. No organization-wide access was added.
- Uploaded only `project-file-library-note.txt` to the pilot library via the
  SharePoint UI and observed the upload confirmation. Started Sync from that
  library only. OneDrive web was signed in, but a STYR desktop account and local
  pilot mount were still not visible. The test file did not reach Explorer in
  this checkpoint, so neither direction of sync has been verified.
- The separate pilot tab, scoped deep link and unchanged regular file tab were
  click-tested locally. Release `f504e419` later shipped the disabled pilot;
  Vercel production cannot activate it.
- After subsequent approval, a seven-day certificate was created in Windows
  CurrentUser Personal, with a non-exportable private key. Entra shows the
  matching public certificate for the pilot app, expiring 2026-12-10. No app
  secret, private key export, new file grant or wider Microsoft access.
- The local Gizmo component, real Graph provider and scoped pilot app completed
  a live round trip. `Gizmo-SharePoint-filprov-20261203.txt` appeared in the
  SharePoint UI and downloaded from the local Gizmo file endpoint with HTTP
  200 and a matching SHA-256 for all 129 bytes. It was the only file created
  in this round trip. Existing files were not moved or modified.
- The transaction verified one small file, not large files or all browser
  combinations. OneDrive Explorer access remains unverified pending the STYR
  Windows desktop sign-in. No production configuration or database changed.

## Entry points

- `ProjectFileLibrary.tsx`: compact folder table, breadcrumbs, current-folder
  search, multi-file upload, rename, move, delete confirmation, download and
  the existing `ActionCaseImageViewer`.
- `/api/action-cases/[caseId]/file-library`: existing Gizmo authentication and
  organization/module context, same-origin writes, bounded request bodies.
- `projectFileLibraryServer.ts`: explicit user allowlist, active administrator
  membership, exact project binding and fictional project title. Only reads
  `org_members` and `action_cases`; never writes business tables.
- `sharePointFiles.ts`: server-only Graph transport. Stable item IDs, ancestry
  checks, optimistic eTags, bounded pagination, no overwrite-on-name-conflict,
  short-lived upload sessions and bounded streamed downloads.

Only the project named `TEST - Gizmo projektfiler` can display the pilot. Only
the selected SharePoint site at `/sites/GizmoFilpilot` is accepted. These are
intentional first-stage constraints, not final production naming rules.

## Microsoft setup gate

Before granting access, obtain action-time approval for the specific app,
tenant, site and permissions. Do not consent `Files.ReadWrite.All` or
`Sites.ReadWrite.All` as a workaround for a failed test.

1. Use STYR's `styrprojektstockholmab` organization, not the similarly named
   `StyrProjekt` tenant or the personal Microsoft account.
2. Create a private `GizmoFilpilot` site with only the intended test members.
   No customer material, real invoices or signed documents belong there.
3. Register a dedicated single-tenant app. Use `Sites.Selected` and an explicit
   write grant on this site only. Verify each required Graph operation under
   the selected permission; scope must not be widened automatically.
   A separate authorized administrator tool performs the site grant. Microsoft's
   Graph grant endpoint requires `Sites.FullControl.All` for the grant caller,
   not for the pilot app. Do not consent a new broad grant tool without a
   separate decision; prefer an existing approved administrative mechanism.
4. Configure server-only authentication. Credentials must not enter chat,
   browser code, source control or logs. For this bounded pilot the provider
   accepts a separately stored, short-lived client secret. Creation/storage
   needs its own security approval and recovery procedure; certificate or
   workload federation is the preferred next authentication step.
5. Bind the real test organization/project/user IDs and the verified tenant,
   app, site, drive and root-folder IDs. No name-based identity matching.
6. Confirm the test user's license and enable OneDrive Files On-Demand for
   only the test location. Do not synchronize the private/personal archive.

No Microsoft app, permission, credential or site is created by the code.

## Server configuration

These are private server environment variables, never `NEXT_PUBLIC_*`:

- `GIZMO_SHAREPOINT_PILOT_ENABLED=true`
- `GIZMO_SHAREPOINT_PILOT_BINDING`: JSON containing `orgId`, `caseId`,
  `userIds` (one to five explicitly permitted administrators), `tenantId`,
  `clientId`, `siteHost`, `siteId`, `driveId`, `rootId`.
- `GIZMO_SHAREPOINT_CLIENT_SECRET`: separately managed test credential.

Changing configuration requires restarting the relevant test server. No real
configuration values or credentials are provided in this document. Disabling
the pilot prevents new pilot requests without changing stored originals.

### Hosted project library checklist

- Use a private, dedicated SharePoint site at `/sites/GizmoProjektfiler` with a
  dedicated document library or an empty verified root folder. Use a separate
  Microsoft app with `Sites.Selected` and a grant only to this site, not to the
  tenant or the fictional pilot. Do not copy test credentials to production.
- Set `GIZMO_SHAREPOINT_PROJECTS_BINDING` (same identifiers as above except
  `caseId`, exactly one authorized administrator in `userIds`) and the private
  `GIZMO_SHAREPOINT_PROJECTS_CLIENT_SECRET`. Set the separate rollout switch
  `GIZMO_SHAREPOINT_PROJECTS_ENABLED=true` only after verifying the binding.
- Each existing project in the configured organization gets the tab. Create
  its empty folder explicitly from Gizmo. Folder names are anchored to the
  project UUID; do not rename, move or reuse those root folders in SharePoint.
  Existing Gizmo files remain in **Bilder och filer**. Closed projects are
  read-only, and hosted deletion is disabled in both the API and the UI.
- Before switching on, verify hosted access and file isolation with two test
  projects and confirm that an unlisted account cannot read or write. Revoke
  the switch or the scoped Microsoft grant to stop new access if needed.

## Local verification

`node scripts/preview-project-file-library.mjs` starts the actual component
with fictional, loopback-only transport. Its header explicitly states that
there is no Microsoft connection. Folder state is kept in this preview's
local browser storage; fixture uploads are simulated, not evidence that bytes
reached Microsoft. Test controls simulate a failed save and an Explorer change.

`node scripts/preview-project-file-library.mjs --live-pilot` enables the
Windows-only, loopback-only certificate test. Supply the verified Entra tenant,
application, Graph site ID and public certificate thumbprint via
`GIZMO_LIVE_TENANT`, `GIZMO_LIVE_APP`, `GIZMO_LIVE_SITE` and `GIZMO_LIVE_CERT`.
The preview calls the real provider with an in-memory token supplied by
`windows-sharepoint-pilot-token.ps1`. It does not use Supabase, expose keys, or
allow general project writes: upload is restricted to the test name and size,
and only the test file can be listed or downloaded. It can run independently of
OneDrive; Windows sync would be a separate client for this same library.

Run the domain/provider/HTTP/access tests:

```powershell
node --experimental-strip-types --test test/action-cases-file-library.test.mjs
npx tsc --noEmit --incremental false
```

The provider tests substitute only the HTTP transport and exercise real
permission-boundary, eTag, redirect, upload and mutation code. Existing question
and sharing tests must continue to pass with the pilot disabled.

## Required live acceptance tests

- Upload from Gizmo, verify the actual bytes/hash in SharePoint and Explorer.
- Create/edit from Explorer, refresh Gizmo and compare names/bytes/IDs.
- Upload more than one file, including an 11 MB PDF and an interrupted upload.
  Check commit/conflict behaviour, expired sessions, CORS and retries.
- Rename/move inside the root without changing IDs; move outside and verify
  direct IDs no longer work through Gizmo.
- Reject another org/project/user/drive, a removed member and revoked app grant.
- Reject stale eTags and same-name collisions without overwriting originals.
- Verify PDF/image preview, actual downloaded bytes and cancelled deletion.
- Test deletion and restoration through SharePoint's recovery flow.
- Verify no messages, grants or writes to business data occurred.

### Isolated Windows pilot results (2026-12-04)

- The real Gizmo file view uploaded a synthetic PDF (11,750,033 bytes; four
  fragments) and JPEG together to `GizmoFilpilot`. Both returned through the
  Gizmo endpoint with the same SHA-256 as their originals.
- The image loaded as a thumbnail and opened in Gizmo's image viewer. The
  PDF now opens in a Gizmo dialog using the existing self-hosted PDF renderer;
  both pages of the 11.2 MiB fixture rendered from SharePoint in Chrome. Page
  navigation, zoom, Escape and controls at 390 px were verified. Download is
  still a separate action. The supplier invoice preview retains its 4 MiB cap.
- Uploading the same PDF again returned Graph `409 nameAlreadyExists`, showed
  an error in Gizmo, and left both original files intact.
- Explorer, interrupted uploads and recovery were not exercised in this test.

To repeat with the local Windows certificate preview, generate the two exact
synthetic fixtures in a dedicated directory using
`node scripts/gizmo-sharepoint-acceptance-fixtures.mjs <directory>`. Set
`GIZMO_LIVE_ACCEPTANCE_DIR` to that directory along with the local pilot
configuration, then start `node scripts/preview-project-file-library.mjs --live-pilot`.
Only the two fixtures are exposed by the loopback preview in this mode.

The Windows certificate is local-only. These checks do not verify the hosted
configuration. Before allowing deletion of live work files, test recovery.

## Intentionally not in this stage

No delta worker, push notifications, cross-project move, recursive folder
deletion, shared-link creation, old-file migration, cloud backup policy or
automatic attachment snapshotting is activated. Refresh currently lists
SharePoint directly; it does not promise immediate sync or full-tree search.
Graph throttling surfaces a retryable error instead of silently retrying an
ambiguous write. The next stage needs a durable mutation/audit model and
version-pinned attachment snapshots before editable files can be shared.

Production rollout also needs a verified backup/restore procedure, provider-
level access matching Gizmo permissions, licensing for internal users, data
location review, path/filename limits, malware handling and monitored quotas.
Downloaded/offline copies cannot be recalled by merely revoking online access.

## References

- https://learn.microsoft.com/en-us/graph/permissions-selected-overview
- https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession
- https://learn.microsoft.com/en-us/graph/api/driveitem-update
- https://learn.microsoft.com/en-us/graph/api/driveitem-get-content
- https://support.microsoft.com/en-us/onedrive/sync/sharepoint-training/sync-sharepoint-files-and-folders
