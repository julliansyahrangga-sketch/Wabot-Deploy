import test from 'node:test'
import assert from 'node:assert/strict'
import { buildMenu, isCommandAvailable } from '../menu.js'

test('menu memberi tanda tersedia atau belum tersedia pada setiap command', () => {
  const menu = buildMenu('Tester')
  const commandLines = menu.split('\n').filter(line => /^\.[a-z0-9]/i.test(line))
  assert.ok(commandLines.length > 0)
  assert.ok(commandLines.every(line => / (✅|❌)$/.test(line)), 'setiap command harus memiliki status')
  assert.ok(commandLines.some(line => line.endsWith(' ✅')))
  assert.ok(commandLines.some(line => line.endsWith(' ❌')))
  assert.match(menu, /✅ berarti fitur tersedia, ❌ berarti fitur belum tersedia\./)
})

test('status command mengikuti daftar fitur yang aktif', () => {
  assert.equal(isCommandAvailable('.saudio'), true)
  assert.equal(isCommandAvailable('smeme-atas'), true)
  assert.equal(isCommandAvailable('.jadibot'), false)
  assert.equal(isCommandAvailable('amfinder'), false)
})
