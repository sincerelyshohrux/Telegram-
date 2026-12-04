export interface UserBrief {
  id: number
  username: string | null
  display_name: string
  avatar_url: string | null
  name_color?: number | null
  is_bot?: boolean
}

export interface User extends UserBrief {
  first_name: string
  last_name: string
  bio: string
  last_seen_at: string | null
  is_online: boolean
  phone: string | null // yourself, or when the owner shares it
  privacy: PrivacySettings | null // only for yourself
  birthday?: string | null // YYYY-MM-DD
}

export type PrivacyValue = 'everybody' | 'nobody'

export interface PrivacySettings {
  last_seen: PrivacyValue
  phone: PrivacyValue
}

export interface ChatFolder {
  id: number
  name: string
  position: number
  include_private: boolean
  include_groups: boolean
  exclude_read: boolean
  include_channels: boolean
  emoji: string
  color: number | null
  chat_ids: number[]
  excluded_chat_ids: number[]
}

export type FolderInput = Omit<ChatFolder, 'id' | 'position'>

export interface Session {
  id: string
  device: string
  ip: string
  started_at: string
  last_active_at: string
  is_current: boolean
  is_online: boolean
}

export interface MessageBrief {
  id: number
  sender_id: number | null
  sender_name: string | null
  text: string
  file_type: FileType | null
  file_name: string | null
  deleted: boolean
}

export type FileType = 'image' | 'video' | 'audio' | 'voice' | 'file' | 'sticker' | 'poll' | 'video_note' | 'gif'

export interface MessageLocation {
  lat: number
  lng: number
  live_until?: string
  updated_at?: string
  heading?: number
}

export interface MessageContact {
  user_id: number
  name: string
  username: string | null
  avatar_url: string | null
}

export interface Draft {
  text: string
  updated_at: string
}

export interface GifItem {
  id?: number | null
  url: string
  preview_url?: string | null
  width?: number | null
  height?: number | null
}

export interface Reaction {
  emoji: string
  count: number
  user_ids: number[]
}

export interface StickerItem {
  id: number
  set_id: number
  url: string
  emoji: string
}

export interface StickerSet {
  id: number
  title: string
  is_default: boolean
  is_mine: boolean
  installed: boolean
  stickers: StickerItem[]
}

export interface Message {
  id: number
  chat_id: number
  sender_id: number | null
  sender: UserBrief | null
  text: string
  reply_to_id: number | null
  reply_to: MessageBrief | null
  file_url: string | null
  file_type: FileType | null
  file_name: string | null
  file_size: number | null
  sticker_id: number | null
  duration: number | null
  forward_from_user_id: number | null
  forward_from_name: string | null
  reactions: Reaction[]
  views?: number | null
  silent?: boolean
  poll?: Poll | null
  topic_id?: number | null
  thread_root_id?: number | null
  comments_count?: number | null
  reply_markup?: ReplyMarkup | null
  album_id?: string | null
  expires_at?: string | null
  location?: MessageLocation | null
  contact?: MessageContact | null
  service?: string | null
  /** Secret chats: base64 ciphertext from the server */
  encrypted?: string | null
  /** Set in the browser once `encrypted` was turned back into text/file */
  decrypted?: boolean
  created_at: string
  edited_at: string | null
  deleted: boolean
}

export interface InlineButton {
  text: string
  callback_data?: string
  url?: string
}

export interface ReplyMarkup {
  inline_keyboard: InlineButton[][]
}

export interface BotCommand {
  command: string
  description: string
  bot_id: number
  bot_username: string | null
}

export interface BotInfo {
  user_id: number
  description: string
  about: string
  commands: { command: string; description: string }[]
}

export interface MessagePage {
  items: Message[]
  has_more: boolean
  next_cursor: number | null
}

export type Role = 'member' | 'admin'

export type AdminRight =
  | 'change_info' | 'post_messages' | 'edit_messages' | 'delete_messages' | 'ban_users'
  | 'invite_users' | 'pin_messages' | 'manage_calls' | 'add_admins'

export interface ChatMember {
  user: User
  role: Role
  joined_at: string
  is_owner?: boolean
  rights?: AdminRight[]
  title?: string | null
}

export interface Chat {
  id: number
  type: 'private' | 'group' | 'channel' | 'secret'
  title: string
  avatar_url: string | null
  created_at: string
  created_by_id: number | null
  peer: User | null
  members: ChatMember[]
  my_role: Role
  last_message: Message | null
  unread_count: number
  last_read_message_id: number | null
  others_read_up_to: number | null
  pinned_message: MessageBrief | null
  is_saved: boolean
  archived: boolean
  forum: boolean
  comments: boolean
  muted_until: string | null
  blocked: boolean
  description: string
  username: string | null
  members_count: number
  is_owner?: boolean
  my_rights?: AdminRight[]
  signatures?: boolean
  allowed_reactions?: string[] | null
  discussion_chat_id?: number | null
  discussion_title?: string | null
  color?: number | null
  ttl_seconds?: number | null
  draft?: Draft | null
  secret?: SecretInfo | null
}

export interface SecretInfo {
  state: 'pending' | 'active' | 'closed'
  is_initiator: boolean
  my_key_id: number | null
  peer_key_id: number | null
  peer_public_key: string | null
}

export interface PollOption {
  text: string
  votes: number
  chosen: boolean
  voters: number[] | null
}

export interface Poll {
  id: number
  question: string
  options: PollOption[]
  total_voters: number
  anonymous: boolean
  multiple: boolean
  quiz: boolean
  correct_option: number | null
  explanation: string
  closed: boolean
  voted: boolean
}

export interface Topic {
  id: number
  title: string
  icon: string
  closed: boolean
  created_by_id: number | null
  messages_count: number
  last_message_at: string | null
}

export interface ScheduledMessage {
  id: number
  chat_id: number
  text: string
  send_at: string
  silent: boolean
}

export interface InviteLink {
  token: string
  uses: number
  created_at: string
}

export interface InvitePreview {
  chat_id: number
  type: 'group' | 'channel' | 'private'
  title: string
  avatar_url: string | null
  description: string
  members_count: number
  joined: boolean
}

export interface MediaItem {
  url: string
  size: number
  kind: 'image' | 'video' | 'audio' | 'voice' | 'file' | string
  chat_id: number
  chat_type: 'private' | 'group' | 'channel'
  name: string | null
  created_at: string
}

export interface Contact {
  user: User
  first_name: string
  last_name: string
  note: string
}

export interface PublicChat {
  id: number
  type: string
  title: string
  avatar_url: string | null
  description: string
  username: string | null
  members_count: number
  joined: boolean
}

export interface TokenResponse {
  access_token: string
  refresh_token: string
  token_type: string
  user: User
}

export interface SendCodeResponse {
  phone: string
  is_registered: boolean
  code_length: number
  expires_in: number
  resend_in: number
  sent_to_app: boolean
  dev_code: string | null
}

export interface SignInResponse {
  status: 'ok' | 'signup_required' | 'password_required'
  auth: TokenResponse | null
  signup_token: string | null
  password_token?: string | null
  password_hint?: string | null
}

export interface UsernameCheck {
  username: string
  available: boolean
  message: string
}

export interface ReadReceipt {
  chat_id: number
  user_id: number
  last_read_message_id: number
  unread_count: number
}

export interface Presence {
  user_id: number
  is_online: boolean
  last_seen_at: string | null
}

export interface Story {
  id: number
  user_id: number
  kind: 'image' | 'video'
  url: string
  caption: string
  duration: number | null
  created_at: string
  expires_at: string
  seen: boolean
  my_reaction: string | null
  views_count: number | null
}

export interface StoryGroup {
  user: User
  stories: Story[]
  has_unseen: boolean
}

export interface StoryViewer {
  user: User
  viewed_at: string
  reaction: string | null
}

export type CallStatus = 'ringing' | 'active' | 'ended' | 'missed' | 'declined' | 'busy'

export interface CallInfo {
  id: number
  chat_id: number | null
  caller_id: number
  callee_id: number
  is_video: boolean
  status: CallStatus
  started_at: string
  answered_at: string | null
  ended_at: string | null
  duration: number | null
}

export interface CallHistoryItem {
  id: number
  chat_id: number | null
  peer: User | null
  direction: 'incoming' | 'outgoing'
  is_video: boolean
  status: CallStatus
  started_at: string
  duration: number | null
}

export type CallSignal =
  | { type: 'offer' | 'answer'; sdp: string }
  | { type: 'candidate'; candidate: RTCIceCandidateInit }

export type ServerEvent =
  | { type: 'connected'; data: { user_id: number } }
  | { type: 'pong'; data: Record<string, never> }
  | { type: 'error'; data: { detail: string } }
  | { type: 'message_new'; data: { message: Message } }
  | { type: 'message_edited'; data: { message: Message } }
  | { type: 'message_deleted'; data: { chat_id: number; message_id: number } }
  | { type: 'message_reactions'; data: { chat_id: number; message_id: number; reactions: Reaction[] } }
  | { type: 'messages_read'; data: ReadReceipt }
  | { type: 'typing'; data: { chat_id: number; user_id: number; display_name: string } }
  | { type: 'user_online'; data: Presence }
  | { type: 'user_offline'; data: Presence }
  | { type: 'user_updated'; data: User }
  | { type: 'chat_created'; data: Chat }
  | { type: 'chat_updated'; data: Chat }
  | { type: 'chat_removed'; data: { chat_id: number } }
  | { type: 'login_code'; data: { code: string; phone: string } }
  | { type: 'folders_updated'; data: ChatFolder[] }
  | { type: 'session_terminated'; data: Record<string, never> }
  | { type: 'call_ringing'; data: { call: CallInfo; peer: User } }
  | { type: 'call_incoming'; data: { call: CallInfo; peer: User } }
  | { type: 'call_accepted'; data: { call: CallInfo } }
  | { type: 'call_signal'; data: { call_id: number; data: CallSignal } }
  | { type: 'call_ended'; data: { call: Partial<CallInfo> & { id?: number }; reason: string; peer?: User } }
  | { type: 'call_error'; data: { detail: string } }
  | { type: 'gc_state'; data: { chat_id: number; active: boolean; participants: { user: User; muted: boolean; video: boolean }[] } }
  | { type: 'gc_joined'; data: { chat_id: number; participants: { user: User; muted: boolean; video: boolean }[] } }
  | { type: 'gc_peer_joined'; data: { chat_id: number; user: User; muted: boolean; video: boolean } }
  | { type: 'gc_peer_left'; data: { chat_id: number; user_id: number } }
  | { type: 'gc_peer_updated'; data: { chat_id: number; user_id: number; muted: boolean; video: boolean } }
  | { type: 'gc_signal'; data: { chat_id: number; from_user_id: number; data: CallSignal } }
  | { type: 'gc_error'; data: { detail: string } }
  | { type: 'gc_ended'; data: { chat_id: number; reason: string } }
  | { type: 'topics_updated'; data: { chat_id: number } }
  | { type: 'poll_updated'; data: { chat_id: number; message_id: number; poll: Poll } }
  | { type: 'scheduled_changed'; data: { chat_id: number } }
  | { type: 'draft_updated'; data: { chat_id: number; draft: Draft | null } }
  | { type: 'callback_answer'; data: { query_id: string; text: string; show_alert: boolean; url: string | null } }
  | { type: 'story_new'; data: { user_id: number; story_id: number } }
  | { type: 'story_deleted'; data: { user_id: number; story_id: number } }
  | { type: 'story_views'; data: { story_id: number; views_count: number } }
