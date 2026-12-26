# Images in TU report text

## Behavior

`Infoga bild` in Granska utlatandet inserts images into a section or subsection.
The inspector selects existing investigation images or uploads through the existing
image-bank upload flow. Uploads and drag-and-drop support multiple files.
Captions autosave and participate in the editor's existing save flush before preview.
The surrounding report text is not rewritten.

Placement is before the text, after a numbered paragraph, or always at the end.
Blank lines separate paragraphs; a single newline remains inside a paragraph.
Paragraph positions are ordinal, not semantic anchors. After adding or deleting
paragraphs the inspector should review image placement. Positions beyond the new
paragraph count render at the end. Images at the same position can be reordered.

Inline placement does not select an image for the appendix or cover. Removing the
placement retains the image-bank original. Locked reports cannot be edited.
Images render without cropping in print/PDF and the digital report. Print images
and captions are kept together; image-only parts are supported.

## Data and delivery

Optional `inlineImages` arrays in section/subsection JSON contain placement `id`,
`imageId`, `caption` (maximum 1200 characters), and `afterParagraph` (zero before
text, positive paragraph ordinal, null end). No SQL migration is required.
Normalization strips supplied URLs. Draft writes validate image IDs against the
current organization's investigation images; print and delivery resolve URLs from
that scoped list. Missing source images stop rendering with an actionable message.

The frozen report snapshot contains resolved images, positions, and captions.
Deleting a source through the image API is rejected while referenced by the draft
or any saved report-link snapshot. This is an application-level check, not an atomic
database constraint against concurrent draft writes and image deletion.
Existing report JSON/snapshots without inline images retain their previous shape.

## Verification

- `node --experimental-strip-types --test test/tu-inline-images.test.ts test/tu-report-headings.test.ts`
- `node scripts/preview-tu-report-editor.mjs --inline-images --test`
- `node scripts/preview-tu-report-editor.mjs --test`

Browser fixtures are synthetic and mock image upload/storage. They exercise the
actual report editor, print renderer, and public report component without customer
data, production writes, credentials, or external network requests.
The companion user instructions are in `src/lib/tu/help.ts` (`inline-images`).
