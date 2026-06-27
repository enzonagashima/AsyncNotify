import http from 'node:http';
import { URL, pathToFileURL } from 'node:url';
import { createApp } from './notification-service.js';

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];

    req.on('data', (chunk) => {
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }

      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(new Error('Invalid JSON body'));
      }
    });

    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function createOpenApiSpec() {
  return {
    openapi: '3.0.3',
    info: {
      title: 'Async Notification API',
      version: '1.0.0',
      description: 'API de notificacoes assincronas com fila, retry, webhook e persistencia em disco.'
    },
    paths: {
      '/': {
        get: {
          summary: 'API overview'
        }
      },
      '/health': {
        get: {
          summary: 'Health check'
        }
      },
      '/metrics': {
        get: {
          summary: 'Delivery metrics'
        }
      },
      '/notifications': {
        get: {
          summary: 'List notifications'
        },
        post: {
          summary: 'Create notification'
        }
      },
      '/notifications/{id}': {
        get: {
          summary: 'Get notification by id'
        }
      }
    }
  };
}

function createHttpServer(app) {
  const { service } = app;
  const openApiSpec = createOpenApiSpec();

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');

    try {
      if (req.method === 'GET' && url.pathname === '/') {
        sendJson(res, 200, {
          name: 'Async Notification API',
          description: 'Public API for asynchronous notification delivery.',
          docs: '/openapi.json',
          health: '/health',
          notifications: '/notifications',
          metrics: '/metrics'
        });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/health') {
        sendJson(res, 200, { status: 'ok' });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/openapi.json') {
        sendJson(res, 200, openApiSpec);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/metrics') {
        sendJson(res, 200, service.getMetrics());
        return;
      }

      if (req.method === 'GET' && url.pathname === '/notifications') {
        const status = url.searchParams.get('status');
        sendJson(res, 200, { items: service.listNotifications({ status }) });
        return;
      }

      if (req.method === 'GET' && url.pathname.startsWith('/notifications/')) {
        const id = url.pathname.split('/')[2];
        const notification = service.getNotification(id);

        if (!notification) {
          sendJson(res, 404, { error: 'Notification not found' });
          return;
        }

        sendJson(res, 200, { notification });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/notifications') {
        const body = await readBody(req);
        const notification = service.enqueue(body);

        sendJson(res, 202, {
          message: 'Notification accepted for processing',
          notification
        });
        return;
      }

      sendJson(res, 404, { error: 'Route not found' });
    } catch (error) {
      const statusCode = error.statusCode ?? 500;
      sendJson(res, statusCode, { error: error.message });
    }
  });
}

function listen(server, port) {
  return new Promise((resolve) => {
    server.listen(port, () => {
      const address = server.address();
      resolve(address.port);
    });
  });
}

export function createServer(options = {}) {
  const app = createApp(options);
  return createHttpServer(app);
}

const isMainModule = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  const port = Number(process.env.PORT ?? 3001);
  const server = createServer();

  listen(server, port).then((resolvedPort) => {
    console.log(`Async notification service running on http://localhost:${resolvedPort}`);
  });
}
