import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { createServer } from '../src/server.js';

function createTempStoragePath() {
  const dir = path.join(os.tmpdir(), 'async-notification-service-tests');
  mkdirSync(dir, { recursive: true });
  return path.join(dir, `${randomUUID()}.json`);
}

async function startTestServer() {
  const server = createServer({
    deliveryDelayMs: 15,
    deadLetterLimit: 3,
    storagePath: createTempStoragePath()
  });

  const port = await new Promise((resolve) => {
    server.listen(0, () => {
      resolve(server.address().port);
    });
  });

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

async function startPersistentServer(storagePath) {
  const server = createServer({
    deliveryDelayMs: 20,
    deadLetterLimit: 3,
    storagePath
  });

  const port = await new Promise((resolve) => {
    server.listen(0, () => {
      resolve(server.address().port);
    });
  });

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

async function startWebhookReceiver() {
  const events = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];

    req.on('data', (chunk) => {
      chunks.push(chunk);
    });

    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8') || '{}';
      events.push(JSON.parse(raw));
      res.writeHead(204);
      res.end();
    });
  });

  const port = await new Promise((resolve) => {
    server.listen(0, () => {
      resolve(server.address().port);
    });
  });

  return {
    url: `http://127.0.0.1:${port}/notify`,
    events,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

async function request(baseUrl, path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    headers: {
      'content-type': 'application/json',
      ...(options.headers ?? {})
    },
    ...options
  });

  const body = await response.json();
  return { response, body };
}

async function waitForStatus(baseUrl, id, expectedStatus, timeoutMs = 1000) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    const { body } = await request(baseUrl, `/notifications/${id}`);

    if (body.notification.status === expectedStatus) {
      return body.notification;
    }

    await new Promise((resolve) => setTimeout(resolve, 20));
  }

  throw new Error(`Timed out waiting for notification ${id} to become ${expectedStatus}`);
}

test('health endpoint is available', async () => {
  const app = await startTestServer();

  try {
    const { response, body } = await request(app.baseUrl, '/health');

    assert.equal(response.status, 200);
    assert.deepEqual(body, { status: 'ok' });
  } finally {
    await app.close();
  }
});

test('notification is accepted and processed asynchronously', async () => {
  const app = await startTestServer();

  try {
    const create = await request(app.baseUrl, '/notifications', {
      method: 'POST',
      body: JSON.stringify({
        channel: 'email',
        recipient: 'ana@example.com',
        template: 'welcome',
        variables: { name: 'Ana' }
      })
    });

    assert.equal(create.response.status, 202);
    assert.equal(create.body.notification.status, 'pending');

    const done = await waitForStatus(app.baseUrl, create.body.notification.id, 'sent');

    assert.equal(done.status, 'sent');
    assert.equal(done.attempts, 1);
    assert.equal(done.rendered.subject, 'Welcome, Ana!');
  } finally {
    await app.close();
  }
});

test('notifications survive a restart through persistence', async () => {
  const storagePath = createTempStoragePath();
  const first = await startPersistentServer(storagePath);

  try {
    const create = await request(first.baseUrl, '/notifications', {
      method: 'POST',
      body: JSON.stringify({
        channel: 'email',
        recipient: 'maria@example.com',
        template: 'welcome',
        variables: { name: 'Maria' }
      })
    });

    assert.equal(create.response.status, 202);
  } finally {
    await first.close();
  }

  const second = await startPersistentServer(storagePath);

  try {
    const list = await request(second.baseUrl, '/notifications');

    assert.equal(list.response.status, 200);
    assert.equal(list.body.items.length, 1);
    assert.equal(list.body.items[0].recipient, 'maria@example.com');
  } finally {
    await second.close();
  }
});

test('webhook notifications are delivered to an external endpoint', async () => {
  const storagePath = createTempStoragePath();
  const receiver = await startWebhookReceiver();
  const app = await startPersistentServer(storagePath);

  try {
    const create = await request(app.baseUrl, '/notifications', {
      method: 'POST',
      body: JSON.stringify({
        channel: 'webhook',
        recipient: 'integration@example.com',
        template: 'welcome',
        webhookUrl: receiver.url,
        variables: { name: 'Integration Tester' }
      })
    });

    const done = await waitForStatus(app.baseUrl, create.body.notification.id, 'sent', 2000);

    assert.equal(done.channel, 'webhook');
    assert.equal(receiver.events.length, 1);
    assert.equal(receiver.events[0].notificationId, create.body.notification.id);
    assert.equal(receiver.events[0].subject, 'Welcome, Integration Tester!');
  } finally {
    await app.close();
    await receiver.close();
  }
});

test('transient failures are retried before succeeding', async () => {
  const app = await startTestServer();

  try {
    const create = await request(app.baseUrl, '/notifications', {
      method: 'POST',
      body: JSON.stringify({
        channel: 'sms',
        recipient: '+5511999999999',
        template: 'password_reset',
        variables: { name: 'Carlos', resetCode: '883311' },
        simulateFailures: 1,
        maxAttempts: 3
      })
    });

    const done = await waitForStatus(app.baseUrl, create.body.notification.id, 'sent');

    assert.equal(done.status, 'sent');
    assert.equal(done.attempts, 2);
    assert.equal(done.lastError, null);
  } finally {
    await app.close();
  }
});

test('jobs are moved to dead-letter after max attempts', async () => {
  const app = await startTestServer();

  try {
    const create = await request(app.baseUrl, '/notifications', {
      method: 'POST',
      body: JSON.stringify({
        channel: 'push',
        recipient: 'device-token-123',
        template: 'order_shipped',
        variables: { orderId: 'ORD-1001', trackingCode: 'TRK-9' },
        simulateFailures: 5,
        maxAttempts: 3
      })
    });

    const failed = await waitForStatus(app.baseUrl, create.body.notification.id, 'failed');

    assert.equal(failed.status, 'failed');
    assert.equal(failed.attempts, 3);
    assert.ok(failed.deadLetteredAt);
  } finally {
    await app.close();
  }
});

test('invalid payload is rejected', async () => {
  const app = await startTestServer();

  try {
    const { response, body } = await request(app.baseUrl, '/notifications', {
      method: 'POST',
      body: JSON.stringify({
        channel: 'email'
      })
    });

    assert.equal(response.status, 400);
    assert.equal(body.error, 'recipient is required');
  } finally {
    await app.close();
  }
});
