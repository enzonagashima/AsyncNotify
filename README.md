# Async Notification Service

Serviço de notificacoes assincronas com fila em memoria, retries e dead-letter.

## O que ele demonstra

- API para enfileirar notificacoes
- Processamento assíncrono em background
- Retry automático em falhas transitórias
- Dead-letter quando o limite de tentativas e atingido
- Templates reutilizaveis para mensagens
- Endpoint de metricas e consulta de status

## Stack

- Node.js 22
- `node:http`
- `node:test`
- `fetch` nativo

## Endpoints

- `GET /health`
- `GET /metrics`
- `GET /notifications`
- `GET /notifications/:id`
- `POST /notifications`

## Exemplo de payload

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

## Como executar

Na pasta do projeto:

```bash
npm test
```

```bash
npm start
```

## Cenarios de teste incluidos

- Aceitacao de notificacao com retorno `202`
- Processamento assíncrono ate `sent`
- Retry de falha temporaria
- Dead-letter apos exceder tentativas
- Validação de payload
