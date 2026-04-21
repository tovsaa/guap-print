/**
 * @fileoverview Расчёт стоимости и парсинг диапазонов страниц.
 * Pure функции без побочных эффектов — удобно тестировать.
 */

/**
 * @typedef {import('./api-client.js').PricesResponse} PricesResponse
 */

/**
 * @typedef {Object} PageRangeResult
 * @property {number[]|null} pages - Отсортированный массив уникальных страниц, или null при ошибке
 * @property {string|null}   error - Текст ошибки или null
 */

/**
 * Парсит строку диапазона страниц в массив.
 *
 * Форматы:
 *   "all"              → [1..totalPages]
 *   "" или undefined   → [1..totalPages]
 *   "1-5"              → [1, 2, 3, 4, 5]
 *   "1,3,5-8"          → [1, 3, 5, 6, 7, 8]
 *
 * @param {string} rangeStr
 * @param {number} totalPages
 * @returns {PageRangeResult}
 */
export function parsePageRange(rangeStr, totalPages) {
  if (!Number.isInteger(totalPages) || totalPages < 1) {
    return { pages: null, error: "Некорректное количество страниц в документе" };
  }

  const trimmed = (rangeStr ?? "").trim().toLowerCase();
  if (!trimmed || trimmed === "all") {
    return { pages: Array.from({ length: totalPages }, (_, i) => i + 1), error: null };
  }

  const result = new Set();

  for (const part of trimmed.split(",")) {
    const p = part.trim();
    if (!p) {
      return { pages: null, error: "Пустой элемент в диапазоне" };
    }

    if (p.includes("-")) {
      const bounds = p.split("-");
      if (bounds.length !== 2 || !bounds[0].trim() || !bounds[1].trim()) {
        return { pages: null, error: `Неверный формат диапазона: "${p}"` };
      }
      const start = Number(bounds[0]);
      const end   = Number(bounds[1]);
      if (!Number.isInteger(start) || !Number.isInteger(end)) {
        return { pages: null, error: `Нечисловое значение в диапазоне: "${p}"` };
      }
      if (start < 1 || end > totalPages) {
        return { pages: null, error: `Страницы должны быть в диапазоне 1–${totalPages}` };
      }
      if (start > end) {
        return { pages: null, error: `Начало диапазона больше конца: ${start}>${end}` };
      }
      for (let i = start; i <= end; i++) result.add(i);
    } else {
      const n = Number(p);
      if (!Number.isInteger(n)) {
        return { pages: null, error: `Нечисловое значение: "${p}"` };
      }
      if (n < 1 || n > totalPages) {
        return { pages: null, error: `Страница ${n} вне диапазона 1–${totalPages}` };
      }
      result.add(n);
    }
  }

  return { pages: [...result].sort((a, b) => a - b), error: null };
}

/**
 * Рассчитывает стоимость печати.
 *
 * @param {number}               pageCount - Количество уникальных страниц к печати
 * @param {number}               copies    - Количество копий
 * @param {"bw"|"color"}         color     - Режим печати
 * @param {PricesResponse}       prices    - Тарифы
 * @returns {number} Сумма в валюте prices.currency
 */
export function calcCost(pageCount, copies, color, prices) {
  const pricePerPage = color === "color" ? prices.color : prices.bw;
  return pageCount * copies * pricePerPage;
}

/**
 * Форматирует сумму для отображения.
 *
 * @param {number} amount
 * @param {string} currency - ISO-код (RUB, USD, EUR, ...)
 * @returns {string} Например "60 ₽" для RUB, "1.50 USD" для прочих
 */
export function formatCost(amount, currency) {
  const symbols = { RUB: "₽", USD: "$", EUR: "€" };
  const sym = symbols[currency] ?? currency;

  // Целые числа показываем без десятичной части
  const formatted = Number.isInteger(amount)
    ? String(amount)
    : amount.toFixed(2);

  return currency === "RUB" || sym.length === 1
    ? `${formatted} ${sym}`
    : `${formatted} ${sym}`;
}
