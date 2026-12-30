import fs from 'fs'
const REPLY_SNAPSHOTS = new WeakMap()

const MESSAGE_WRAPPERS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
  'deviceSentMessage',
  'editedMessage',
  'groupMentionedMessage',
]

function unwrapMessage(message) {
  let current = message
  for (let i = 0; i < 10 && current && typeof current === 'object'; i++) {
    let next = null
    for (const wrapper of MESSAGE_WRAPPERS) {
      if (current[wrapper]?.message) {
        next = current[wrapper].message
        break
      }
    }
    if (!next || next === current) break
    current = next
  }
  return current
}

// Pass the original Baileys object through to the command handler.
function dispatchIncomingMessage(handler, sock, message, accountId, onHandlerEntry) {
  try { const c = getReplyContext(message); if (c) REPLY_SNAPSHOTS.set(message, c) } catch {}
  try { for (const v of Object.values(unwrapMessage(message?.message) || {})) if (v && typeof v === 'object' && v.contextInfo?.stanzaId) REPLY_NODES.set(message, { node: v, ctx: v.contextInfo }) } catch {}
  onHandlerEntry?.(message)
  return handler(sock, message, accountId)
}

function getMessageContext(message) {
  const root = unwrapMessage(message?.message)
  if (!root || typeof root !== 'object') return null
  if (root.messageContextInfo) return root.messageContextInfo
  for (const value of Object.values(root)) {
    if (!value || typeof value !== 'object') continue
    const context = value.contextInfo || value.messageContextInfo
    if (context) return context
  }
  return null
}

function getMessageShape(message) {
  const root = unwrapMessage(message?.message)
  const context = getMessageContext(message)
  const quoted = unwrapMessage(context?.quotedMessage)
  return {
    messageFieldNames: Object.keys(message?.message || {}).slice(0, 16),
    unwrappedMessageFieldNames: Object.keys(root || {}).slice(0, 16),
    extendedTextFieldNames: Object.keys(root?.extendedTextMessage || {}).slice(0, 16),
    contextInfoFieldNames: Object.keys(context || {}).slice(0, 16),
    stanzaIdPresent: Boolean(context?.stanzaId),
    remoteJidPresent: Boolean(context?.remoteJid),
    quotedMessageFieldNames: Object.keys(quoted || {}).slice(0, 8),
  }
}

function isSaudioMessage(message) {
  const root = unwrapMessage(message?.message)
  const text = root?.conversation || root?.extendedTextMessage?.text || ''
  return text.trim().split(/\s+/, 1)[0]?.toLowerCase() === '.saudio'
}

function createMessageShapeTracker() {
  const snapshots = new WeakMap()
  return {
    capture(message) {
      const shape = getMessageShape(message)
      if (message && typeof message === 'object') snapshots.set(message, shape)
      return shape
    },
    compare(message) {
      const before = snapshots.get(message)
      const after = getMessageShape(message)
      return {
        eventCaptured: Boolean(before),
        sameObject: Boolean(before),
        shapeUnchanged: Boolean(before) && JSON.stringify(before) === JSON.stringify(after),
        eventShape: before || null,
        handlerShape: after,
      }
    },
  }
}

function registerMessageUpsertTrace(ev, tracker, onSaudioMessage = () => {}) {
  ev.on('messages.upsert', ({ messages = [] } = {}) => {
    for (const message of messages) {
      const shape = tracker.capture(message)
      if (isSaudioMessage(message)) onSaudioMessage('messages-upsert-entry', message, shape)
    }
  })
}

function getDirectVideo(message) {
  return unwrapMessage(message)?.videoMessage || null
}

// Read reply context from the received message's content only, never nested quotes.
function getReplyContext(message) {
  if (REPLY_SNAPSHOTS.has(message)) return REPLY_SNAPSHOTS.get(message)
  const root = unwrapMessage(message?.message)
  if (!root || typeof root !== 'object') return null
  if (root.messageContextInfo?.stanzaId) return root.messageContextInfo
  for (const value of Object.values(root)) {
    if (!value || typeof value !== 'object') continue
    const context = value.contextInfo || value.messageContextInfo
    if (context?.stanzaId) return context
  }
  return null
}

function resolveVideoReference(message) {
  const video = getDirectVideo(message?.message)
  if (video) return { kind: 'current', video }

  const chatId = message?.key?.remoteJid
  const context = getReplyContext(message)
  if (!chatId || !context?.stanzaId) return null
  const targetChatId = context.remoteJid || chatId
  if (targetChatId !== chatId) return null
  const quoted = unwrapMessage(context.quotedMessage)
  return {
    kind: 'reply',
    chatId,
    messageId: context.stanzaId,
    participant: context.participant || null,
    quotedVideo: quoted?.videoMessage || null,
  }
}

function inspectSaudioVideoReference(message, archivePathFor, accountId = 'default') {
  const ref = resolveVideoReference(message)
  if (!ref) {
    const context = getReplyContext(message)
    return { result: null, reason: context?.stanzaId ? 'reply_chat_mismatch' : 'reply_reference_missing', ref: null }
  }
  if (ref.kind === 'current') return { result: { videoMessage: ref.video }, reason: 'current_video', ref }

  const archivePath = archivePathFor(accountId, ref.chatId, ref.messageId)
  if (fs.existsSync(archivePath)) return { result: { archivePath }, reason: 'archive_hit', ref }
  if (ref.quotedVideo) return { result: { videoMessage: ref.quotedVideo }, reason: 'quoted_video_payload', ref }
  return { result: null, reason: 'archive_miss', ref }
}

function resolveSaudioVideo(message, archivePathFor, accountId = 'default') {
  return inspectSaudioVideoReference(message, archivePathFor, accountId).result
}

function createArchiveJobRegistry() {
  const jobs = new Map()
  const keyFor = (accountId, chatId, messageId) => `${accountId}|${chatId}|${messageId}`
  return {
    run(accountId, chatId, messageId, work) {
      const key = keyFor(accountId, chatId, messageId)
      if (jobs.has(key)) return jobs.get(key)
      const job = Promise.resolve().then(work).finally(() => {
        if (jobs.get(key) === job) jobs.delete(key)
      })
      jobs.set(key, job)
      return job
    },
    wait(accountId, chatId, messageId) {
      return jobs.get(keyFor(accountId, chatId, messageId)) || Promise.resolve()
    },
    has(accountId, chatId, messageId) {
      return jobs.has(keyFor(accountId, chatId, messageId))
    },
  }
}

function createMessageDeduper({ maxEntries = 10000, ttlMs = 24 * 60 * 60 * 1000 } = {}) {
  const seen = new Map()
  return {
    hasOrAdd(accountId, message) {
      const id = message?.key?.id
      if (!accountId || !id) return false
      const key = `${accountId}|${message.key.remoteJid || ''}|${id}`
      const now = Date.now()
      for (const [entryKey, at] of seen) {
        if (now - at <= ttlMs) break
        seen.delete(entryKey)
      }
      const previous = seen.get(key)
      if (previous !== undefined && now - previous <= ttlMs) return true
      if (previous !== undefined) seen.delete(key)
      seen.set(key, now)
      while (seen.size > maxEntries) seen.delete(seen.keys().next().value)
      return false
    },
    get size() { return seen.size },
  }
}

const REPLY_NODES = new WeakMap()
function restoreReplyContext(message) {
  const r = REPLY_NODES.get(message)
  if (r && !r.node.contextInfo) r.node.contextInfo = r.ctx
}

export { restoreReplyContext, createArchiveJobRegistry, createMessageDeduper, createMessageShapeTracker, dispatchIncomingMessage, getDirectVideo, getMessageShape, getReplyContext, isSaudioMessage, registerMessageUpsertTrace, inspectSaudioVideoReference, resolveSaudioVideo, resolveVideoReference, unwrapMessage }
