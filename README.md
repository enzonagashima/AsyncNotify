# Async Notification API

API de notificacoes assincronas criada para ser realmente util a outros desenvolvedores.
Ela funciona como um pequeno backend para testar integracoes, receber webhooks e acompanhar
o ciclo de vida das mensagens sem perder estado em reinicios.

## O que torna o projeto util

- recebe notificacoes via HTTP
- processa em background
- entrega para webhooks reais
- persiste dados em disco
- retoma jobs pendentes apos reinicio
- expõe status, lista e metricas
- permite simular falhas e validar resiliencia

## Casos de uso

- testar uma integracao com webhook
- simular uma fila de notificacoes em ambiente local
- validar retry e tratamento de erro
- demonstrar backend assíncrono em um portfólio
- usar como base para um produto maior

## Endpoints

### `GET /`
Resumo rapido da API e links para as rotas principais.

### `GET /health`
Retorna o estado da API.

### `GET /openapi.json`
Retorna uma documentacao simples em formato OpenAPI.

### `GET /metrics`
Retorna metricas do processamento.

### `GET /notifications`
Lista todas as notificacoes criadas.

Filtragem opcional por status:

- `GET /notifications?status=pending`
- `GET /notifications?status=sent`
- `GET /notifications?status=failed`

### `GET /notifications/:id`
Retorna uma notificacao especifica pelo ID.

### `POST /notifications`
Cria uma nova notificacao para processamento.

Exemplo de corpo:

```json
{
  "channel": "email",
  "recipient": "ana@example.com",
  "template": "welcome",
  "variables": {
    "name": "Ana"
  }
}
```

Exemplo para webhook:

```json
{
  "channel": "webhook",
  "recipient": "integration@example.com",
  "template": "welcome",
  "webhookUrl": "https://your-app.example.com/webhook",
  "variables": {
    "name": "Integration Tester"
  }
}
```

Exemplo com falhas simuladas:

```json
{
  "channel": "sms",
  "recipient": "+5511999999999",
  "template": "password_reset",
  "variables": {
    "name": "Carlos",
    "resetCode": "883311"
  },
  "simulateFailures": 1,
  "maxAttempts": 3
}
```

Resposta esperada:

- status HTTP `202`
- notificacao criada com status inicial `pending`

## Status possiveis

- `pending` - aguardando processamento
- `processing` - sendo processada
- `sent` - enviada com sucesso
- `failed` - falhou apos atingir o limite de tentativas

## Templates disponiveis

- `welcome`
- `order_shipped`
- `password_reset`

## Como executar

Na pasta do projeto:

```bash
npm start
```

Por padrao a API sobe em:

```text
http://localhost:3001
```

Na primeira execucao, a API cria um arquivo de dados em:

```text
project-06-async-notifications/data/notifications-store.json
```

## Como testar

Executar a suite automatizada:

```bash
npm test
```

## Exemplo de fluxo manual

1. Envie uma notificacao com `POST /notifications`
2. Copie o `id` da resposta
3. Consulte o status com `GET /notifications/:id`
4. Veja as metricas com `GET /metrics`
5. Abra `GET /openapi.json` para ver a documentacao da API

## Valor do projeto

Este projeto mostra uma API pensada para confiabilidade operacional e utilidade real.
Ele pode servir como base para times que precisam testar integracoes, validar webhooks
ou demonstrar uma arquitetura assíncrona simples, persistente e resiliente.
