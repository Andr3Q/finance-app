// Fachada do SDK do Sentry: reexporta SÓ o que o app usa.
// Por quê: um `import('@sentry/react')` direto leva o SDK inteiro (Replay, tracing, feedback...: ~485 kB) para o arquivo carregado
// depois da abertura, porque o import dinâmico expõe o módulo todo e o Rollup não consegue cortar o que ninguém usa.
// Reexportando nomes fixos aqui, o Rollup corta o resto. Quem importa este arquivo é só errorMonitoring.js (import dinâmico).
export { init, captureException, breadcrumbsIntegration } from '@sentry/react'
