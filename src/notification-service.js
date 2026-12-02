import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, URL } from 'node:url';
import { listTemplates, renderTemplate } from './templates.js';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_STORAGE_PATH = path.resolve(MODULE_DIR, '..', 'data', 'notifications-store.json');
const ALLOWED_CHANNELS = new Set(['email', 'sms', 'push', 'webhook']);
const ALLOWED_STATUSES = new Set(['pending', 'processing', 'sent', 'failed']);
const RECOVERABLE_STATUSES = new Set(['pending', 'processing']);

function nowIso() {
  return new Date().toISOString();
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function cloneJob(job) {
  return {
    ...job,
    payload: { ...job.payload }
  };
}

function normalizeJob(job) {
  const copy = cloneJob(job);

  if (RECOVERABLE_STATUSES.has(copy.status)) {
    copy.status = 'pending';
    copy.updatedAt = nowIso();
    copy.lastError = copy.lastError ?? 'Recovered after restart';
  }

  return copy;
}

function validatePayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return 'Body must be a JSON object';
  }

  if (!ALLOWED_CHANNELS.has(payload.channel)) {
    return `channel must be one of: ${[...ALLOWED_CHANNELS].join(', ')}`;
  }

  if (typeof payload.recipient !== 'string' || payload.recipient.trim() === '') {
    return 'recipient is required';
  }

  if (typeof payload.template !== 'string' || payload.template.trim() === '') {
    return 'template is required';
  }

  if (!listTemplates().includes(payload.template)) {
    return `template must be one of: ${listTemplates().join(', ')}`;
  }

  if (payload.channel === 'webhook') {
    if (typeof payload.webhookUrl !== 'string' || payload.webhookUrl.trim() === '') {
      return 'webhookUrl is required when channel is webhook';
    }

    try {
      const webhookUrl = new URL(payload.webhookUrl);

      if (!['http:', 'https:'].includes(webhookUrl.protocol)) {
        return 'webhookUrl must use http or https';
      }
    } catch (error) {
      return 'webhookUrl must be a valid URL';
    }
  }

  if (payload.variables !== undefined && (typeof payload.variables !== 'object' || Array.isArray(payload.variables) || payload.variables === null)) {
    return 'variables must be an object when provided';
  }

  if (payload.maxAttempts !== undefined && (!Number.isInteger(payload.maxAttempts) || payload.maxAttempts < 1)) {
    return 'maxAttempts must be a positive integer';
  }

  if (payload.simulateFailures !== undefined && (!Number.isInteger(payload.simulateFailures) || payload.simulateFailures < 0)) {
    return 'simulateFailures must be a non-negative integer';
  }

  return null;
}

export function createNotificationService(options = {}) {
  const {
    deliveryDelayMs = 60,
    deadLetterLimit = 3,
    storagePath = DEFAULT_STORAGE_PATH,
    webhookTimeoutMs = 2500
  } = options;

  const jobs = new Map();
  const queue = [];
  const metrics = {
    enqueued: 0,
    sent: 0,
    failed: 0,
    retried: 0
  };

  let pumping = false;
  let closed = false;

  function ensureStorageDir() {
    const dir = path.dirname(storagePath);
    mkdirSync(dir, { recursive: true });
  }

  function persistState() {
    if (!storagePath) {
      return;
    }

    ensureStorageDir();

    const payload = {
      version: 1,
      jobs: Array.from(jobs.values()),
      metrics
    };

    writeFileSync(storagePath, JSON.stringify(payload, null, 2), 'utf8');
  }

  function loadState() {
    if (!storagePath) {
      return;
    }

    try {
      const raw = readFileSync(storagePath, 'utf8');
      const parsed = JSON.parse(raw);
      const persistedJobs = Array.isArray(parsed.jobs) ? parsed.jobs : [];

      for (const rawJob of persistedJobs) {
        const job = normalizeJob(rawJob);
        jobs.set(job.id, job);

        if (job.status === 'pending') {
          queue.push(job.id);
        }
      }

      if (parsed.metrics && typeof parsed.metrics === 'object') {
        metrics.enqueued = Number(parsed.metrics.enqueued ?? metrics.enqueued);
        metrics.sent = Number(parsed.metrics.sent ?? metrics.sent);
        metrics.failed = Number(parsed.metrics.failed ?? metrics.failed);
        metrics.retried = Number(parsed.metrics.retried ?? metrics.retried);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }
  }

  loadState();

  async function deliver(job) {
    job.status = 'processing';
    job.updatedAt = nowIso();
    persistState();

    try {
      await sleep(deliveryDelayMs);

      const rendered = renderTemplate(job.payload.template, job.payload.variables);
      job.rendered = rendered;
      job.attempts += 1;

      const shouldFail = job.attempts <= job.payload.simulateFailures;

      if (shouldFail) {
        throw new Error(`Transient delivery error on attempt ${job.attempts}`);
      }

      if (job.channel === 'webhook') {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), webhookTimeoutMs);

        try {
          const response = await fetch(job.payload.webhookUrl, {
            method: 'POST',
            headers: {
              'content-type': 'application/json; charset=utf-8'
            },
            body: JSON.stringify({
              notificationId: job.id,
              channel: job.channel,
              recipient: job.recipient,
              subject: rendered.subject,
              body: rendered.body,
              variables: job.payload.variables,
              createdAt: job.createdAt
            }),
            signal: controller.signal
          });

          if (!response.ok) {
            throw new Error(`Webhook responded with HTTP ${response.status}`);
          }
        } finally {
          clearTimeout(timeoutId);
        }
      }

      job.status = 'sent';
      job.deliveredAt = nowIso();
      job.updatedAt = job.deliveredAt;
      job.lastError = null;
      metrics.sent += 1;
      persistState();
    } catch (error) {
      job.lastError = error.message;

      if (job.attempts >= job.maxAttempts) {
        job.status = 'failed';
        job.updatedAt = nowIso();
        job.deadLetteredAt = nowIso();
        metrics.failed += 1;
        persistState();
        return;
      }

      job.status = 'pending';
      job.updatedAt = nowIso();
      metrics.retried += 1;
      queue.push(job.id);
      persistState();
    }
  }

  async function pump() {
    if (pumping || closed) {
      return;
    }

    pumping = true;

    try {
      while (queue.length > 0 && !closed) {
        const jobId = queue.shift();
        const job = jobs.get(jobId);

        if (!job || !ALLOWED_STATUSES.has(job.status) || job.status === 'sent' || job.status === 'failed') {
          continue;
        }

        await deliver(job);
      }
    } finally {
      pumping = false;
    }
  }

  function schedulePump() {
    queueMicrotask(() => {
      void pump();
    });
  }

  function enqueue(payload) {
    const error = validatePayload(payload);

    if (error) {
      const validationError = new Error(error);
      validationError.statusCode = 400;
      throw validationError;
    }

    const job = {
      id: randomUUID(),
      channel: payload.channel,
      recipient: payload.recipient,
      maxAttempts: payload.maxAttempts ?? deadLetterLimit,
      payload: {
        channel: payload.channel,
        recipient: payload.recipient,
        template: payload.template,
        variables: payload.variables ?? {},
        webhookUrl: payload.webhookUrl ?? null,
        maxAttempts: payload.maxAttempts ?? deadLetterLimit,
        simulateFailures: payload.simulateFailures ?? 0
      },
      status: 'pending',
      attempts: 0,
      lastError: null,
      rendered: null,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      deliveredAt: null,
      deadLetteredAt: null
    };

    jobs.set(job.id, job);
    queue.push(job.id);
    metrics.enqueued += 1;
    persistState();
    schedulePump();

    return cloneJob(job);
  }

  function getNotification(id) {
    const job = jobs.get(id);
    return job ? cloneJob(job) : null;
  }

  function listNotifications(filter = {}) {
    return Array.from(jobs.values())
      .filter((job) => (filter.status ? job.status === filter.status : true))
      .map(cloneJob)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  function getMetrics() {
    return {
      ...metrics,
      queued: queue.length,
      total: jobs.size
    };
  }

  function reset() {
    jobs.clear();
    queue.length = 0;
    metrics.enqueued = 0;
    metrics.sent = 0;
    metrics.failed = 0;
    metrics.retried = 0;
    persistState();
  }

  function close() {
    closed = true;
    queue.length = 0;
  }

  function isIdle() {
    return queue.length === 0 && !pumping;
  }

  if (queue.length > 0) {
    schedulePump();
  }

  return {
    enqueue,
    getNotification,
    listNotifications,
    getMetrics,
    reset,
    close,
    isIdle,
    schedulePump
  };
}

export function createApp(options = {}) {
  const service = createNotificationService(options);

  return { service };
}
