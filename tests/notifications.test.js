import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/server.js';

async function startTestServer() {
  const server = createServer({ deliveryDelayMs: 15, deadLetterLimit: 3 });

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
