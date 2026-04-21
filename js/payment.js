/**
 * @fileoverview Интеграция с платёжным шлюзом (redirect-flow).
 *
 * v2 flow:
 *   1. initiatePayment(orderData) → POST /api/orders → получаем payment_url
 *   2. window.location.href = payment_url → пользователь на странице YooKassa (или dev stub)
 *   3. После оплаты YooKassa возвращает на return_url с ?order_id=... в query
 *   4. readPaymentReturn() парсит order_id из URL → приложение начинает polling статуса
 *
 * Ошибки оплаты на стороне шлюза приходят на /api/webhook/payment (сервер узнаёт
 * про failed → помечает заказ). Клиент видит это через polling.
 */

import { createOrder } from "./api-client.js";

/**
 * @typedef {import('./api-client.js').CreateOrderRequest} CreateOrderRequest
 */

/**
 * @typedef {Object} PaymentReturn
 * @property {string}  orderId
 * @property {boolean} [cancelled] - true если на return пришёл ?status=cancelled/failed
 */

/**
 * Создаёт заказ на сервере и редиректит на страницу оплаты.
 * Функция практически никогда не резолвится — браузер уходит с текущей страницы.
 *
 * @param {CreateOrderRequest} orderData
 * @returns {Promise<never>}
 * @throws {Error} если сервер вернул ошибку при создании заказа (до редиректа)
 */
export async function initiatePayment(orderData) {
  const { payment_url } = await createOrder(orderData);
  window.location.href = payment_url;
  // Не резолвится — пользователь ушёл на другую страницу.
  // Возвращаем промис, который никогда не завершится, чтобы не было "после"-логики.
  return new Promise(() => {});
}

/**
 * Читает результат оплаты из параметров URL после редиректа с YooKassa.
 *
 * Ожидаемые параметры (настраиваются в RETURN_URL на сервере):
 *   ?order_id=ord_xxx                      — успешный возврат, запускаем polling
 *   ?order_id=ord_xxx&status=failed        — пользователь отменил на шлюзе
 *
 * @returns {PaymentReturn|null} null если в URL нет order_id
 */
export function readPaymentReturn() {
  const params = new URLSearchParams(window.location.search);
  const orderId = params.get("order_id");
  if (!orderId) return null;

  const status = params.get("status");
  return {
    orderId,
    cancelled: status === "failed" || status === "cancelled",
  };
}

/**
 * Очищает параметры оплаты из URL без перезагрузки страницы.
 */
export function clearPaymentParams() {
  const url = new URL(window.location.href);
  url.searchParams.delete("order_id");
  url.searchParams.delete("status");
  url.searchParams.delete("payment_id"); // legacy, на всякий случай
  window.history.replaceState({}, "", url.toString());
}
