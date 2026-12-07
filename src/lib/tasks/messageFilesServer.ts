import 'server-only'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { taskMessageFileIds } from './messageFiles'

export async function insertRecipientFileComment(input: {
  orgId: string; taskId: string; contactId: string; accessLinkId: string; actorName: string;
  message: string; fileIds: unknown; requestId: unknown; metadata?: Record<string, unknown>
}) {
  const fileIds = taskMessageFileIds(input.fileIds), eventId = taskMessageFileIds([input.requestId])?.[0]
  if (!eventId || !fileIds?.length) throw new Error('TASK_MESSAGE_FILES_INVALID')
  const admin = createSupabaseAdminClient()
  const files = await admin.from('task_attachments').select('id,file_path').eq('org_id', input.orgId).eq('task_id', input.taskId)
    .eq('uploaded_by_contact_id', input.contactId).in('id', fileIds)
  if (files.error || files.data?.length !== fileIds.length || files.data.some(file => !file.file_path))
    throw new Error('TASK_MESSAGE_FILES_INVALID')
  const metadata = { ...input.metadata, taskMessageAttachmentIds: fileIds }
  const { error } = await admin.from('task_events').insert({
    id: eventId, org_id: input.orgId, task_id: input.taskId, event_type: 'comment', actor_type: 'contact',
    actor_contact_id: input.contactId, actor_access_link_id: input.accessLinkId, actor_name: input.actorName, message: input.message, metadata,
  })
  if (!error) return eventId
  if (error.code !== '23505') throw new Error('TASK_EVENT_CREATE_FAILED')
  const prior = await admin.from('task_events').select('id,message,metadata').eq('org_id', input.orgId).eq('task_id', input.taskId)
    .eq('actor_contact_id', input.contactId).eq('event_type', 'comment').eq('id', eventId).maybeSingle()
  if (prior.error || prior.data?.message !== input.message ||
      JSON.stringify(taskMessageFileIds(prior.data?.metadata?.taskMessageAttachmentIds)) !== JSON.stringify(fileIds))
    throw new Error('TASK_MESSAGE_FILES_INVALID')
  return eventId
}
