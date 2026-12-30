import test from 'node:test'
import { EventEmitter } from 'node:events'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createArchiveJobRegistry, createMessageShapeTracker, dispatchIncomingMessage, getMessageShape, getReplyContext, registerMessageUpsertTrace, inspectSaudioVideoReference, resolveSaudioVideo, unwrapMessage } from '../message-safety.js'


test('objek pesan Baileys dan contextInfo reply tetap utuh sampai handler', async () => {
  const original = {
    key: { remoteJid: 'chat-a', id: 'command-1' },
    message: { ephemeralMessage: { message: { extendedTextMessage: {
      text: '.saudio',
      contextInfo: { stanzaId: 'video-1', remoteJid: 'chat-a', quotedMessage: { videoMessage: { mimetype: 'video/mp4' } } },
    } } } },
  }
  let seen
  await dispatchIncomingMessage(async (_sock, message, accountId) => { seen = { message, accountId } }, {}, original, 'account-a')
  assert.equal(seen.message, original)
  assert.equal(seen.accountId, 'account-a')
  assert.equal(unwrapMessage(seen.message.message).extendedTextMessage.text, '.saudio')
  assert.equal(getReplyContext(seen.message).stanzaId, 'video-1')
  assert.equal(getReplyContext(seen.message).remoteJid, 'chat-a')
  const { dir, archivePathFor } = tempArchive()
  try {
    const archived = archivePathFor('account-a', 'chat-a', 'video-1')
    fs.writeFileSync(archived, 'video fixture')
    assert.deepEqual(resolveSaudioVideo(seen.message, archivePathFor, seen.accountId), { archivePath: archived })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})


test('event messages.upsert sampai ke handler tanpa mengubah metadata reply', async () => {
  const ev = new EventEmitter()
  const tracker = createMessageShapeTracker()
  const observed = []
  registerMessageUpsertTrace(ev, tracker, (event, _message, shape) => observed.push({ event, shape }))
  const incoming = {
    key: { remoteJid: 'chat-a', id: 'command-1' },
    message: { extendedTextMessage: {
      text: '.saudio',
      contextInfo: { stanzaId: 'video-1', remoteJid: 'chat-a', quotedMessage: { videoMessage: {} } },
    } },
  }
  let handled
  ev.on('messages.upsert', ({ messages }) => {
    for (const message of messages) {
      dispatchIncomingMessage((_sock, delivered) => { handled = delivered }, {}, message, undefined, delivered => {
        const trace = tracker.compare(delivered)
        observed.push({ event: 'handler-entry', trace })
      })
    }
  })
  ev.emit('messages.upsert', { messages: [incoming], type: 'notify' })

  assert.equal(handled, incoming)
  assert.equal(observed[0].event, 'messages-upsert-entry')
  assert.equal(observed[0].shape.stanzaIdPresent, true)
  assert.deepEqual(observed[0].shape.contextInfoFieldNames, ['stanzaId', 'remoteJid', 'quotedMessage'])
  assert.equal(observed[1].trace.sameObject, true)
  assert.equal(observed[1].trace.shapeUnchanged, true)
  assert.equal(observed[1].trace.handlerShape.stanzaIdPresent, true)
})


test('snapshot event mendeteksi contextInfo yang berubah sebelum handler', () => {
  const ev = new EventEmitter()
  const tracker = createMessageShapeTracker()
  const message = { key: { remoteJid: 'chat-a', id: 'command-3' }, message: { extendedTextMessage: { text: '.saudio', contextInfo: { stanzaId: 'video-1' } } } }
  let comparison
  registerMessageUpsertTrace(ev, tracker)
  ev.on('messages.upsert', ({ messages }) => {
    delete messages[0].message.extendedTextMessage.contextInfo
    comparison = tracker.compare(messages[0])
  })
  ev.emit('messages.upsert', { messages: [message], type: 'notify' })
  assert.equal(comparison.sameObject, true)
  assert.equal(comparison.shapeUnchanged, false)
  assert.equal(comparison.eventShape.stanzaIdPresent, true)
  assert.equal(comparison.handlerShape.stanzaIdPresent, false)
})

test('metadata yang tidak ada pada event juga tercatat tidak ada di handler', async () => {
  const ev = new EventEmitter()
  const tracker = createMessageShapeTracker()
  const stages = []
  registerMessageUpsertTrace(ev, tracker, (event, _message, shape) => stages.push({ event, shape }))
  const incoming = { key: { remoteJid: 'chat-a', id: 'command-2' }, message: { extendedTextMessage: { text: '.saudio' } } }
  ev.on('messages.upsert', ({ messages }) => dispatchIncomingMessage((_sock, message) => { stages.push({ event: 'handler', shape: getMessageShape(message) }) }, {}, messages[0], undefined, message => stages.push({ event: 'compare', ...tracker.compare(message) })))
  ev.emit('messages.upsert', { messages: [incoming], type: 'notify' })
  assert.equal(stages[0].shape.stanzaIdPresent, false)
  assert.equal(stages[1].shapeUnchanged, true)
  assert.equal(stages[2].shape.stanzaIdPresent, false)
})

function replyTo({ account = 'account-a', chat = 'chat-a', id = 'video-1', quotedMessage } = {}) {
  return {
    accountId: account,
    key: { remoteJid: chat, id: 'command-1', fromMe: false },
    message: {
      extendedTextMessage: {
        text: '.saudio',
        contextInfo: { stanzaId: id, quotedMessage },
      },
    },
  }
}

function tempArchive() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'saudio-test-'))
  const archivePathFor = (account, chat, id) => path.join(dir, [account, chat, id].join('|'))
  return { dir, archivePathFor }
}

test('video yang selesai diarsipkan ditemukan berdasarkan akun, chat, dan ID reply', t => {
  const { dir, archivePathFor } = tempArchive()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = archivePathFor('account-a', 'chat-a', 'video-1')
  fs.writeFileSync(file, Buffer.from('video fixture'))

  const found = resolveSaudioVideo(replyTo(), archivePathFor, 'account-a')
  assert.deepEqual(found, { archivePath: file })
})

test('reply dari chat berbeda ditolak meskipun ID pesannya sama', t => {
  const { dir, archivePathFor } = tempArchive()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(archivePathFor('account-a', 'chat-a', 'video-1'), 'video')

  assert.equal(resolveSaudioVideo({ ...replyTo(), message: { extendedTextMessage: { text: '.saudio', contextInfo: { stanzaId: 'video-1', remoteJid: 'chat-b' } } } }, archivePathFor, 'account-a'), null)
})

test('ID pesan yang berbeda tidak tertukar', t => {
  const { dir, archivePathFor } = tempArchive()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(archivePathFor('account-a', 'chat-a', 'video-1'), 'video 1')

  assert.equal(resolveSaudioVideo(replyTo({ id: 'video-2' }), archivePathFor, 'account-a'), null)
})

test('arsip dua akun terpisah walaupun chat dan ID sama', t => {
  const { dir, archivePathFor } = tempArchive()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const fileA = archivePathFor('account-a', 'chat-a', 'video-1')
  const fileB = archivePathFor('account-b', 'chat-a', 'video-1')
  fs.writeFileSync(fileA, 'video account A')
  fs.writeFileSync(fileB, 'video account B')

  assert.deepEqual(resolveSaudioVideo(replyTo(), archivePathFor, 'account-a'), { archivePath: fileA })
  assert.deepEqual(resolveSaudioVideo(replyTo(), archivePathFor, 'account-b'), { archivePath: fileB })
})

test('reply menunggu arsip yang masih berjalan, lalu menemukan video yang tepat', async t => {
  const { dir, archivePathFor } = tempArchive()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const jobs = createArchiveJobRegistry()
  const target = archivePathFor('account-a', 'chat-a', 'video-1')
  let finishArchive
  const pending = jobs.run('account-a', 'chat-a', 'video-1', () => new Promise(resolve => {
    finishArchive = () => {
      fs.writeFileSync(target, 'video fixture')
      resolve()
    }
  }))

  assert.equal(jobs.has('account-a', 'chat-a', 'video-1'), true)
  await new Promise(resolve => setImmediate(resolve))
  const waiting = jobs.wait('account-a', 'chat-a', 'video-1')
  finishArchive()
  await Promise.all([pending, waiting])
  assert.deepEqual(resolveSaudioVideo(replyTo(), archivePathFor, 'account-a'), { archivePath: target })
  assert.equal(jobs.has('account-a', 'chat-a', 'video-1'), false)
})


test('diagnostik membedakan reply tanpa referensi dari arsip yang tidak ditemukan', t => {
  const { dir, archivePathFor } = tempArchive()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const noReply = { key: { remoteJid: 'chat-a' }, message: { conversation: '.saudio' } }
  assert.equal(inspectSaudioVideoReference(noReply, archivePathFor, 'account-a').reason, 'reply_reference_missing')
  assert.equal(inspectSaudioVideoReference(replyTo(), archivePathFor, 'account-a').reason, 'archive_miss')
})

test('diagnostik mengenali chat reply yang berbeda sebagai mismatch', t => {
  const { dir, archivePathFor } = tempArchive()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const message = { ...replyTo(), message: { extendedTextMessage: { text: '.saudio', contextInfo: { stanzaId: 'video-1', remoteJid: 'chat-b' } } } }
  assert.equal(inspectSaudioVideoReference(message, archivePathFor, 'account-a').reason, 'reply_chat_mismatch')
})
