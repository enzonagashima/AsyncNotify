# AsyncNotify — API de notificações assíncronas

![Node.js](https://img.shields.io/badge/Node.js-20+-339933?logo=nodedotjs&logoColor=white)
![Dependências](https://img.shields.io/badge/depend%C3%AAncias-0-brightgreen)
![Testes](https://img.shields.io/badge/testes-node%3Atest-blue)

Serviço HTTP que recebe notificações, coloca numa fila e entrega em segundo plano, com **retry**, **dead-letter**, **entrega via webhook** e **persistência em disco**: se o processo reiniciar, os jobs pendentes voltam para a fila.

Escrito só com a biblioteca padrão do Node.js (`http`, `fs`, `crypto`, `fetch`), sem nenhuma dependência externa.

## Por que existe

- Testar integrações com webhook localmente
- Simular falhas transitórias e ver o retry acontecer
- Estudar o ciclo de vida de um job assíncrono (`pending → processing → sent | failed`)
- Servir de base para um serviço de notificações maior

## Arquitetura

```text
POST /notifications ─► validação ─► fila em memória ─► worker (pump)
                                         ▲                 │
                                         │ retry           ▼
                                         └──── falha ◄── entrega (email/sms/push simulados | webhook real)
                                                           │
                                     limite de tentativas ─┴─► failed (dead-letter)

Estado (jobs + métricas) salvo em data/notifications-store.json a cada transição.
```

## Como rodar

```bash
git clone https://github.com/enzonagashima/AsyncNotify.git
cd AsyncNotify
npm start          # http://localhost:3001
npm test           # suíte automatizada (node:test)
```

Com Docker:

```bash
docker build -t asyncnotify .
docker run -p 3001:3001 -v asyncnotify-data:/app/data asyncnotify
```

A porta pode ser trocada com a variável `PORT`.

## Endpoints

| Método | Rota                    | Descrição                                        |
| ------ | ----------------------- | ------------------------------------------------ |
| GET    | `/`                     | Resumo da API e links                            |
| GET    | `/health`               | Health check                                     |
| GET    | `/openapi.json`         | Especificação OpenAPI                            |
| GET    | `/metrics`              | Enfileiradas, enviadas, falhas, retries e fila   |
| GET    | `/notifications`        | Lista notificações (`?status=pending\|sent\|failed`) |
| GET    | `/notifications/:id`    | Detalha uma notificação                          |
| POST   | `/notifications`        | Cria uma notificação (responde `202 Accepted`)   |

### Criar notificação

```json
{
  "channel": "email",
  "recipient": "ana@example.com",
  "template": "welcome",
  "variables": { "name": "Ana" }
}
```

**Webhook** (a entrega faz um `POST` real na URL, com timeout de 2,5 s):

```json
{
  "channel": "webhook",
  "recipient": "integration@example.com",
  "template": "welcome",
  "webhookUrl": "https://seu-app.example.com/webhook",
  "variables": { "name": "Integration Tester" }
}
```

**Simulando falhas** (falha 1 vez e entrega na 2ª tentativa):

```json
{
  "channel": "sms",
  "recipient": "+5511999999999",
  "template": "password_reset",
  "variables": { "name": "Carlos", "resetCode": "883311" },
  "simulateFailures": 1,
  "maxAttempts": 3
}
```

| Campo              | Obrigatório | Descrição                                          |
| ------------------ | ----------- | -------------------------------------------------- |
| `channel`          | sim         | `email`, `sms`, `push` ou `webhook`                |
| `recipient`        | sim         | Destinatário                                       |
| `template`         | sim         | `welcome`, `order_shipped` ou `password_reset`     |
| `variables`        | não         | Valores usados no template                         |
| `webhookUrl`       | se webhook  | URL `http`/`https` de destino                      |
| `maxAttempts`      | não         | Tentativas antes do dead-letter (padrão 3)         |
| `simulateFailures` | não         | Quantas tentativas devem falhar de propósito       |

### Status

| Status       | Significado                                  |
| ------------ | -------------------------------------------- |
| `pending`    | Na fila, aguardando processamento            |
| `processing` | Sendo entregue                               |
| `sent`       | Entregue com sucesso                         |
| `failed`     | Esgotou as tentativas (dead-letter)          |

## Fluxo manual

1. `POST /notifications` e copie o `id` da resposta
2. `GET /notifications/:id` para acompanhar o status
3. `GET /metrics` para ver os contadores
4. Reinicie o servidor com um job pendente e veja ele ser retomado

## Estrutura

```text
src/
├── server.js                # Servidor HTTP e rotas
├── notification-service.js  # Fila, worker, retry, persistência
└── templates.js             # Templates de mensagem
tests/
└── notifications.test.js    # Testes de ponta a ponta
```

## Próximos passos

- Backoff exponencial entre tentativas
- Endpoint para reprocessar itens da dead-letter
- Trocar o arquivo JSON por SQLite ou Redis

---

Feito por [Enzo Hideki](https://github.com/enzonagashima).
