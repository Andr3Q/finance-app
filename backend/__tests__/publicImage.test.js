'use strict'
const fs      = require('fs')
const path    = require('path')
const os      = require('os')
const express = require('express')
const helmet  = require('helmet')
const request = require('supertest')
const { permitirEmbutir } = require('../src/middleware/publicImage')

// A imagem do e-mail de reativação é aberta por leitores de e-mail em OUTROS sites; o helmet fecha tudo como "same-origin".
describe('permitirEmbutir (/email)', () => {
  let dir, app
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nancy-email-img-'))
    fs.mkdirSync(path.join(dir, 'email'))
    fs.writeFileSync(path.join(dir, 'email', 'x.jpg'), 'x')
    fs.writeFileSync(path.join(dir, 'icon.png'), 'x')
    app = express()
    app.use(helmet({ crossOriginEmbedderPolicy: false }))   // igual ao server.js: o helmet vem primeiro
    app.use('/email', permitirEmbutir)
    app.use(express.static(dir))
  })
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

  test('/email/*: "cross-origin" (a imagem pode ser embutida em leitores de e-mail)', async () => {
    const res = await request(app).get('/email/x.jpg')
    expect(res.status).toBe(200)
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin')
  })

  test('o resto do app continua fechado ("same-origin")', async () => {
    const res = await request(app).get('/icon.png')
    expect(res.status).toBe(200)
    expect(res.headers['cross-origin-resource-policy']).toBe('same-origin')
  })
})

describe('arquivo da imagem do e-mail (frontend/public/email/reativacao.jpg)', () => {
  const arquivo = path.join(__dirname, '../../frontend/public/email/reativacao.jpg')

  test('existe, é um JPEG de verdade e é leve (e-mail abre rápido no celular)', () => {
    const buf = fs.readFileSync(arquivo)
    expect([buf[0], buf[1], buf[2]]).toEqual([0xff, 0xd8, 0xff])
    expect(buf.length).toBeGreaterThan(20 * 1024)
    expect(buf.length).toBeLessThanOrEqual(250 * 1024)
  })

  test('tem pelo menos 1080 px de largura (nítida em tela retina, exibida em 560)', () => {
    const buf = fs.readFileSync(arquivo)
    let i = 2, largura = 0, altura = 0
    while (i < buf.length) {
      if (buf[i] !== 0xff) { i++; continue }
      const marca = buf[i + 1]
      if (marca >= 0xc0 && marca <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marca)) { altura = buf.readUInt16BE(i + 5); largura = buf.readUInt16BE(i + 7); break }
      i += 2 + buf.readUInt16BE(i + 2)
    }
    expect(largura).toBeGreaterThan(0)
    expect(altura).toBeGreaterThan(0)
    expect(largura).toBeGreaterThanOrEqual(1080)
  })
})
