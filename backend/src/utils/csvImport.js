'use strict'
// Importação de CSV (Extrato → "Importar CSV"). Funções puras, testáveis sem banco.
//
// Aceita dois mundos: (1) o CSV que o próprio Nancy exporta ("Data","Descrição","Categoria","Tipo","Valor (R$)", datas dd/mm/aaaa,
// vírgula decimal, valor negativo nas saídas) — a ida e volta do backup do usuário — e (2) extratos de banco, que só têm
// descrição e valor (tipo pelo sinal, data de hoje, categoria "Outros").
//
// Extratos reais vêm de todo jeito, então a leitura é tolerante ONDE isso é seguro e recusa (linha ignorada, nunca chute) onde
// adivinhar mexeria no dinheiro do usuário:
//   • codificação: UTF-8 (com ou sem BOM), UTF-16 ("Texto Unicode" do Excel) ou Windows-1252 (Excel antigo, acentos);
//   • separador: vírgula, ponto e vírgula, tabulação ou barra vertical — UM só, decidido pelo cabeçalho. (Aceitar vírgula E
//     ponto e vírgula ao mesmo tempo quebrava "-1.234,56" em duas colunas e gravava 1234 no lugar de 1234,56.);
//   • linhas de título antes do cabeçalho (dados da conta, período...) são puladas;
//   • valor numa coluna só ("Valor") ou em duas ("Crédito"/"Débito", "Entrada"/"Saída");
//   • valor com R$, sinal no começo/fim, parênteses ou sufixo D/C.

const { TextDecoder } = require('util')
const { parse } = require('csv-parse/sync')
const { CATEGORY_LABELS, VALID_CATEGORIES, MAX_AMOUNT } = require('./constants')
const { parseDateInput, partsBrasilia } = require('./helpers')

const MAX_CSV_ROWS = 500
const MAX_PREAMBLE_ROWS = 60 // quantas linhas de título antes do cabeçalho ainda aceitamos pular
const MAX_COLUMNS = 100      // extrato de verdade tem poucas colunas; uma linha de 2 MB só de vírgulas não pode travar a busca de cabeçalho
const MAX_AMOUNT_CHARS = 60 // "R$ 999.999.999,99" tem 17; folga para espaços e sufixos
const MAX_RECORD_BYTES = 64 * 1024 // uma linha de extrato tem poucas centenas de bytes; acima disso não é extrato (e custaria segundos de CPU)
const DETECT_CHARS = 64 * 1024     // a busca do cabeçalho olha só o começo do arquivo (cortado numa quebra de linha)
const DAY_MS = 24 * 60 * 60 * 1000
const DELIMITERS = [',', ';', '\t', '|']

// Erro do ARQUIVO (não do servidor): a rota devolve 400 com esta mensagem, que o usuário lê na tela.
class CsvImportError extends Error {}

// "Valor (R$)" → "valor r", "Descrição" → "descricao", "RELEASE_DATE" → "release date"
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

const cleanText = (v, max = 255) => String(v ?? '').replace(/[\x00-\x1F\x7F]/g, ' ').trim().substring(0, max)

// Nomes aceitos para cada coluna (já normalizados). A ORDEM é a prioridade: "Descrição" vale mais que "Histórico".
const ALIASES = {
  amount: ['valor', 'valor r', 'valor rs', 'valor liquido', 'valor da transacao', 'valor do lancamento', 'valor lancamento',
           'transaction net amount', 'transaction amount', 'net amount', 'amount', 'quantia', 'montante'],
  credit: ['credito', 'credito r', 'credito rs', 'entrada', 'entradas', 'entrada r', 'entradas r', 'receita', 'receitas', 'deposito', 'depositos', 'credit', 'credits'],
  debit:  ['debito', 'debito r', 'debito rs', 'saida', 'saidas', 'saida r', 'saidas r', 'despesa', 'despesas', 'saque', 'saques', 'debit', 'debits'],
  date:   ['data', 'date', 'data lancamento', 'data do lancamento', 'data de lancamento', 'data da transacao', 'data transacao',
           'data movimentacao', 'data da movimentacao', 'data mov', 'data operacao', 'data da operacao', 'data compra', 'data da compra',
           'data de compra', 'release date', 'transaction date', 'dt', 'data contabil'],
  description: ['descricao', 'description', 'historico', 'titulo', 'title', 'estabelecimento', 'descricao do lancamento', 'detalhes',
                'memo', 'nome', 'name', 'transaction type'],
  type:     ['tipo', 'type', 'natureza', 'tipo de lancamento', 'tipo lancamento', 'tipo de transacao', 'tipo transacao'],
  category: ['categoria', 'category'],
}

const INCOME_WORDS  = new Set(['entrada', 'receita', 'income', 'credito', 'credit', 'c', 'cr'])
const EXPENSE_WORDS = new Set(['saida', 'despesa', 'expense', 'debito', 'debit', 'd', 'db'])

// categoria por chave (food) ou por rótulo (Alimentação, Entrada Extra, Contas fixas...)
const CATEGORY_LOOKUP = new Map()
for (const key of VALID_CATEGORIES) { CATEGORY_LOOKUP.set(norm(key), key); CATEGORY_LOOKUP.set(norm(CATEGORY_LABELS[key]), key) }

// Linhas de saldo/total que alguns bancos põem no meio do extrato (o texto pode estar em "Histórico", "Descrição", "Lançamento"...):
// não são transações. Compara a célula INTEIRA, sem espaços ("S A L D O" do Banco do Brasil), para não pegar "Saldo FGTS da empresa".
const SALDO_CELL = /^(saldo(dodia|anterior|final|inicial|atual|disponivel|parcial)?|sdoctaapl\w*|total)$/
const isSaldoCell = (v) => SALDO_CELL.test(norm(v).replace(/ /g, ''))

// ── Colunas ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
// entries = [{ key, n }] — o cabeçalho original e o normalizado, calculado UMA vez por coluna (a busca roda por alias × coluna).
function findKey(entries, aliases, exclude = []) {
  for (const alias of aliases) {
    const hit = entries.find(e => e.n === alias && !exclude.includes(e.key))
    if (hit) return hit.key
  }
  return undefined
}

// Fatura com mais de uma coluna "Valor ...": nunca a do saldo, nunca a em dólar/euro (e a cotação não é valor); entre as que sobram, a em reais.
const FOREIGN_OR_SALDO = /\b(saldo|us|usd|dolar|dollar|eur|euro|cotacao)\b/
function valorColumn(entries) {
  const cands = entries.filter(e => /^valor\b/.test(e.n) && !FOREIGN_OR_SALDO.test(e.n))
  return (cands.find(e => /\b(r|rs|reais)\b/.test(e.n)) ?? cands[0])?.key
}

/** Qual cabeçalho do arquivo é cada coisa. Devolve a chave ORIGINAL (do jeito que está no arquivo) ou undefined. */
function resolveColumns(keys) {
  const entries = keys.slice(0, MAX_COLUMNS).map(key => ({ key, n: norm(key) }))
  const credit = findKey(entries, ALIASES.credit)
  const debit  = findKey(entries, ALIASES.debit)
  let amount = findKey(entries, ALIASES.amount) ?? valorColumn(entries) // "Valor da operação", "Valor (em R$)"...
  // "Lançamento" só é o valor quando não há nada melhor (no Itaú ele é a DESCRIÇÃO, e o valor vem em "Valor (R$)")
  if (amount === undefined && credit === undefined && debit === undefined) amount = findKey(entries, ['lancamento'])
  const date = findKey(entries, ALIASES.date) ?? entries.find(e => /^(data|date)\b/.test(e.n))?.key
  const used = [amount, credit, debit, date]
  const description = findKey(entries, ALIASES.description, used) ?? findKey(entries, ['lancamento'], used)
  const type     = findKey(entries, ALIASES.type, [...used, description])
  const category = findKey(entries, ALIASES.category, [...used, description, type])
  return { amount, credit, debit, date, description, type, category }
}

const hasMoney = (c) => c.amount !== undefined || c.credit !== undefined || c.debit !== undefined

// Fatura de cartão do Nubank: "date,category,title,amount". Lá a COMPRA é positiva (o contrário de um extrato de conta);
// pagamento da fatura e estorno vêm negativos. Só vale para esse cabeçalho exato de 4 colunas, nessa ordem (cabeçalho montado pelo
// usuário, em outra ordem, segue a regra normal do sinal).
function isCardStatement(keys) {
  return keys.length === 4 && keys.map(norm).join(',') === 'date,category,title,amount'
}

// ── Valor ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// "1.234,56", "1234.56", "-45,90", "R$ 1.800,00", "(45,90)", "45,90-", "45,90 D" → número com sinal. Qualquer outra coisa → NaN
// (a linha é ignorada: nada de adivinhar valor).
function parseCsvAmount(raw) {
  const text = String(raw ?? '')
  if (text.length > MAX_AMOUNT_CHARS) return NaN // nenhum valor real tem isso; e as regex abaixo ficam limitadas a um tamanho seguro
  let s = text.replace(/[\u2212\u2013\u2014]/g, '-').replace(/R\$/gi, '').replace(/\s+/g, '')
  let sign = 1
  let m
  if ((m = /^\((.*)\)$/.exec(s))) { sign = -1; s = m[1] }
  if (s.startsWith('-')) { sign = -sign; s = s.slice(1) } else if (s.startsWith('+')) s = s.slice(1)
  if (s.endsWith('-')) { sign = -sign; s = s.slice(0, -1) }
  if ((m = /^([\d.,]+)(DB|CR|D|C)$/i.exec(s))) { // saldo/valor com "D" (débito) ou "C" (crédito) no fim
    if (/^d/i.test(m[2])) sign = -sign
    s = m[1]
  }
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return NaN

  const lastComma = s.lastIndexOf(',')
  const lastDot   = s.lastIndexOf('.')
  let t = s
  if (lastComma === -1 && lastDot === -1) {
    // só dígitos
  } else if (lastComma > lastDot) {
    // ',' é o separador mais à direita → decimal pt-BR ("1.234,56"), '.' = milhar. Várias vírgulas e nenhum ponto
    // ("1,234,567") = milhar no estilo americano.
    t = (lastDot === -1 && s.indexOf(',') !== lastComma) ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.')
  } else {
    // '.' é o separador mais à direita (ou único). 3 dígitos após ele = milhar pt-BR sem decimais ("1.234" → 1234), a menos que
    // seja "0.123"; qualquer outra contagem = decimal ("1234.56").
    const digitsAfter = s.length - lastDot - 1
    const intPart = s.slice(0, lastDot).replace(/[.,]/g, '')
    t = (digitsAfter === 3 && intPart !== '0') ? s.replace(/[.,]/g, '') : s.replace(/,/g, '')
  }
  if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return NaN // sobrou mais de um ponto ou lixo
  const n = Number(t)
  return Number.isFinite(n) ? sign * n : NaN
}

// "25/10/2026", "25/10/26", "25-10-2026", "25.10.2026", "2026-10-25", com hora depois ou não → Date (meia-noite de Brasília) ou null.
// Vazio → undefined (usa hoje).
function parseCsvDate(raw, now = new Date()) {
  const s = String(raw ?? '').trim()
  if (!s) return undefined
  let iso = null
  let m = /^(\d{4})[-/](\d{2})[-/](\d{2})(?:[T ,].*)?$/.exec(s)
  if (m) iso = `${m[1]}-${m[2]}-${m[3]}`
  else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:[T ,].*)?$/.exec(s))) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3]
    iso = `${year}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  }
  if (!iso) return null
  const date = parseDateInput(iso)
  if (!date) return null
  // sanidade: nada de 1900 nem de data distante no futuro (erro de digitação) — até amanhã, por causa do fuso
  if (date.getUTCFullYear() < 2000 || date.getTime() > now.getTime() + DAY_MS) return null
  return date
}

const typeFrom = (raw) => {
  const w = norm(raw)
  return INCOME_WORDS.has(w) ? 'income' : EXPENSE_WORDS.has(w) ? 'expense' : null
}

// ── Leitura do arquivo ───────────────────────────────────────────────────────────────────────────────────────────────────
const NOT_CSV = 'O arquivo não parece ser um CSV. Exporte o extrato em CSV (texto) e tente de novo.'

/** Bytes → texto. UTF-8 (com/sem BOM), UTF-16 (com BOM) ou, se não for UTF-8 válido, Windows-1252 (Excel antigo). */
function decodeCsvBuffer(buf) {
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) return buf.subarray(2).toString('utf16le')
  if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) {
    const swapped = Buffer.from(buf.subarray(2, 2 + ((buf.length - 2) & ~1)))
    return swapped.swap16().toString('utf16le')
  }
  if (buf.includes(0)) throw new CsvImportError(NOT_CSV) // byte nulo: é imagem/PDF/planilha binária, não texto
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    try { text = new TextDecoder('windows-1252').decode(buf) } catch { text = buf.toString('latin1') }
  }
  return text.replace(/^\uFEFF/, '')
}

const rowsOf = (text, delimiter, to) => parse(text, {
  delimiter, columns: false, skip_empty_lines: true, relax_column_count: true, relax_quotes: true, max_record_size: MAX_RECORD_BYTES,
  ...(to ? { to } : {}),
})

// 2 = linha de cabeçalho de verdade (tem valor E data, descrição, tipo ou categoria); 1 = só valor (ex.: resumo "Entradas;Saídas;Saldo"
// no topo do arquivo, que só serve se não houver nada melhor); 0 = não é cabeçalho.
function headerScore(cells) {
  const c = resolveColumns(cells.slice(0, MAX_COLUMNS).map(x => String(x ?? '')))
  if (!hasMoney(c)) return 0
  return (c.date !== undefined || c.description !== undefined || c.type !== undefined || c.category !== undefined) ? 2 : 1
}

const filled = (row) => row.filter(c => String(c ?? '').trim())

// Procura, em cada separador possível, a linha de cabeçalho dentro das primeiras linhas. Vence o separador que dá mais colunas.
function locateHeader(fullText) {
  let text = fullText.slice(0, DETECT_CHARS)
  if (fullText.length > DETECT_CHARS && text.lastIndexOf('\n') > 0) text = text.slice(0, text.lastIndexOf('\n'))
  let best = null
  let guess = [] // para a mensagem de erro: a linha com mais colunas (provável cabeçalho) do melhor separador
  for (const delimiter of DELIMITERS) {
    let rows
    try { rows = rowsOf(text, delimiter, MAX_PREAMBLE_ROWS + 1) } catch { continue }
    const head = rows.slice(0, MAX_PREAMBLE_ROWS)
    let index = head.findIndex(r => headerScore(r) === 2)
    if (index === -1) index = head.findIndex(r => headerScore(r) === 1)
    if (index !== -1) {
      const width = filled(head[index]).length
      if (!best || width > best.width) best = { delimiter, index, width }
    }
    // Só linha com cara de cabeçalho (rótulos curtos, sem número): linha de título pode ter nome, CPF ou conta, que não voltam na mensagem.
    for (const r of head) {
      const f = filled(r)
      if (f.length >= 2 && f.length > guess.length && f.every(c => String(c).length <= 40 && !/\d/.test(c))) guess = f
    }
  }
  return { best, guess }
}

const noAmountMessage = (guess) => {
  const cols = guess.slice(0, 8).map(c => cleanText(c, 30)).filter(Boolean)
  const lidas = cols.length > 1 ? ` (colunas lidas: ${cols.join(', ')})` : ''
  return `Não encontrei a coluna de valor no arquivo${lidas}. Use o CSV exportado pelo Nancy ou um extrato cujo cabeçalho tenha uma coluna "Valor" (ou "Crédito" e "Débito").`
}

/**
 * Bytes do arquivo → { records, headers, malformed }. records = uma linha por transação, com os cabeçalhos do arquivo como chave;
 * malformed = quantas linhas foram deixadas de fora por terem células a mais.
 * Lança CsvImportError (mensagem para o usuário) quando o arquivo não serve.
 */
function readCsv(buffer) {
  const text = decodeCsvBuffer(buffer)
  if (!text.trim()) throw new CsvImportError('O arquivo está vazio.')

  const { best, guess } = locateHeader(text)
  if (!best) throw new CsvImportError(noAmountMessage(guess))

  let rows
  // +2: um registro além do limite basta para a checagem de "linhas demais" abaixo; o resto do arquivo nem precisa ser lido
  try { rows = rowsOf(text, best.delimiter, best.index + MAX_CSV_ROWS + 2) } catch { throw new CsvImportError('Erro ao processar o arquivo CSV.') }

  // Nome de cada coluna; cabeçalho repetido ou vazio: vale o primeiro.
  const names = []
  const seen = new Set()
  rows[best.index].slice(0, MAX_COLUMNS).forEach((cell, i) => {
    const name = cleanText(cell, 80)
    if (name && !seen.has(name)) { seen.add(name); names[i] = name }
  })
  const dataRows = rows.slice(best.index + 1)
  if (dataRows.length > MAX_CSV_ROWS) throw new CsvImportError(`O arquivo CSV deve ter no máximo ${MAX_CSV_ROWS} transações.`)

  // Linha com texto ALÉM da largura do cabeçalho: o separador também aparece dentro de um campo sem aspas (ex.: "-1.234,56" num arquivo
  // separado por vírgula virava "-1.234" e "56"). Não dá para saber o valor certo: a linha é ignorada e contada, nunca gravada pela metade.
  const width = rows[best.index].length
  let malformed = 0
  const records = []
  for (const row of dataRows) {
    if (filled(row.slice(width)).length > 0) { malformed++; continue }
    const rec = {}
    names.forEach((name, i) => { if (name) rec[name] = row[i] ?? '' })
    records.push(rec)
  }
  return { records, headers: names.filter(Boolean), malformed }
}

// ── Linhas para gravar ───────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * @param {Array<object>} records  uma linha por transação (chaves = cabeçalhos do arquivo; ver readCsv)
 * @param {object} o  { now, limit, headers }  limit = quantas ainda cabem no plano (null = sem limite);
 *                    headers = cabeçalhos do arquivo (só importa quando não há nenhuma linha)
 * @returns {{ rows: object[], skipped: number, hasAmountColumn: boolean, leftOut: number, cardCredits: number, allPositive: boolean }}
 *   leftOut = linhas que nem foram lidas porque o limite do plano acabou; cardCredits = pagamentos/estornos de fatura de cartão;
 *   allPositive = nenhuma saída no arquivo (sem coluna de tipo): suspeito de gastos positivos virando entrada
 */
function buildImportRows(records, { now = new Date(), limit = null, headers } = {}) {
  const rows = []
  let skipped = 0
  let leftOut = 0
  let cardCredits = 0
  const keys = headers || (records.length > 0 ? Object.keys(records[0]) : [])
  const col = resolveColumns(keys)
  const hasAmountColumn = hasMoney(col)
  const card = isCardStatement(keys)
  const get = (record, key) => (key === undefined ? undefined : record[key])
  // Crédito/Débito em colunas separadas: célula vazia = 0; célula com lixo = NaN (a linha é ignorada).
  const cell = (raw) => (String(raw ?? '').trim() === '' ? 0 : Math.abs(parseCsvAmount(raw)))

  for (let i = 0; i < records.length; i++) {
    if (limit !== null && rows.length >= limit) { leftOut = records.length - i; break }
    const record = records[i]

    let amount
    if (col.amount !== undefined) amount = parseCsvAmount(get(record, col.amount) ?? '0')
    else amount = cell(get(record, col.credit)) - cell(get(record, col.debit))
    if (card && amount < 0) { cardCredits++; continue } // pagamento da fatura/estorno: não é gasto nem entrada
    if (card) amount = -amount // compra positiva = saída
    const cents = Math.round(Math.abs(amount) * 100)
    if (isNaN(amount) || cents === 0 || cents / 100 > MAX_AMOUNT) { skipped++; continue }

    const date = parseCsvDate(get(record, col.date), now)
    if (date === null) { skipped++; continue } // coluna de data presente mas inválida: não chuta "hoje"
    const when = date || now

    const description = cleanText(get(record, col.description))
    if (Object.values(record).some(isSaldoCell)) { skipped++; continue }

    // O tipo da coluna "Tipo" vale mais que o sinal (valor positivo + "Saída" é uma saída); sem a coluna, o sinal decide.
    const type = typeFrom(get(record, col.type)) || (amount > 0 ? 'income' : 'expense')
    const mapped = CATEGORY_LOOKUP.get(norm(get(record, col.category)))
    const category = type === 'income' ? 'income' : (mapped && mapped !== 'income' ? mapped : 'other')

    const { month, year } = partsBrasilia(when)
    rows.push({ description: description || 'Importação', amount: cents / 100, type, category, date: when, month, year })
  }
  // Sem coluna de tipo, o sinal decide. Se TODAS as linhas vieram positivas (vira "entrada"), pode ser fatura de cartão/lista de gastos
  // em que a compra é positiva: a resposta avisa em vez de deixar o usuário descobrir no saldo.
  const allPositive = col.type === undefined && col.amount !== undefined && !card && rows.length >= 2 && rows.every(r => r.type === 'income')
  return { rows, skipped, hasAmountColumn, leftOut, cardCredits, allPositive }
}

module.exports = { buildImportRows, readCsv, decodeCsvBuffer, parseCsvAmount, parseCsvDate, CsvImportError, MAX_CSV_ROWS }
