'use strict'
const { buildImportRows, parseCsvAmount, parseCsvDate, readCsv, decodeCsvBuffer, CsvImportError } = require('../src/utils/csvImport')

const NOW = new Date('2026-10-23T15:00:00Z')

describe('parseCsvAmount', () => {
  test.each([
    ['1234.56', 1234.56], ['1.234,56', 1234.56], ['1.234', 1234], ['-280,00', -280], ['R$ 1.800,00', 1800], ['12', 12], ['-0,5', -0.5],
  ])('%s → %s', (raw, expected) => expect(parseCsvAmount(raw)).toBe(expected))
  test('lixo vira NaN (a linha é ignorada)', () => expect(parseCsvAmount('abc')).toBeNaN())

  // Sinal e formato de extratos de banco: errar o sinal vira entrada no lugar de saída (dinheiro).
  test.each([
    ['12,00-', -12], ['(12,00)', -12], ['12,00 D', -12], ['12,00DB', -12], ['12,00 C', 12], ['12,00 CR', 12], ['+12,00', 12],
    ['R$ -12,00', -12], ['-R$ 12,00', -12], ['−45,90', -45.9], ['1,234.56', 1234.56], ['1.234.567,89', 1234567.89], ['1,234,567', 1234567],
    ['0.125', 0.125], ['1\u00A0234,50', 1234.5], ['  7,5 ', 7.5],
  ])('%s → %s', (raw, expected) => expect(parseCsvAmount(raw)).toBe(expected))
  // Achado da revisão: uma regex de valor era quadrática — 40 mil dígitos + "x" levavam ~6 s (e 65 mil, ~15 s POR CÉLULA), parando o
  // servidor inteiro (Node tem uma linha só) com um único arquivo de 2 MB. Valor tem no máximo 60 caracteres.
  test('célula enorme de "dígitos + lixo" é recusada na hora (nada de travar o servidor)', () => {
    const t0 = Date.now()
    for (const lixo of ['1'.repeat(65000) + 'x', '1'.repeat(65000) + '.1.1', '1,'.repeat(30000) + 'x', '1'.repeat(65000)]) expect(parseCsvAmount(lixo)).toBeNaN()
    expect(Date.now() - t0).toBeLessThan(500)
    expect(parseCsvAmount('999.999.999,99')).toBe(999999999.99) // o maior valor aceito continua passando
  })
  test.each(['', '12abc', 'R$', '1.2.3', '--5', '12,00 (pendente)', '1e3'])('"%s" vira NaN (nada de chutar valor)', (raw) => expect(parseCsvAmount(raw)).toBeNaN())
})

describe('parseCsvDate', () => {
  const ymd = (d) => d.toISOString().slice(0, 10)
  test('dd/mm/aaaa, dd/mm/aa, dd-mm-aaaa e ISO viram meia-noite de Brasília (03:00 UTC), no dia certo', () => {
    for (const raw of ['25/01/2026', '25/01/26', '25-01-2026', '2026-01-25', '2026-01-25T10:00:00']) {
      const d = parseCsvDate(raw, NOW)
      expect(ymd(d)).toBe('2026-01-25')
      expect(d.getUTCHours()).toBe(3)
    }
  })
  test('data com hora depois (extratos de app) vale o dia; ano na frente com barra também', () => {
    for (const raw of ['25/01/2026 14:32', '25/01/2026 14:32:10', '25/01/2026, 14:32', '2026/01/25', '25.01.2026']) expect(ymd(parseCsvDate(raw, NOW))).toBe('2026-01-25')
  })
  test('vazio → undefined (usa hoje); inválido, inexistente, antigo demais ou futuro distante → null', () => {
    expect(parseCsvDate('', NOW)).toBeUndefined()
    expect(parseCsvDate(undefined, NOW)).toBeUndefined()
    for (const raw of ['31/02/2026', 'ontem', '99/99/9999', '01/01/1999', '2030-01-01']) expect(parseCsvDate(raw, NOW)).toBeNull()
  })
  test('até amanhã vale (diferença de fuso), depois não', () => {
    expect(parseCsvDate('24/10/2026', NOW)).toBeInstanceOf(Date)
    expect(parseCsvDate('26/10/2026', NOW)).toBeNull()
  })
})

describe('buildImportRows', () => {
  const rec = (o) => ({ ...o })
  test('o CSV que o próprio app exporta volta inteiro: data, tipo, categoria por rótulo e valor com sinal', () => {
    const { rows, skipped, hasAmountColumn } = buildImportRows([
      rec({ 'Data': '10/01/2026', 'Descrição': 'Dividendos', 'Categoria': 'Entrada Extra', 'Tipo': 'Entrada', 'Valor (R$)': '1800,00' }),
      rec({ 'Data': '12/01/2026', 'Descrição': 'Conta de luz', 'Categoria': 'Contas fixas', 'Tipo': 'Saída', 'Valor (R$)': '-380,00' }),
      rec({ 'Data': '15/01/2026', 'Descrição': 'Almoço', 'Categoria': 'Alimentação', 'Tipo': 'Saída', 'Valor (R$)': '-45,90' }),
    ], { now: NOW })
    expect(hasAmountColumn).toBe(true)
    expect(skipped).toBe(0)
    expect(rows.map(r => [r.description, r.amount, r.type, r.category, r.month, r.year])).toEqual([
      ['Dividendos', 1800, 'income', 'income', 1, 2026],
      ['Conta de luz', 380, 'expense', 'fixed', 1, 2026],
      ['Almoço', 45.9, 'expense', 'food', 1, 2026],
    ])
    expect(rows[0].date.toISOString()).toBe('2026-01-10T03:00:00.000Z')
  })

  test('a coluna Tipo vale mais que o sinal (valor positivo + "expense" é uma saída)', () => {
    const { rows } = buildImportRows([rec({ description: 'Café', amount: '12.34', type: 'expense' })], { now: NOW })
    expect(rows[0]).toMatchObject({ type: 'expense', amount: 12.34 })
  })

  test('sem coluna de tipo, o sinal decide; sem data, usa hoje; categoria desconhecida vira "other"', () => {
    const { rows } = buildImportRows([rec({ Historico: 'PIX recebido', Valor: '100,00', Categoria: 'xyz' }), rec({ Historico: 'Mercado', Valor: '-50,00', Categoria: 'xyz' })], { now: NOW })
    expect(rows.map(r => [r.type, r.category])).toEqual([['income', 'income'], ['expense', 'other']])
    expect(rows[0].month).toBe(10); expect(rows[0].year).toBe(2026)
    expect(rows[0].date).toBe(NOW)
  })

  test('cabeçalhos de extratos de banco (Histórico, Detalhes, Lançamento...) continuam valendo', () => {
    const a = buildImportRows([rec({ 'HISTÓRICO': 'Compra', 'VALOR': '-10,00' })], { now: NOW }).rows[0]
    const b = buildImportRows([rec({ 'Detalhes': 'Tarifa', 'Lançamento': '-3,50' })], { now: NOW }).rows[0]
    expect([a.description, a.amount, b.description, b.amount]).toEqual(['Compra', 10, 'Tarifa', 3.5])
  })

  test('linha com valor inválido ou zero, ou com data presente mas inválida, é ignorada e contada', () => {
    const { rows, skipped } = buildImportRows([
      rec({ description: 'ok', amount: '10', date: '10/01/2026' }),
      rec({ description: 'zero', amount: '0' }),
      rec({ description: 'texto', amount: 'abc' }),
      rec({ description: 'data ruim', amount: '10', date: '31/02/2026' }),
      rec({ description: 'futuro', amount: '10', date: '01/01/2030' }),
    ], { now: NOW })
    expect(rows.map(r => r.description)).toEqual(['ok'])
    expect(skipped).toBe(4)
  })

  test('respeita o limite do plano (para de importar quando acaba o espaço)', () => {
    const records = Array.from({ length: 5 }, (_, i) => rec({ description: `l${i}`, amount: '1' }))
    expect(buildImportRows(records, { now: NOW, limit: 2 }).rows).toHaveLength(2)
  })

  test('sem coluna de valor: hasAmountColumn=false (a rota responde 400 explicando)', () => {
    expect(buildImportRows([rec({ foo: 'x', bar: 'y' })], { now: NOW }).hasAmountColumn).toBe(false)
  })

  test('descrição vazia vira "Importação"; texto de controle é limpo e limitado a 255', () => {
    const { rows } = buildImportRows([rec({ description: '', amount: '5' }), rec({ description: `a\u0000b\n${'x'.repeat(300)}`, amount: '5' })], { now: NOW })
    expect(rows[0].description).toBe('Importação')
    expect(rows[1].description.length).toBeLessThanOrEqual(255)
    expect(rows[1].description).not.toMatch(/[\x00-\x1F]/)
  })
})


// ══════════════════════════════════════════════════════════
// decodeCsvBuffer / readCsv — o arquivo como chega do banco
// ══════════════════════════════════════════════════════════
describe('decodeCsvBuffer', () => {
  test('UTF-8 com BOM: o BOM sai e os acentos ficam', () => {
    expect(decodeCsvBuffer(Buffer.from('\uFEFFDescrição;Valor', 'utf8'))).toBe('Descrição;Valor')
  })
  test('Windows-1252 (Excel antigo): não é UTF-8 válido, então os acentos vêm pelo Windows-1252, não como lixo', () => {
    expect(decodeCsvBuffer(Buffer.from('Descrição;São José', 'latin1'))).toBe('Descrição;São José')
  })
  test('UTF-16 (Texto Unicode do Excel), little e big endian', () => {
    const le = Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from('Descrição\tValor', 'utf16le')])
    const be = Buffer.from(le.subarray(2)).swap16()
    expect(decodeCsvBuffer(le)).toBe('Descrição\tValor')
    expect(decodeCsvBuffer(Buffer.concat([Buffer.from([0xFE, 0xFF]), be]))).toBe('Descrição\tValor')
  })
  test('binário (byte nulo sem BOM de UTF-16, como PDF/XLSX/imagem) é recusado com mensagem clara', () => {
    expect(() => decodeCsvBuffer(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]))).toThrow(CsvImportError)
    expect(() => decodeCsvBuffer(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]))).toThrow(/não parece ser um CSV/)
  })
})

describe('readCsv + buildImportRows — extratos reais', () => {
  const NOW2 = new Date('2026-12-11T15:00:00Z')
  const importar = (conteudo, opts = {}) => {
    const csv = readCsv(Buffer.isBuffer(conteudo) ? conteudo : Buffer.from(conteudo, 'utf8'))
    return buildImportRows(csv.records, { now: NOW2, headers: csv.headers, ...opts })
  }
  const resumo = (rows) => rows.map(r => [r.type, r.amount, r.description])

  // Regressão do pior caso: o separador era "vírgula OU ponto e vírgula" ao mesmo tempo, então "-1.234,56" (sem aspas, como o
  // Excel brasileiro grava) virava duas colunas e o valor gravado era 1234 (ou 25 para "-25,50"), sem erro nenhum.
  test('ponto e vírgula com vírgula decimal SEM aspas: o valor sai inteiro (antes: -1.234,56 virava 1234 e -25,50 virava 25)', () => {
    const { rows } = importar('Data;Descrição;Valor\n10/12/2026;Mercado;-1.234,56\n11/12/2026;Padaria;-25,50\n12/12/2026;Salário;3.000,00\n')
    expect(resumo(rows)).toEqual([['expense', 1234.56, 'Mercado'], ['expense', 25.5, 'Padaria'], ['income', 3000, 'Salário']])
  })

  test('o separador é decidido pelo arquivo: vírgula, ponto e vírgula, tabulação e barra vertical dão o mesmo resultado', () => {
    for (const d of [',', ';', '\t', '|']) {
      const valor = d === ',' ? '"-12,50"' : '-12,50'
      const { rows } = importar(['Data', 'Descrição', 'Valor'].join(d) + '\n' + ['10/12/2026', 'Café', valor].join(d) + '\n')
      expect(resumo(rows)).toEqual([['expense', 12.5, 'Café']])
    }
  })

  test('linhas de título antes do cabeçalho (dados da conta, período) são puladas', () => {
    const { rows, hasAmountColumn } = importar('Extrato Conta Corrente\nConta;12345-6\nPeríodo;01/12/2026 a 10/12/2026\n\nData Lançamento;Histórico;Descrição;Valor;Saldo\n10/12/2026;PIX;Mercado;-45,90;1000,00\n')
    expect(hasAmountColumn).toBe(true)
    expect(resumo(rows)).toEqual([['expense', 45.9, 'Mercado']]) // "Descrição" vale mais que "Histórico"
    expect(rows[0].date.toISOString()).toBe('2026-12-10T03:00:00.000Z')
  })

  test('Crédito e Débito em colunas separadas (Bradesco): crédito é entrada, débito é saída, saldo e total não viram transação', () => {
    const { rows, skipped } = importar('Extrato de: Ag: 1234 | Conta: 99999\n\nData;Histórico;Docto.;Crédito (R$);Débito (R$);Saldo (R$)\n09/12/2026;SALDO ANTERIOR;;;;1000,00\n10/12/2026;PIX RECEBIDO;1;500,00;;1500,00\n11/12/2026;COMPRA;2;;45,90;1454,10\n12/12/2026;ESTORNO;3;;-10,00;1464,10\nTotal;;;500,00;55,90;\n')
    expect(resumo(rows)).toEqual([['income', 500, 'PIX RECEBIDO'], ['expense', 45.9, 'COMPRA'], ['expense', 10, 'ESTORNO']])
    expect(skipped).toBe(2) // SALDO ANTERIOR e Total
  })

  test('linha de saldo COM data e valor (SALDO DO DIA, SALDO ANTERIOR, Total) não vira transação — senão o saldo da conta entra como receita', () => {
    const { rows, skipped } = importar('Data;Histórico;Valor\n09/12/2026;SALDO ANTERIOR;1.000,00\n10/12/2026;COMPRA;-45,90\n10/12/2026;SALDO DO DIA;954,10\n11/12/2026;Saldo;954,10\n11/12/2026;Saldo FGTS da empresa;10,00\n')
    expect(resumo(rows)).toEqual([['expense', 45.9, 'COMPRA'], ['income', 10, 'Saldo FGTS da empresa']]) // só a descrição inteira "saldo..." é recusada
    expect(skipped).toBe(3)
  })

  // ── achados da segunda opinião (revisor) ──
  test('resumo no topo do arquivo ("Entradas;Saídas;Saldo") não é o cabeçalho: vale a linha que tem data/descrição', () => {
    const { rows } = importar('INITIAL_BALANCE;CREDITS;DEBITS;FINAL_BALANCE\n1.234,56;2.000,00;500,00;2.734,56\n\nRELEASE_DATE;TRANSACTION_TYPE;REFERENCE_ID;TRANSACTION_NET_AMOUNT\n10-12-2026;Pagamento;1;-12,50\n')
    expect(resumo(rows)).toEqual([['expense', 12.5, 'Pagamento']]) // antes: uma ENTRADA falsa de R$ 1.500 "Importação" e as transações de verdade perdidas
  })

  test('fatura com "Valor (em US$)" antes de "Valor (em R$)": vale a coluna em reais (antes: dólar gravado como real, e como entrada)', () => {
    const { rows } = importar('Data de compra;Descrição;Valor (em US$);Cotação (em R$);Valor (em R$)\n10/12/2026;Loja;0,00;0,00;-45,90\n11/12/2026;Loja EUA;-10,00;5,50;-55,00\n')
    expect(resumo(rows)).toEqual([['expense', 45.9, 'Loja'], ['expense', 55, 'Loja EUA']])
    // duas colunas "Valor ..." que não são dólar: a que diz reais vale (e a ordem das colunas não decide)
    const duas = importar('Data;Descrição;Valor original;Valor (em R$)\n10/12/2026;Loja;-100,00;-45,90\n')
    expect(resumo(duas.rows)).toEqual([['expense', 45.9, 'Loja']])
    // só em dólar (nenhuma coluna em reais): não chuta — sem coluna de valor
    expect(() => readCsv(Buffer.from('Data;Descrição;Valor (em US$)\n10/12/2026;Loja;10,00\n'))).toThrow(/coluna de valor/)
  })

  test('saldo escrito em OUTRA coluna que não a da descrição, "S A L D O" e "SDO CTA/APL" também não viram transação', () => {
    const a = importar('Data Lançamento;Histórico;Descrição;Valor;Saldo\n09/12/2026;SALDO ANTERIOR;;1.000,00;\n10/12/2026;PIX;Mercado;-45,90;954,10\n')
    expect(resumo(a.rows)).toEqual([['expense', 45.9, 'Mercado']])
    const bb = importar('Data;Histórico;Valor\n09/12/2026;S A L D O;1.000,00\n10/12/2026;SDO CTA/APL AUTOMATICA;50,00\n10/12/2026;COMPRA;-45,90\n')
    expect(resumo(bb.rows)).toEqual([['expense', 45.9, 'COMPRA']])
    expect(bb.skipped).toBe(2)
  })

  test('arquivo separado por vírgula com "-1.234,56" sem aspas: a linha é ignorada e contada, nunca gravada como 1234', () => {
    const csv = readCsv(Buffer.from('Data,Descrição,Valor\n10/12/2026,Padaria,-1.234,56\n10/12/2026,Café,-5.00\n10/12/2026,Linha com sobra no fim,-3.00,\n'))
    expect(csv.malformed).toBe(1) // a vírgula vazia no fim da linha (sobra vazia) não conta
    const { rows } = buildImportRows(csv.records, { now: NOW2, headers: csv.headers })
    expect(resumo(rows)).toEqual([['expense', 5, 'Café'], ['expense', 3, 'Linha com sobra no fim']])
  })

  test('a mensagem de erro não devolve nome/CPF/conta de linha de título do arquivo, só rótulos de coluna', () => {
    let msg
    try { readCsv(Buffer.from('Titular;João da Silva CPF 123.456.789-00\nConta;12345-6\nNome;Idade;Cidade\n')) } catch (e) { msg = e.message }
    expect(msg).toMatch(/colunas lidas: Nome, Idade, Cidade/)
    try { readCsv(Buffer.from('Titular;João da Silva CPF 123.456.789-00\nConta;12345-6\n')) } catch (e) { msg = e.message }
    expect(msg).toMatch(/coluna de valor/)
    expect(msg).not.toMatch(/João|CPF|12345/)
  })

  test('todas as linhas positivas e sem coluna de tipo: allPositive avisa (fatura de cartão/lista de gastos viram entrada); com saída, tipo ou 1 linha só, não', () => {
    expect(importar('Data;Descrição;Valor\n10/12/2026;A;10,00\n10/12/2026;B;20,00\n').allPositive).toBe(true)
    expect(importar('Data;Descrição;Valor\n10/12/2026;A;10,00\n10/12/2026;B;-20,00\n').allPositive).toBe(false)
    expect(importar('Data;Descrição;Tipo;Valor\n10/12/2026;A;Entrada;10,00\n10/12/2026;B;Entrada;20,00\n').allPositive).toBe(false)
    expect(importar('Data;Descrição;Valor\n10/12/2026;A;10,00\n').allPositive).toBe(false)
    expect(importar('date,category,title,amount\n2026-12-10,x,A,10.00\n2026-12-10,x,B,20.00\n').allPositive).toBe(false) // fatura do Nubank: positivo é compra, não entrada
  })

  test('fatura do Nubank só vale com o cabeçalho exato e na ordem (arquivo montado pelo usuário em outra ordem segue o sinal)', () => {
    const { rows } = importar('title,date,category,amount\nPadaria,2026-12-10,x,-12.90\n')
    expect(resumo(rows)).toEqual([['expense', 12.9, 'Padaria']])
  })

  test('Entrada(R$) / Saída(R$) (estilo C6) e Itaú (o "Lançamento" é a descrição, o valor está em "Valor (R$)")', () => {
    const c6 = importar('Data Lançamento,Título,Descrição,Entrada(R$),Saída(R$),Saldo do Dia(R$)\n10/12/2026,PIX,Mercado,0,45.90,100\n11/12/2026,PIX,Salário,900.00,0,1000\n')
    expect(resumo(c6.rows)).toEqual([['expense', 45.9, 'Mercado'], ['income', 900, 'Salário']])
    const itau = importar('data;lançamento;ag./origem;valor (R$);saldos (R$)\n10/12/2026;SISPAG FORNEC;0001;-300,00;\n')
    expect(resumo(itau.rows)).toEqual([['expense', 300, 'SISPAG FORNEC']])
  })

  test('Mercado Pago (cabeçalhos em inglês com sublinhado)', () => {
    const { rows } = importar('RELEASE_DATE;TRANSACTION_TYPE;REFERENCE_ID;TRANSACTION_NET_AMOUNT;PARTIAL_BALANCE\n10-12-2026;Pagamento;123;-12,50;100,00\n')
    expect(resumo(rows)).toEqual([['expense', 12.5, 'Pagamento']])
  })

  test('acentos de arquivo Windows-1252 e UTF-16 chegam certos na descrição (antes: "Importação" ou lixo)', () => {
    const latin = importar(Buffer.from('Data;Descrição;Valor\n10/12/2026;Padaria São José;-12,00\n', 'latin1'))
    expect(latin.rows[0].description).toBe('Padaria São José')
    const u16 = importar(Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from('Data\tDescrição\tValor\n10/12/2026\tMercado\t-12,00\n', 'utf16le')]))
    expect(resumo(u16.rows)).toEqual([['expense', 12, 'Mercado']])
  })

  test('sinal no fim, parênteses e D/C: a saída continua saída (antes "12,00-" e "12,00 D" entravam como ENTRADA)', () => {
    const { rows } = importar('Data;Descrição;Valor\n10/12/2026;A;"R$ -12,00"\n10/12/2026;B;12,00-\n10/12/2026;C;(12,00)\n10/12/2026;D;12,00 D\n10/12/2026;E;12,00 C\n')
    expect(rows.map(r => r.type)).toEqual(['expense', 'expense', 'expense', 'expense', 'income'])
  })

  test('valor com mais de duas casas vira centavos (duas casas decimais) e valor que arredonda para zero é ignorado', () => {
    const { rows, skipped } = importar('Data;Descrição;Valor\n10/12/2026;A;"12,345"\n10/12/2026;B;"0,004"\n')
    expect(rows.map(r => r.amount)).toEqual([12.35]) // pt-BR: "12,345" é decimal
    expect(skipped).toBe(1)
  })

  describe('fatura de cartão (date,category,title,amount): a compra é POSITIVA', () => {
    const fatura = 'date,category,title,amount\n2026-12-10,restaurante,Padaria,12.90\n2026-12-05,pagamento,Pagamento recebido,-500.00\n2026-12-06,transporte,Uber,23.40\n'
    test('compra vira saída (antes virava entrada) e a descrição vem do "title"', () => {
      expect(resumo(importar(fatura).rows)).toEqual([['expense', 12.9, 'Padaria'], ['expense', 23.4, 'Uber']])
    })
    test('pagamento da fatura/estorno (negativo) não é importado, mas é contado para a resposta avisar', () => {
      expect(importar(fatura).cardCredits).toBe(1)
    })
    test('só vale para esse cabeçalho exato de 4 colunas: extrato de conta com "amount" continua pelo sinal', () => {
      const { rows } = importar('date,title,amount,balance\n2026-12-10,Padaria,-12.90,100\n2026-12-11,Salário,900.00,1000\n')
      expect(resumo(rows)).toEqual([['expense', 12.9, 'Padaria'], ['income', 900, 'Salário']])
    })
  })

  test('limite do plano: a resposta sabe quantas linhas ficaram de fora', () => {
    const { rows, leftOut } = importar('description,amount\na,1\nb,2\nc,3\nd,4\n', { limit: 2 })
    expect(rows).toHaveLength(2)
    expect(leftOut).toBe(2)
    expect(importar('description,amount\na,1\n', { limit: 2 }).leftOut).toBe(0)
  })

  test('só o cabeçalho: sem linhas, mas a coluna de valor existe (o erro certo é "nenhuma transação", não "sem coluna de valor")', () => {
    const csv = readCsv(Buffer.from('Data;Descrição;Valor\n'))
    expect(csv.records).toEqual([])
    expect(buildImportRows(csv.records, { now: NOW2, headers: csv.headers }).hasAmountColumn).toBe(true)
  })

  test('arquivo sem coluna de valor: o erro mostra as colunas lidas, para o usuário (e o suporte) saber o que veio', () => {
    expect(() => readCsv(Buffer.from('Nome;Idade;Cidade\nAna;30;SP\n'))).toThrow(/colunas lidas: Nome, Idade, Cidade/)
    expect(() => readCsv(Buffer.from('10/12/2026;Mercado;-45,90\n'))).toThrow(/coluna de valor/) // sem cabeçalho
  })

  test('linha gigante (2 MB só de vírgulas) não trava: a leitura termina rápido e dá o erro de sempre', () => {
    const lixo = ','.repeat(2 * 1024 * 1024 - 1) + '\n'
    const t0 = Date.now()
    expect(() => readCsv(Buffer.from(lixo))).toThrow(/coluna de valor|vazio/)
    expect(() => readCsv(Buffer.from('a;'.repeat(1_000_000)))).toThrow(/coluna de valor/)
    // cabeçalho bom e DEPOIS uma linha de 2 MB: não é extrato, é recusado sem ler a linha inteira
    expect(() => readCsv(Buffer.from('Data;Valor\n' + 'a;'.repeat(1_000_000) + '\n'))).toThrow('Erro ao processar o arquivo CSV.')
    // sozinho leva ~0,6 s; com a suíte inteira em paralelo já passou de 3 s. O limite só precisa pegar travada de verdade (minutos).
    expect(Date.now() - t0).toBeLessThan(10000)
  })

  test('arquivo vazio e mais de 500 linhas viram erro claro', () => {
    expect(() => readCsv(Buffer.from('  \n'))).toThrow('O arquivo está vazio.')
    const grande = 'description,amount\n' + Array.from({ length: 501 }, (_, i) => `l${i},1`).join('\n')
    expect(() => readCsv(Buffer.from(grande))).toThrow(/no máximo 500/)
  })

  test('o cabeçalho do Nancy (BOM, aspas, CRLF) continua lendo; só o primeiro cabeçalho repetido vale', () => {
    const { rows } = importar('\uFEFF"Data","Descrição","Descrição","Valor (R$)"\r\n"10/12/2026","Primeira","Segunda","-5,00"\r\n')
    expect(resumo(rows)).toEqual([['expense', 5, 'Primeira']])
  })
})
