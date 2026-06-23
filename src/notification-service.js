import { randomUUID } from 'node:crypto';
import { renderTemplate } from './templates.js';

const ALLOWED_CHANNELS = new Set(['email', 'sms', 'push']);
const ALLOWED_STATUSES = new Set(['pending', 'processing', 'sent', 'failed']);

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

function validatePayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return 'Body must be a JSON object';
  }

  if (!ALLOWED_CHANNELS.has(payload.channel)) {
    return 'channel must be one of: email, sms, push';
  }

  if (typeof payload.recipient !== 'string' || payload.recipient.trim() === '') {
    return 'recipient is required';
  }

  if (typeof payload.template !== 'string' || payload.template.trim() === '') {
    return 'template is required';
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
    deadLetterLimit = 3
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

  async function deliver(job) {
    job.status = 'processing';
    job.updatedAt = nowIso();
    await sleep(deliveryDelayMs);

    const rendered = renderTemplate(job.payload.template, job.payload.variables);
    job.rendered = rendered;
    job.attempts += 1;

    const shouldFail = job.attempts <= job.payload.simulateFailures;

    if (shouldFail) {
      job.lastError = `Transient delivery error on attempt ${job.attempts}`;

      if (job.attempts >= job.maxAttempts) {
        job.status = 'failed';
        job.updatedAt = nowIso();
        job.deadLetteredAt = nowIso();
        metrics.failed += 1;
        return;
      }

      job.status = 'pending';
      job.updatedAt = nowIso();
      metrics.retried += 1;
      queue.push(job.id);
      return;
    }

    job.status = 'sent';
    job.deliveredAt = nowIso();
    job.updatedAt = job.deliveredAt;
    job.lastError = null;
    metrics.sent += 1;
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
  }

  function close() {
    closed = true;
    queue.length = 0;
  }

  function isIdle() {
    return queue.length === 0 && !pumping;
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
