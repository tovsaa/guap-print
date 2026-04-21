/**
 * @fileoverview Polling статуса заказа после возврата с оплаты.
 *
 * В v2 печать асинхронна: сервер принимает webhook от YooKassa, активирует
 * заказ (status → queued), воркер его обрабатывает (→ printing → done/failed).
 * Клиент узнаёт прогресс через GET /api/orders/{id} каждые 3 секунды.
 */

import { getOrderStatus } from "./api-client.js";

/**
 * @typedef {import('./api-client.js').OrderStatus} OrderStatus
 * @typedef {import('./api-client.js').OrderStatusResponse} OrderStatusResponse
 */

/** Терминальные статусы — опрос останавливается. */
const TERMINAL = new Set(/** @type {OrderStatus[]} */ (["done", "failed", "payment_failed"]));

const DEFAULT_INTERVAL_MS = 3000;
const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;  // 5 минут

/**
 * @typedef {Object} PollCallbacks
 * @property {(status: OrderStatus) => void} [onStatus]
 * @property {(res: OrderStatusResponse) => void} onDone
 * @property {(res: OrderStatusResponse) => void} onFailed
 * @property {(err: Error) => void} [onError]
 */

/**
 * Опрашивает статус заказа пока не будет терминальным.
 *
 * @param {string} orderId
 * @param {PollCallbacks} callbacks
 * @param {Object} [options]
 * @param {number} [options.intervalMs]
 * @param {number} [options.timeoutMs]
 * @returns {Promise<void>}
 */
export async function pollOrderStatus(orderId, callbacks, options = {}) {
  const { onStatus, onDone, onFailed, onError } = callbacks;
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const started = Date.now();
  let lastStatus = /** @type {OrderStatus|null} */ (null);

  while (true) {
    if (Date.now() - started > timeoutMs) {
      onError?.(new Error("Превышено время ожидания (5 минут). Попробуйте позже."));
      return;
    }

    let res;
    try {
      res = await getOrderStatus(orderId);
    } catch (err) {
      if (err instanceof Error && /** @type any */(err).status === 404) {
        onError?.(err);
        return;
      }
      await delay(intervalMs);
      continue;
    }

    if (res.status !== lastStatus) {
      onStatus?.(res.status);
      lastStatus = res.status;
    }

    if (TERMINAL.has(res.status)) {
      if (res.status === "done") onDone(res);
      else onFailed(res);
      return;
    }

    await delay(intervalMs);
  }
}

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
