'use client'

import { useEffect, useState } from 'react'
import ActionCaseImageViewer from './ActionCaseImageViewer'
import GizmoPdfDialog from './GizmoPdfDialog'

export function draftAttachmentKind(file: File) {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return 'pdf'
  if (/^image\/(avif|gif|heic|heif|jpeg|png|webp)$/.test(file.type) || /\.(avif|gif|heic|heif|jpe?g|png|webp)$/i.test(file.name)) return 'image'
  return null
}

function DraftImagePreview({ file, onClose }: { file: File; onClose: () => void }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const source = URL.createObjectURL(file)
    setUrl(source)
    return () => URL.revokeObjectURL(source)
  }, [file])
  return url ? <ActionCaseImageViewer caseId="" images={[{ id: 'draft', fileName: file.name, title: null }]} openedId="draft" urlForFile={() => url} onOpen={() => {}} onClose={onClose} /> : null
}

export default function DraftAttachmentPreview({ file, onClose }: { file: File; onClose: () => void }) {
  const kind = draftAttachmentKind(file)
  return kind === 'pdf' ? <GizmoPdfDialog name={file.name} source={file} onClose={onClose} />
    : kind === 'image' ? <DraftImagePreview file={file} onClose={onClose} /> : null
}
