# TU help

## Agreed behavior

- Help is available on the TU overview, assignment confirmation, creation form and investigation editor.
- Desktop uses a right-side modal panel; mobile uses the full viewport.
- Help never opens automatically, adds a workflow step, navigates the page or changes report/customer data.
- Closing it restores focus to its trigger. A parent creation dialog and unsaved form values must remain intact.
- Search and categories share one catalog. Suggested questions depend on the current page or workflow step.
- AI and preparation are optional; help must not imply that actual approval or required report fields can be bypassed.

## Content ownership

`src/lib/tu/help.ts` is the single source for questions, steps, search terms, related links and contextual recommendations. `TuHelp.tsx` only renders this catalog. There is no separate AI-generated answer service or customer-data lookup.

When changing a TU control or workflow, update affected articles in the same change. Use the actual labels, concise numbered instructions and distinguish draft, finalized and published versions. Verify behavior in code before changing help. Avoid legal guarantees, automatic measurement thresholds and promises about mail delivery.

Source map for review:

| Area | Main implementation |
| --- | --- |
| Customer, object, VAT | `TuDashboardClient`, `TuCustomerFields`, `TuPriceFields`, `lib/tu/customer` |
| Assignment number/date | `lib/tu/server`, `TuInvestigationEditorClient` |
| Confirmation editing/status/early start | `TuAssignmentEditor`, `TuAssignmentScheduleEditor`, `TuAssignmentActions`, `TuAssignmentStartDialog`, `lib/tu/assignmentProgress` |
| Field notes, evidence, measurements | `TuFieldLogWorkspace`, `TuEvidenceWorkspace` |
| Manual report, optional AI, headings/save | `TuInvestigationEditorClient`, `lib/tu/workflow`, `DebouncedTextarea` |
| Cover, appendix, branding | `TuInvestigationEditorClient`, TU print view, organization profile |
| Finalizing, links, revisions, resending | `TuPrintActions`, TU delivery API/server |

## Verification

No SQL migration or new dependencies are required.

- `node --experimental-strip-types --test test/tu-help.test.ts`
- `node scripts/preview-tu-help.mjs --test`
- For an interactive local preview: `node scripts/preview-tu-help.mjs --port <free-port>`.

The preview uses synthetic fixtures for the real dashboard, assignment page and report editor. CSP blocks outbound requests, and browser tests reject external requests. It tests search, categories, related article navigation, responsive sizing, focus, Escape, backdrop, nested dialogs and preservation of unsaved text. It never sends customer mail or writes production data.
