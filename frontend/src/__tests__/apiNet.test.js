// services/api.js guarda em window.__nancyNet o que a rede está fazendo (pendentes e últimos resultados), só para o vigia de abertura
// dizer, no aviso ao servidor, o que o "carregando" esperava. Só rota e status: nunca query, corpo nem cabeçalho.
import { describe, it, expect, beforeEach } from 'vitest'
import api from '../services/api'

const net = () => window.__nancyNet
const resposta = (config, status, data = {}) => ({ data, status, statusText: '', headers: {}, config })

beforeEach(() => { net().pending = {}; net().last = [] })

describe('registro de rede do vigia de abertura', () => {
  it('pedido em andamento aparece como pendente (só a rota, sem query) e some quando termina', async () => {
    let durante
    api.defaults.adapter = (config) => { durante = JSON.parse(JSON.stringify(net().pending)); return Promise.resolve(resposta(config, 200)) }
    await api.get('/transactions/summary?month=12&email=a@b.com')
    const ids = Object.keys(durante)
    expect(ids).toHaveLength(1)
    expect(durante[ids[0]].p).toBe('/transactions/summary')
    expect(JSON.stringify(net())).not.toMatch(/a@b\.com|month=12/)
    expect(net().pending).toEqual({})
    expect(net().last).toEqual([{ p: '/transactions/summary', s: 200, ms: expect.any(Number) }])
  })

  it('erro do servidor (429) fica registrado com o status e o erro continua chegando a quem chamou', async () => {
    api.defaults.adapter = (config) => Promise.reject(Object.assign(new Error('429'), { config, response: resposta(config, 429) }))
    await expect(api.get('/transactions/dashboard')).rejects.toThrow('429')
    expect(net().last.at(-1)).toMatchObject({ p: '/transactions/dashboard', s: 429 })
    expect(net().pending).toEqual({})
  })

  it('sem resposta (rede caiu / tempo esgotado) fica com status 0', async () => {
    api.defaults.adapter = (config) => Promise.reject(Object.assign(new Error('timeout'), { config, code: 'ECONNABORTED' }))
    await expect(api.get('/auth/me')).rejects.toThrow('timeout')
    expect(net().last.at(-1)).toMatchObject({ p: '/auth/me', s: 0 })
  })

  it('guarda só os 6 últimos', async () => {
    api.defaults.adapter = (config) => Promise.resolve(resposta(config, 200))
    for (let i = 0; i < 9; i++) await api.get('/r' + i)
    expect(net().last).toHaveLength(6)
    expect(net().last[0].p).toBe('/r3')
    expect(net().last[5].p).toBe('/r8')
  })
})
