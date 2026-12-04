/**
 * Secret chats: end-to-end encryption in the browser (WebCrypto).
 *
 * Every browser has its own ECDH P-256 key pair per account, kept in IndexedDB with a
 * non-extractable private key: it never leaves this device. The server stores only the
 * public key. A chat key is derived from ECDH(mine, peer) with HKDF-SHA-256 and used for
 * AES-256-GCM. Messages travel as base64(iv || ciphertext) of a small JSON payload; files
 * are encrypted the same way and uploaded as opaque blobs.
 */
import { api } from '../api/client'
import type { Chat, Message } from '../types'
import { tr } from '../i18n'

const DB = 'chatgram-secret'
const STORE = 'keys'

interface StoredKey {
  pair: CryptoKeyPair
  publicKey: string // base64 raw (65 bytes)
}

export interface SecretPayload {
  v: 1
  t: string
  f?: { n: string; m: string; k: string; s: number; d?: number }
}

// ---------- small helpers ----------

export function b64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export function unb64(s: string): Uint8Array {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function secretSupported(): boolean {
  return typeof window !== 'undefined' && !!window.crypto?.subtle && typeof indexedDB !== 'undefined'
}

function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1)
    open.onupgradeneeded = () => open.result.createObjectStore(STORE)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const tx = open.result.transaction(STORE, mode)
      const req = fn(tx.objectStore(STORE))
      req.onsuccess = () => resolve(req.result as T)
      req.onerror = () => reject(req.error)
      tx.oncomplete = () => open.result.close()
    }
  })
}

// ---------- this device's key ----------

let currentUserId: number | null = null
let devicePromise: Promise<StoredKey> | null = null
let registered: Promise<number> | null = null

export function setSecretUser(userId: number | null) {
  if (userId !== currentUserId) {
    currentUserId = userId
    devicePromise = null
    registered = null
    chatKeys.clear()
  }
}

async function deviceKey(): Promise<StoredKey> {
  if (currentUserId == null) throw new Error('Not signed in')
  if (!devicePromise) {
    const slot = `user:${currentUserId}`
    devicePromise = (async () => {
      const existing = await idb<StoredKey | undefined>('readonly', (s) => s.get(slot))
      if (existing?.pair?.privateKey) return existing
      const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
      const publicKey = b64(await crypto.subtle.exportKey('raw', pair.publicKey))
      const stored = { pair, publicKey }
      await idb('readwrite', (s) => s.put(stored, slot))
      return stored
    })()
    devicePromise.catch(() => { devicePromise = null })
  }
  return devicePromise
}

/** Register this device's public key for the current session; returns its server id. */
export function deviceKeyId(): Promise<number> {
  if (!registered) {
    registered = deviceKey()
      .then((k) => api.post<{ id: number }>('/api/secret/keys', { public_key: k.publicKey }))
      .then((r) => r.data.id)
    registered.catch(() => { registered = null })
  }
  return registered
}

// ---------- chat keys ----------

const chatKeys = new Map<string, Promise<CryptoKey>>()

function chatKey(chat: Chat): Promise<CryptoKey> | null {
  const peer = chat.secret?.peer_public_key
  if (!peer) return null
  const id = `${chat.id}:${peer}`
  let p = chatKeys.get(id)
  if (!p) {
    p = (async () => {
      const { pair } = await deviceKey()
      const peerKey = await crypto.subtle.importKey('raw', unb64(peer), { name: 'ECDH', namedCurve: 'P-256' }, false, [])
      const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: peerKey }, pair.privateKey, 256)
      const hkdf = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
      return crypto.subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode(`chatgram-secret-chat:${chat.id}`) },
        hkdf,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
      )
    })()
    p.catch(() => chatKeys.delete(id))
    chatKeys.set(id, p)
  }
  return p
}

async function seal(key: CryptoKey, data: Uint8Array): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data))
  const out = new Uint8Array(12 + ct.length)
  out.set(iv)
  out.set(ct, 12)
  return out
}

async function open(key: CryptoKey, data: Uint8Array): Promise<ArrayBuffer> {
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(0, 12) }, key, data.subarray(12))
}

function requireKey(chat: Chat): Promise<CryptoKey> {
  const k = chatKey(chat)
  if (!k) throw new Error(tr('This secret chat isn\'t active'))
  return k
}

export async function encryptPayload(chat: Chat, payload: SecretPayload): Promise<string> {
  const key = await requireKey(chat)
  return b64(await seal(key, new TextEncoder().encode(JSON.stringify(payload))))
}

export async function encryptFile(chat: Chat, file: Blob): Promise<Blob> {
  const key = await requireKey(chat)
  const sealed = await seal(key, new Uint8Array(await file.arrayBuffer()))
  return new Blob([sealed], { type: 'application/octet-stream' })
}

// ---------- decrypting what arrives ----------

const plainCache = new Map<number, Message>()

function chatOf(chatId: number): Chat | undefined {
  return chatLookup?.(chatId)
}

let chatLookup: ((id: number) => Chat | undefined) | null = null
/** The chats store tells us how to find a chat (avoids an import cycle). */
export function setChatLookup(fn: (id: number) => Chat | undefined) {
  chatLookup = fn
}

function kindOf(k: string): Message['file_type'] {
  const kinds = ['image', 'video', 'audio', 'voice', 'file', 'video_note'] as const
  return (kinds as readonly string[]).includes(k) ? (k as Message['file_type']) : 'file'
}

/** Decrypt one message (text and file); unknown keys give a placeholder instead of failing. */
export async function decryptMessage(msg: Message, chat?: Chat): Promise<Message> {
  if (!msg.encrypted || msg.decrypted || msg.deleted) return msg
  const cached = plainCache.get(msg.id)
  if (cached) return { ...msg, ...pick(cached) }
  const c = chat ?? chatOf(msg.chat_id)
  const fail = { ...msg, text: `🔒 ${tr('Can\'t decrypt this message on this device')}`, file_url: null, file_type: null, decrypted: true } as Message
  if (!c) return fail
  try {
    const key = chatKey(c)
    if (!key) return fail
    const k = await key
    const payload = JSON.parse(new TextDecoder().decode(await open(k, unb64(msg.encrypted)))) as SecretPayload
    let out: Message = { ...msg, text: payload.t ?? '', decrypted: true }
    if (payload.f && msg.file_url) {
      const res = await api.get<ArrayBuffer>(msg.file_url, { responseType: 'arraybuffer' })
      const plain = await open(k, new Uint8Array(res.data))
      const url = URL.createObjectURL(new Blob([plain], { type: payload.f.m || 'application/octet-stream' }))
      out = { ...out, file_url: url, file_name: payload.f.n, file_size: payload.f.s, file_type: kindOf(payload.f.k), duration: payload.f.d ?? msg.duration }
    }
    if (out.reply_to) {
      const r = plainCache.get(out.reply_to.id)
      if (r) out = { ...out, reply_to: { ...out.reply_to, text: r.text } }
    }
    plainCache.set(msg.id, out)
    return out
  } catch {
    return fail
  }
}

function pick(m: Message): Partial<Message> {
  return { text: m.text, file_url: m.file_url, file_name: m.file_name, file_size: m.file_size, file_type: m.file_type, duration: m.duration, decrypted: true }
}

export function decryptAll(msgs: Message[], chat?: Chat): Promise<Message[]> {
  if (!msgs.some((m) => m.encrypted)) return Promise.resolve(msgs)
  return Promise.all(msgs.map((m) => decryptMessage(m, chat)))
}

/** Decrypt the preview message of secret chats in a chat list. */
export async function decryptChats(chats: Chat[]): Promise<Chat[]> {
  return Promise.all(
    chats.map(async (c) => (c.type === 'secret' && c.last_message?.encrypted
      ? { ...c, last_message: await decryptMessage(c.last_message, c) }
      : c)),
  )
}

// ---------- key verification ----------

const EMOJI = ['😀', '🐶', '🍎', '🚗', '⚽', '🎸', '🌙', '🔥', '🌈', '🍕', '🐱', '🚀', '🎁', '🍀', '🐼', '🍉',
  '🎈', '🦊', '🌻', '🍩', '🐢', '🎲', '⭐', '🍋', '🐬', '🎧', '🌵', '🍒', '🦄', '📚', '🔑', '🐝']

/** The same picture on both phones means nobody is in the middle. */
export async function fingerprint(chat: Chat): Promise<{ emoji: string[]; hex: string[] } | null> {
  const peer = chat.secret?.peer_public_key
  if (!peer) return null
  const mine = (await deviceKey()).publicKey
  const [a, b] = [mine, peer].sort()
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${a}|${b}`)))
  const emoji = Array.from(hash.subarray(0, 4), (x) => EMOJI[x % EMOJI.length])
  const hex = Array.from(hash.subarray(0, 16), (x) => x.toString(16).padStart(2, '0').toUpperCase())
  return { emoji, hex }
}
