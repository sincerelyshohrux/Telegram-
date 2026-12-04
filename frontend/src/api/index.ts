import type { GcState } from '../store/groupCall'
import type { AxiosProgressEvent } from 'axios'
import { api } from './client'
import { decryptAll, decryptChats, deviceKeyId, encryptFile, encryptPayload, type SecretPayload } from '../utils/secret'
import type {
  GifItem,
  AdminRight,
  BotCommand,
  BotInfo,
  CallHistoryItem,
  Topic,
  Poll,
  InviteLink,
  InvitePreview,
  ScheduledMessage,
  MediaItem,
  Contact,
  PublicChat,
  Story,
  StoryGroup,
  StoryViewer,
  Chat,
  Message,
  MessagePage,
  ReadReceipt,
  Role,
  SendCodeResponse,
  SignInResponse,
  TokenResponse,
  User,
  UsernameCheck,
  ChatFolder,
  FolderInput,
  PrivacySettings,
  Session,
  StickerSet,
  Reaction,
} from '../types'

export const authApi = {
  sendCode: (phone: string) => api.post<SendCodeResponse>('/api/auth/send-code', { phone }).then((r) => r.data),
  signIn: (phone: string, code: string) =>
    api.post<SignInResponse>('/api/auth/sign-in', { phone, code }).then((r) => r.data),
  signUp: (signup_token: string, first_name: string, last_name: string) =>
    api.post<TokenResponse>('/api/auth/sign-up', { signup_token, first_name, last_name }).then((r) => r.data),
  logout: (refresh_token: string | null) => api.post('/api/auth/logout', { refresh_token }),
  me: () => api.get<User>('/api/auth/me').then((r) => r.data),
  qrCreate: () => api.post<{ token: string; expires_at: string }>('/api/auth/qr').then((r) => r.data),
  checkPassword: (password_token: string, password: string) =>
    api.post<TokenResponse>('/api/auth/check-password', { password_token, password }).then((r) => r.data),
  passwordStatus: () => api.get<{ enabled: boolean; hint: string }>('/api/auth/password').then((r) => r.data),
  setPassword: (data: { current_password?: string | null; new_password: string | null; hint?: string }) =>
    api.put('/api/auth/password', data),
  qrPoll: (token: string) =>
    api
      .post<{
        status: 'pending' | 'approved' | 'expired' | 'password_required'
        auth: TokenResponse | null
        password_token?: string | null
        password_hint?: string | null
      }>(`/api/auth/qr/${token}/poll`)
      .then((r) => r.data),
  qrInfo: (token: string) =>
    api.get<{ device: string; ip: string; created_at: string }>(`/api/auth/qr/${token}/info`).then((r) => r.data),
  qrApprove: (token: string) => api.post(`/api/auth/qr/${token}/approve`),
}

export const usersApi = {
  search: (q: string) => api.get<User[]>('/api/users/search', { params: { q } }).then((r) => r.data),
  get: (id: number) => api.get<User>(`/api/users/${id}`).then((r) => r.data),
  updateMe: (data: { first_name?: string; last_name?: string; bio?: string; username?: string; birthday?: string | null; name_color?: number | null }) =>
    api.patch<User>('/api/users/me', data).then((r) => r.data),
  checkUsername: (username: string) =>
    api.get<UsernameCheck>('/api/users/check-username', { params: { username } }).then((r) => r.data),
  uploadAvatar: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return api.post<User>('/api/users/me/avatar', form).then((r) => r.data)
  },
  deleteAvatar: () => api.delete<User>('/api/users/me/avatar').then((r) => r.data),
  updatePrivacy: (data: Partial<PrivacySettings>) => api.put<User>('/api/users/me/privacy', data).then((r) => r.data),
}

export const foldersApi = {
  list: () => api.get<ChatFolder[]>('/api/folders').then((r) => r.data),
  create: (data: FolderInput) => api.post<ChatFolder>('/api/folders', data).then((r) => r.data),
  update: (id: number, data: FolderInput) => api.put<ChatFolder>(`/api/folders/${id}`, data).then((r) => r.data),
  remove: (id: number) => api.delete(`/api/folders/${id}`),
  reorder: (folder_ids: number[]) => api.put<ChatFolder[]>('/api/folders/order', { folder_ids }).then((r) => r.data),
}

export const stickersApi = {
  mySets: () => api.get<StickerSet[]>('/api/stickers/sets').then((r) => r.data),
  getSet: (id: number) => api.get<StickerSet>(`/api/stickers/sets/${id}`).then((r) => r.data),
  setOfSticker: (stickerId: number) => api.get<StickerSet>(`/api/stickers/by-sticker/${stickerId}`).then((r) => r.data),
  createSet: (title: string) => api.post<StickerSet>('/api/stickers/sets', { title }).then((r) => r.data),
  addSticker: (setId: number, file: File, emoji: string) => {
    const form = new FormData()
    form.append('file', file)
    form.append('emoji', emoji)
    return api.post<StickerSet>(`/api/stickers/sets/${setId}/stickers`, form).then((r) => r.data)
  },
  deleteSticker: (stickerId: number) => api.delete<StickerSet>(`/api/stickers/stickers/${stickerId}`).then((r) => r.data),
  install: (setId: number) => api.post<StickerSet>(`/api/stickers/sets/${setId}/install`).then((r) => r.data),
  remove: (setId: number) => api.delete(`/api/stickers/sets/${setId}`),
}

export const callsApi = {
  config: () => api.get<{ ice_servers: RTCIceServer[] }>('/api/calls/config').then((r) => r.data),
  history: () => api.get<CallHistoryItem[]>('/api/calls').then((r) => r.data),
  groupState: (chatId: number) => api.get<GcState>(`/api/chats/${chatId}/group-call`).then((r) => r.data),
}

export const storiesApi = {
  feed: () => api.get<StoryGroup[]>('/api/stories').then((r) => r.data),
  create: (file: Blob, name: string, caption: string, duration: number | null, onProgress?: (p: number) => void) => {
    const form = new FormData()
    form.append('file', file, name)
    form.append('caption', caption)
    if (duration != null) form.append('duration', String(Math.round(duration)))
    return api
      .post<Story>('/api/stories', form, {
        onUploadProgress: (e: AxiosProgressEvent) => e.total && onProgress?.(e.loaded / e.total),
      })
      .then((r) => r.data)
  },
  view: (id: number) => api.post(`/api/stories/${id}/view`),
  react: (id: number, emoji: string | null) => api.put(`/api/stories/${id}/reaction`, { emoji }),
  viewers: (id: number) => api.get<StoryViewer[]>(`/api/stories/${id}/views`).then((r) => r.data),
  remove: (id: number) => api.delete(`/api/stories/${id}`),
}

export interface ContactInput {
  first_name: string
  last_name: string
  note: string
}

export const contactsApi = {
  list: () => api.get<Contact[]>('/api/contacts').then((r) => r.data),
  add: (data: ContactInput & { phone?: string; user_id?: number }) => api.post<Contact>('/api/contacts', data).then((r) => r.data),
  update: (userId: number, data: ContactInput) => api.put<Contact>(`/api/contacts/${userId}`, data).then((r) => r.data),
  remove: (userId: number) => api.delete(`/api/contacts/${userId}`),
}

export const storageApi = {
  media: () => api.get<MediaItem[]>('/api/storage/media').then((r) => r.data),
}

export const blocksApi = {
  list: () => api.get<User[]>('/api/blocked').then((r) => r.data),
  block: (userId: number) => api.post(`/api/users/${userId}/block`),
  unblock: (userId: number) => api.delete(`/api/users/${userId}/block`),
}

export const invitesApi = {
  list: (chatId: number) => api.get<InviteLink[]>(`/api/chats/${chatId}/invites`).then((r) => r.data),
  create: (chatId: number) => api.post<InviteLink>(`/api/chats/${chatId}/invites`).then((r) => r.data),
  revoke: (chatId: number, token: string) => api.delete(`/api/chats/${chatId}/invites/${token}`),
  preview: (token: string) => api.get<InvitePreview>(`/api/invites/${encodeURIComponent(token)}`).then((r) => r.data),
  join: (token: string) => api.post<Chat>(`/api/invites/${encodeURIComponent(token)}/join`).then((r) => r.data),
}

export const scheduledApi = {
  list: (chatId: number) => api.get<ScheduledMessage[]>(`/api/chats/${chatId}/scheduled`).then((r) => r.data),
  create: (chatId: number, data: { text: string; send_at: string; reply_to_id?: number | null; silent?: boolean }) =>
    api.post<ScheduledMessage>(`/api/chats/${chatId}/scheduled`, data).then((r) => r.data),
  remove: (id: number) => api.delete(`/api/scheduled/${id}`),
  sendNow: (id: number) => api.post(`/api/scheduled/${id}/send`),
}

export interface PollInput {
  question: string
  options: string[]
  anonymous: boolean
  multiple: boolean
  quiz: boolean
  correct_option: number | null
  explanation: string
  reply_to_id?: number | null
}

export const botsApi = {
  botFather: () => api.get<User>('/api/bots/botfather').then((r) => r.data),
  info: (userId: number) => api.get<BotInfo>(`/api/bots/${userId}`).then((r) => r.data),
  chatCommands: (chatId: number) => api.get<BotCommand[]>(`/api/chats/${chatId}/bot-commands`).then((r) => r.data),
  press: (messageId: number, data: string) =>
    api.post<{ query_id: string }>(`/api/messages/${messageId}/callback`, { data }).then((r) => r.data),
}

export const accountApi = {
  sendPhoneCode: (phone: string) => api.post<SendCodeResponse>('/api/account/phone/send-code', { phone }).then((r) => r.data),
  changePhone: (phone: string, code: string) => api.post<User>('/api/account/phone', { phone, code }).then((r) => r.data),
  deleteAccount: (password: string | null) => api.post('/api/account/delete', { confirm: 'DELETE', password }),
  exportData: async (media: boolean) => {
    const r = await api.get<Blob>('/api/account/export', { params: { media }, responseType: 'blob', timeout: 0 })
    const url = URL.createObjectURL(r.data)
    const a = document.createElement('a')
    a.href = url
    a.download = `chatgram-export-${new Date().toISOString().slice(0, 10)}.zip`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  },
}

export const gifsApi = {
  saved: () => api.get<GifItem[]>('/api/gifs/saved').then((r) => r.data),
  save: (messageId: number) => api.post<GifItem>('/api/gifs/saved', { message_id: messageId }).then((r) => r.data),
  unsave: (id: number) => api.delete(`/api/gifs/saved/${id}`),
  search: (q: string) => api.get<GifItem[]>('/api/gifs/search', { params: { q } }).then((r) => r.data),
  send: (chatId: number, gif: { saved_gif_id?: number; tenor_url?: string }, reply_to_id: number | null) =>
    api.post<Message>(`/api/chats/${chatId}/gif`, { ...gif, reply_to_id }).then((r) => r.data),
}

export const pollsApi = {
  create: (chatId: number, data: PollInput) =>
    api.post<Message>(`/api/chats/${chatId}/polls`, { ...data, ...topicOf(chatId) }).then((r) => r.data),
  vote: (pollId: number, option_ids: number[]) => api.post<Poll>(`/api/polls/${pollId}/vote`, { option_ids }).then((r) => r.data),
  close: (pollId: number) => api.post<Poll>(`/api/polls/${pollId}/close`).then((r) => r.data),
  voters: (pollId: number) =>
    api.get<{ option: number; users: User[] }[]>(`/api/polls/${pollId}/voters`).then((r) => r.data),
}

export const searchApi = {
  messages: (q: string, before_id?: number) =>
    api.get<Message[]>('/api/search/messages', { params: { q, before_id } }).then((r) => r.data),
  shared: (chatId: number, kind: 'media' | 'files' | 'links' | 'voice' | 'music', before_id?: number) =>
    api.get<Message[]>(`/api/chats/${chatId}/shared`, { params: { kind, before_id } }).then((r) => r.data),
}

export const topicsApi = {
  list: (chatId: number) => api.get<Topic[]>(`/api/chats/${chatId}/topics`).then((r) => r.data),
  create: (chatId: number, title: string, icon: string) =>
    api.post<Topic>(`/api/chats/${chatId}/topics`, { title, icon }).then((r) => r.data),
  update: (id: number, data: { title?: string; icon?: string; closed?: boolean }) =>
    api.patch<Topic>(`/api/topics/${id}`, data).then((r) => r.data),
  remove: (id: number) => api.delete(`/api/topics/${id}`),
}

export const sessionsApi = {
  list: () => api.get<Session[]>('/api/sessions').then((r) => r.data),
  terminate: (id: string) => api.delete(`/api/sessions/${id}`),
  terminateOthers: () => api.delete('/api/sessions'),
}

export const chatsApi = {
  list: () => api.get<Chat[]>('/api/chats').then((r) => decryptChats(r.data)),
  get: (id: number) => api.get<Chat>(`/api/chats/${id}`).then((r) => decryptChats([r.data])).then((c) => c[0]),
  openPrivate: (user_id: number) => api.post<Chat>('/api/chats/private', { user_id }).then((r) => r.data),
  openSaved: () => api.post<Chat>('/api/chats/saved').then((r) => r.data),
  pin: (id: number, message_id: number | null) => api.post(`/api/chats/${id}/pin`, { message_id }),
  createGroup: (title: string, member_ids: number[]) =>
    api.post<Chat>('/api/chats/group', { title, member_ids }).then((r) => r.data),
  rename: (id: number, title: string) => api.patch<Chat>(`/api/chats/${id}`, { title }).then((r) => r.data),
  update: (id: number, data: {
    title?: string; description?: string; username?: string; forum?: boolean; comments?: boolean; signatures?: boolean
    reactions_mode?: 'all' | 'some' | 'none'; reactions?: string[]; discussion_chat_id?: number; color?: number
  }) =>
    api.patch<Chat>(`/api/chats/${id}`, data).then((r) => r.data),
  createChannel: (data: { title: string; description: string; username: string | null; member_ids: number[] }) =>
    api.post<Chat>('/api/chats/channel', data).then((r) => r.data),
  searchPublic: (q: string) => api.get<PublicChat[]>('/api/chats/public/search', { params: { q } }).then((r) => r.data),
  getPublic: (username: string) => api.get<PublicChat>(`/api/chats/public/${encodeURIComponent(username)}`).then((r) => r.data),
  join: (id: number) => api.post<Chat>(`/api/chats/${id}/join`).then((r) => r.data),
  mute: (id: number, seconds: number | null) => api.post<Chat>(`/api/chats/${id}/mute`, { seconds }).then((r) => r.data),
  archive: (id: number, archived: boolean) => api.post<Chat>(`/api/chats/${id}/archive`, { archived }).then((r) => r.data),
  uploadAvatar: (id: number, file: File) => {
    const form = new FormData()
    form.append('file', file)
    return api.post<Chat>(`/api/chats/${id}/avatar`, form).then((r) => r.data)
  },
  deleteAvatar: (id: number) => api.delete<Chat>(`/api/chats/${id}/avatar`).then((r) => r.data),
  addMembers: (id: number, user_ids: number[]) =>
    api.post<Chat>(`/api/chats/${id}/members`, { user_ids }).then((r) => r.data),
  removeMember: (id: number, userId: number) =>
    api.delete<Chat>(`/api/chats/${id}/members/${userId}`).then((r) => r.data),
  setRole: (id: number, userId: number, role: Role, rights?: AdminRight[], title?: string) =>
    api.patch<Chat>(`/api/chats/${id}/members/${userId}`, { role, ...(rights ? { rights } : {}), ...(title !== undefined ? { title } : {}) }).then((r) => r.data),
  banned: (id: number) => api.get<User[]>(`/api/chats/${id}/banned`).then((r) => r.data),
  unban: (id: number, userId: number) => api.delete(`/api/chats/${id}/banned/${userId}`),
  saveDraft: (id: number, text: string) => api.put(`/api/chats/${id}/draft`, { text }),
  setTtl: (id: number, seconds: number) => api.post<Message>(`/api/chats/${id}/ttl`, { seconds }).then((r) => r.data),
  report: (id: number, reason: string, comment = '', message_ids: number[] = []) =>
    api.post(`/api/chats/${id}/report`, { reason, comment, message_ids }),
  leave: (id: number) => api.post(`/api/chats/${id}/leave`),
  markRead: (id: number, message_id: number) =>
    api.post<ReadReceipt>(`/api/chats/${id}/read`, { message_id }).then((r) => r.data),
}

/** Forum groups: the topic new messages go to (set by the open chat window). */
export const activeTopic = new Map<number, number | null>()
const topicOf = (chatId: number) => {
  const t = activeTopic.get(chatId)
  return t ? { topic_id: t } : {}
}

export const messagesApi = {
  history: (chatId: number, before_id?: number | null, limit = 50, thread_root_id?: number) =>
    api
      .get<MessagePage>(`/api/chats/${chatId}/messages`, {
        params: { limit, ...(before_id ? { before_id } : {}), ...(thread_root_id ? { thread_root_id } : {}) },
      })
      .then((r) => r.data),
  search: (chatId: number, q: string) =>
    api.get<Message[]>(`/api/chats/${chatId}/messages/search`, { params: { q } }).then((r) => r.data),
  sendSticker: (chatId: number, sticker_id: number, reply_to_id?: number | null) =>
    api
      .post<Message>(`/api/chats/${chatId}/messages`, { sticker_id, reply_to_id: reply_to_id ?? null, ...topicOf(chatId) })
      .then((r) => r.data),
  send: (chatId: number, text: string, reply_to_id?: number | null, silent = false, thread_root_id?: number) =>
    api
      .post<Message>(`/api/chats/${chatId}/messages`, {
        text, reply_to_id: reply_to_id ?? null, silent, ...(thread_root_id ? { thread_root_id } : topicOf(chatId)),
      })
      .then((r) => r.data),
  sendFile: (
    chatId: number,
    file: File,
    text: string,
    reply_to_id: number | null,
    onProgress?: (percent: number) => void,
    voiceDuration?: number,
    videoNote = false,
  ) => {
    const form = new FormData()
    form.append('file', file)
    form.append('text', text)
    if (reply_to_id) form.append('reply_to_id', String(reply_to_id))
    const topic = activeTopic.get(chatId)
    if (topic) form.append('topic_id', String(topic))
    if (voiceDuration !== undefined) {
      form.append(videoNote ? 'video_note' : 'voice', 'true')
      form.append('duration', String(Math.round(voiceDuration)))
    }
    return api
      .post<Message>(`/api/chats/${chatId}/files`, form, {
        onUploadProgress: (e: AxiosProgressEvent) => {
          if (onProgress && e.total) onProgress(Math.round((e.loaded / e.total) * 100))
        },
      })
      .then((r) => r.data)
  },
  edit: (id: number, text: string) => api.patch<Message>(`/api/messages/${id}`, { text }).then((r) => r.data),
  react: (id: number, emoji: string | null) =>
    api.put<Message & { reactions: Reaction[] }>(`/api/messages/${id}/reaction`, { emoji }).then((r) => r.data),
  forward: (message_ids: number[], to_chat_id: number) =>
    api.post<Message[]>('/api/messages/forward', { message_ids, to_chat_id }).then((r) => r.data),
  remove: (id: number) => api.delete(`/api/messages/${id}`),
  sendLocation: (chatId: number, lat: number, lng: number, live_period?: number, reply_to_id?: number | null) =>
    api.post<Message>(`/api/chats/${chatId}/messages`, {
      location: { lat, lng, ...(live_period ? { live_period } : {}) }, reply_to_id: reply_to_id ?? null,
      ...(activeTopic.get(chatId) ? { topic_id: activeTopic.get(chatId) } : {}),
    }).then((r) => r.data),
  updateLocation: (id: number, lat: number, lng: number, heading?: number | null) =>
    api.patch<Message>(`/api/messages/${id}/location`, { lat, lng, ...(heading != null ? { heading } : {}) }).then((r) => r.data),
  stopLocation: (id: number) => api.post<Message>(`/api/messages/${id}/location/stop`).then((r) => r.data),
  sendContact: (chatId: number, userId: number) =>
    api.post<Message>(`/api/chats/${chatId}/messages`, {
      contact_user_id: userId, ...(activeTopic.get(chatId) ? { topic_id: activeTopic.get(chatId) } : {}),
    }).then((r) => r.data),
  removeMany: (chatId: number, ids: number[]) =>
    api.post<{ deleted: number[] }>(`/api/chats/${chatId}/messages/delete`, { ids }).then((r) => r.data.deleted),
  sendAlbum: (chatId: number, files: File[], text: string, reply_to_id: number | null, silent = false,
    onProgress?: (percent: number) => void) => {
    const form = new FormData()
    files.forEach((f) => form.append('files', f))
    form.append('text', text)
    if (reply_to_id) form.append('reply_to_id', String(reply_to_id))
    if (silent) form.append('silent', 'true')
    const topic = activeTopic.get(chatId)
    if (topic) form.append('topic_id', String(topic))
    return api
      .post<Message[]>(`/api/chats/${chatId}/album`, form, {
        onUploadProgress: (e: AxiosProgressEvent) => {
          if (onProgress && e.total) onProgress(Math.round((e.loaded / e.total) * 100))
        },
      })
      .then((r) => r.data)
  },
  download: async (id: number, filename: string) => {
    const r = await api.get<Blob>(`/api/messages/${id}/download`, { responseType: 'blob' })
    const url = URL.createObjectURL(r.data)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  },
}

/** Secret chats (end-to-end encrypted, one device on each side). */
export const secretApi = {
  start: async (userId: number) => {
    const key_id = await deviceKeyId()
    return api.post<Chat>('/api/secret/chats', { user_id: userId, key_id }).then((r) => r.data)
  },
  accept: async (chatId: number) => {
    const key_id = await deviceKeyId()
    return api.post<Chat>(`/api/secret/chats/${chatId}/accept`, { key_id }).then((r) => decryptChats([r.data])).then((c) => c[0])
  },
  remove: (chatId: number) => api.delete(`/api/secret/chats/${chatId}`),
  send: async (chat: Chat, text: string, reply_to_id: number | null) => {
    const encrypted = await encryptPayload(chat, { v: 1, t: text })
    const msg = (await api.post<Message>(`/api/chats/${chat.id}/messages`, { encrypted, reply_to_id })).data
    return (await decryptAll([msg], chat))[0]
  },
  sendFile: async (
    chat: Chat, file: File, text: string, reply_to_id: number | null, kind: string,
    onProgress?: (percent: number) => void, duration?: number,
  ) => {
    const meta: SecretPayload = { v: 1, t: text, f: { n: file.name, m: file.type, k: kind, s: file.size, ...(duration ? { d: Math.round(duration) } : {}) } }
    const form = new FormData()
    form.append('file', await encryptFile(chat, file), 'encrypted.bin')
    form.append('encrypted', await encryptPayload(chat, meta))
    if (reply_to_id) form.append('reply_to_id', String(reply_to_id))
    const msg = (await api.post<Message>(`/api/chats/${chat.id}/files`, form, {
      onUploadProgress: (e: AxiosProgressEvent) => {
        if (onProgress && e.total) onProgress(Math.round((e.loaded / e.total) * 100))
      },
    })).data
    return (await decryptAll([msg], chat))[0]
  },
}
