/**
 * @fileoverview Обёртка для всех HTTP-запросов к серверу печати.
 * URL сервера задаётся константой API_BASE — при деплое подставьте реальный адрес.
 *
 * Demo-режим: добавьте ?demo=true в URL — все запросы возвращают заглушки
 * без обращения к серверу (для GitHub Pages demo).
 *
 * Реальный сервер v2.0 использует redirect-flow:
 *   POST /api/upload            → { file_id, pages }
 *   GET  /api/prices            → { bw, color, currency }
 *   POST /api/orders            → { order_id, payment_url, amount, currency }
 *   GET  /api/orders/{id}       → { order_id, status, error }
 *   POST /api/webhook/payment   — внутренний, не вызывается клиентом
 */

const API_BASE  = "http://localhost:8000/api";
// Guard — позволяет импортировать модуль в Node (тесты через vitest без jsdom).
const DEMO_MODE = typeof window !== "undefined"
  ? new URLSearchParams(window.location.search).has("demo")
  : false;

// ============================================================
// Типы (JSDoc)
// ============================================================

/**
 * @typedef {Object} UploadResponse
 * @property {string} file_id
 * @property {number} pages
 */

/**
 * @typedef {Object} PricesResponse
 * @property {number} bw
 * @property {number} color
 * @property {string} currency
 */

/**
 * @typedef {Object} CreateOrderRequest
 * @property {string} file_id
 * @property {string} [pages]    - "all", "1-5", "1,3,5-8". Default "all".
 * @property {number} copies     - 1..10
 * @property {"bw"|"color"} color
 */

/**
 * @typedef {Object} CreateOrderResponse
 * @property {string} order_id
 * @property {string} payment_url  - URL страницы оплаты (YooKassa или dev stub)
 * @property {number} amount
 * @property {string} currency
 */

/**
 * @typedef {"pending_payment"|"queued"|"printing"|"done"|"failed"|"payment_failed"} OrderStatus
 */

/**
 * @typedef {Object} OrderStatusResponse
 * @property {string}         order_id
 * @property {OrderStatus}    status
 * @property {string|null}    [error]
 */

/**
 * @typedef {Object} ApiError
 * @property {string} detail
 */

// ============================================================
// Demo-заглушки
// ============================================================

function demoDelay(ms = 800) {
  return new Promise((r) => setTimeout(r, ms));
}

/** @type {Map<string, OrderStatus>} */
const _demoOrderStatuses = new Map();
/** @type {number} */
let _demoStatusPollCount = 0;

async function demoUpload(file, onProgress) {
  for (let p = 0; p <= 100; p += 20) { await demoDelay(150); onProgress(p); }
  await demoDelay(400);
  return { file_id: "demo-file-001", pages: 8 };
}

async function demoGetPrices() {
  await demoDelay(100);
  return { bw: 2, color: 5, currency: "RUB" };
}

/**
 * @param {CreateOrderRequest} data
 * @returns {Promise<CreateOrderResponse>}
 */
async function demoCreateOrder(data) {
  await demoDelay(500);
  const orderId = `demo-ord-${Date.now()}`;
  _demoOrderStatuses.set(orderId, "pending_payment");
  // Demo payment_url указывает на текущую страницу с ?status=success&order_id=X
  const returnUrl = new URL(window.location.href);
  returnUrl.searchParams.set("status", "success");
  returnUrl.searchParams.set("order_id", orderId);
  return {
    order_id:    orderId,
    payment_url: returnUrl.toString(),
    amount:      0,  // рассчитывается на клиенте в demo
    currency:    "RUB",
  };
}

/**
 * @param {string} orderId
 * @returns {Promise<OrderStatusResponse>}
 */
async function demoGetOrderStatus(orderId) {
  await demoDelay(300);
  _demoStatusPollCount++;
  // Имитация прогресса: queued → printing → done за 3 поллинга
  let status = _demoOrderStatuses.get(orderId) || "queued";
  if (_demoStatusPollCount <= 1)      status = "queued";
  else if (_demoStatusPollCount <= 2) status = "printing";
  else                                status = "done";
  _demoOrderStatuses.set(orderId, status);
  return { order_id: orderId, status, error: null };
}

// ============================================================
// Реальные запросы
// ============================================================

/**
 * @param {string} url
 * @param {RequestInit} [options]
 * @returns {Promise<unknown>}
 */
async function request(url, options) {
  const res = await fetch(url, options);
  if (!res.ok) {
    const body = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
    const err = new Error(body.detail || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/**
 * @param {File} file
 * @param {(percent: number) => void} onProgress
 * @returns {Promise<UploadResponse>}
 */
export function uploadFile(file, onProgress) {
  if (DEMO_MODE) return demoUpload(file, onProgress);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append("file", file);

    xhr.open("POST", `${API_BASE}/upload`);

    xhr.upload.addEventListener("progress", (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    });

    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try { resolve(JSON.parse(xhr.responseText)); }
        catch { reject(new Error("Неверный формат ответа сервера")); }
      } else {
        try {
          const body = JSON.parse(xhr.responseText);
          const err = new Error(body.detail || `HTTP ${xhr.status}`);
          err.status = xhr.status;
          reject(err);
        } catch {
          reject(new Error(`HTTP ${xhr.status}`));
        }
      }
    });

    xhr.addEventListener("error", () => reject(new Error("Сервер недоступен, попробуйте позже")));
    xhr.addEventListener("timeout", () => reject(new Error("Превышено время ожидания")));

    xhr.timeout = 60_000;
    xhr.send(formData);
  });
}

/**
 * @returns {Promise<PricesResponse>}
 */
export function getPrices() {
  if (DEMO_MODE) return demoGetPrices();
  return request(`${API_BASE}/prices`);
}

/**
 * Создаёт заказ + платёж. Возвращает URL страницы оплаты для редиректа.
 *
 * @param {CreateOrderRequest} data
 * @returns {Promise<CreateOrderResponse>}
 */
export function createOrder(data) {
  if (DEMO_MODE) return demoCreateOrder(data);
  return request(`${API_BASE}/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

/**
 * Получает текущий статус заказа. Клиент опрашивает каждые 3с после
 * возврата с YooKassa, пока статус не станет терминальным (done/failed/payment_failed).
 *
 * @param {string} orderId
 * @returns {Promise<OrderStatusResponse>}
 */
export function getOrderStatus(orderId) {
  if (DEMO_MODE) return demoGetOrderStatus(orderId);
  return request(`${API_BASE}/orders/${encodeURIComponent(orderId)}`);
}
