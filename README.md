# Async Notification API

API de notificacoes assincronas com fila em memoria, processamento em background, retry automatico e dead-letter.

## Visao geral

Esta API foi criada como um projeto de portfolio para demonstrar:

- criacao de notificacoes via HTTP
- processamento assíncrono
- tratamento de falhas temporarias com reprocessamento
- controle de falhas definitivas com dead-letter
- consulta de status e metricas

## Principais recursos

- aceita notificacoes via `POST`
- processa mensagens em segundo plano
- suporta templates reutilizaveis
- simula falhas para teste de resiliencia
- expõe metricas de execucao

## Endpoints

### `GET /health`
Retorna o estado da API.

Exemplo de resposta:

```json
{
  "status": "ok"
}
```

### `GET /metrics`
Retorna metricas do processamento.

Exemplo de resposta:

```json
{
  "enqueued": 1,
  "sent": 1,
  "failed": 0,
  "retried": 0,
  "queued": 0,
  "total": 1
}
```

### `GET /notifications`
Lista todas as notificacoes criadas.

Opcionalmente aceita filtro por status:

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

## Credenciais de exemplo

Este projeto nao usa autenticacao real. Ele foca em fluxo de notificacoes, fila e processamento.

## Valor do projeto

Este projeto mostra uma API pensada para confiabilidade operacional, com cuidado para nao perder notificacoes e para lidar com falhas de forma previsivel.
