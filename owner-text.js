const fs = require('fs')
const path = require('path')
const readline = require('readline')

const file = path.join(__dirname, 'owner-text.txt')
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: true
})

const lines = []

console.log('Tulis teks untuk balasan .owner.')
console.log('Tekan Enter untuk membuat baris baru.')
console.log('Ketik 1 pada baris tersendiri untuk menyimpan.')
console.log('--- MULAI TULIS ---')

rl.on('line', line => {
  if (line.trim() === '1') {
    fs.writeFileSync(file, lines.join('\n') + '\n', 'utf8')
    console.log('Teks .owner berhasil disimpan.')
    rl.close()
    return
  }

  lines.push(line)
})
