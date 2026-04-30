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

// Demo: сохраняем последний загруженный файл, чтобы getPdfUrl() мог
// вернуть ObjectURL живого PDF (если юзер загрузил именно PDF).
/** @type {{ file: File, pdfObjectUrl: string, numPages: number } | null} */
let _demoLastUpload = null;
/** @type {HTMLCanvasElement[] | null} — нарезанные страницы для демо-конверсии .docx */
let _demoCanvases = null;

async function demoUpload(file, onProgress) {
  for (let p = 0; p <= 100; p += 20) { await demoDelay(150); onProgress(p); }
  await demoDelay(400);

  // Сброс предыдущего состояния
  if (_demoLastUpload?.pdfObjectUrl) {
    URL.revokeObjectURL(_demoLastUpload.pdfObjectUrl);
  }
  _demoLastUpload = null;
  _demoCanvases = null;

  const lowerName = file.name.toLowerCase();
  const isPdf = file.type === "application/pdf" || lowerName.endsWith(".pdf");

  if (isPdf) {
    // Считаем страницы загруженного PDF через PDF.js (~10ms на парсинг header)
    const objectUrl = URL.createObjectURL(file);
    let numPages = 1;
    try {
      const { pdfjsLib } = await _loadPdfJsForDemo();
      const pdf = await pdfjsLib.getDocument(objectUrl).promise;
      numPages = pdf.numPages;
      pdf.destroy();
    } catch (err) {
      console.warn("demo: cannot parse PDF page count, fallback to 1", err);
    }
    _demoLastUpload = { file, pdfObjectUrl: objectUrl, numPages };
    return { file_id: "demo-pdf-" + Date.now(), pages: numPages };
  }

  const isDocx = lowerName.endsWith(".docx") || lowerName.endsWith(".doc");
  if (isDocx) {
    // Конвертируем .docx → canvas-страницы прямо в браузере через mammoth+html2canvas.
    // Качество приблизительное (page-breaks эмулируются по A4-высоте), но достаточно
    // чтобы пользователь увидел реальный текст своего документа в превью.
    try {
      const canvases = await _convertDocxToCanvases(file);
      _demoCanvases = canvases;
      return { file_id: "demo-docx-" + Date.now(), pages: canvases.length };
    } catch (err) {
      console.warn("demo: docx → canvas conversion failed, fallback to sample.pdf", err);
    }
  }

  // Fallback: sample.pdf
  return { file_id: "demo-file-001", pages: 5 };
}

// ─── Demo-only: docx → canvas pages через mammoth + html2canvas ──

/**
 * Возвращает canvas-страницы загруженного docx (для preview-grid в demo).
 * @returns {HTMLCanvasElement[]|null}
 */
export function getDemoCanvases() {
  return DEMO_MODE && _demoCanvases ? _demoCanvases : null;
}

let _docxDepsPromise = null;
function _loadDocxDeps() {
  if (_docxDepsPromise) return _docxDepsPromise;
  _docxDepsPromise = Promise.all([
    import(/* @vite-ignore */ "https://esm.sh/mammoth@1.8.0?bundle"),
    import(/* @vite-ignore */ "https://esm.sh/html2canvas-pro@1.5.8?bundle"),
  ]).then(([m, h]) => ({
    mammoth: m.default ?? m,
    html2canvas: h.default ?? h,
  })).catch((err) => {
    _docxDepsPromise = null; // позволяем retry на следующей загрузке
    throw err;
  });
  return _docxDepsPromise;
}

/**
 * Конвертирует .docx в массив canvas-ов (по одному на A4-страницу).
 * @param {File} file
 * @returns {Promise<HTMLCanvasElement[]>}
 */
async function _convertDocxToCanvases(file) {
  const { mammoth, html2canvas } = await _loadDocxDeps();

  const arrayBuffer = await file.arrayBuffer();
  const { value: html } = await mammoth.convertToHtml({ arrayBuffer });

  // Hidden iframe — рендерим HTML с A4-стилями
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText = "position:fixed;left:-9999px;top:0;width:794px;height:auto;border:0;visibility:hidden;";
  document.body.appendChild(iframe);

  try {
    await new Promise((resolve, reject) => {
      iframe.onload = resolve;
      iframe.onerror = reject;
      // 794px ≈ A4 ширина при 96dpi; внутренние padding'и эмулируют поля Word
      iframe.srcdoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
        body {
          font-family: "Times New Roman", Times, serif;
          font-size: 12pt; line-height: 1.4;
          padding: 76px; width: 794px; box-sizing: border-box;
          margin: 0; background: white; color: black;
        }
        p { margin: 0 0 0.8em; }
        h1 { font-size: 22pt; font-weight: bold; margin: 0.5em 0; }
        h2 { font-size: 16pt; font-weight: bold; margin: 0.5em 0; }
        h3 { font-size: 13pt; font-weight: bold; margin: 0.5em 0; }
        ul, ol { margin: 0 0 0.8em 1.5em; }
        table { border-collapse: collapse; margin: 0.5em 0; }
        table td, table th { border: 1px solid #999; padding: 4px 8px; }
        img { max-width: 100%; height: auto; }
        a { color: #1a0dab; }
      </style></head><body>${html}</body></html>`;
    });
    // Дополнительная пауза на стабилизацию layout (шрифты)
    await new Promise((r) => setTimeout(r, 150));

    const body = iframe.contentDocument.body;
    const totalHeightPx = body.scrollHeight;

    // Снимаем всё body как один большой canvas
    const SCALE = 1.5; // для чёткости миниатюр
    const fullCanvas = await html2canvas(body, {
      backgroundColor: "#ffffff",
      scale: SCALE,
      width: 794,
      windowWidth: 794,
      height: totalHeightPx,
    });

    // Режем по высоте A4-страницы (794×1123 при 96dpi)
    const A4_HEIGHT_PX = Math.round(794 * (297 / 210)); // ~1123px
    const sliceHeightCanvas = Math.round(A4_HEIGHT_PX * SCALE);
    const numPages = Math.max(1, Math.ceil(fullCanvas.height / sliceHeightCanvas));

    /** @type {HTMLCanvasElement[]} */
    const canvases = [];
    for (let i = 0; i < numPages; i++) {
      const yStart = i * sliceHeightCanvas;
      const sliceH = Math.min(sliceHeightCanvas, fullCanvas.height - yStart);

      const c = document.createElement("canvas");
      c.width = fullCanvas.width;
      c.height = sliceHeightCanvas;
      const ctx = c.getContext("2d");
      if (!ctx) continue;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(
        fullCanvas,
        0, yStart, fullCanvas.width, sliceH,
        0, 0,      fullCanvas.width, sliceH,
      );
      canvases.push(c);
    }
    return canvases;
  } finally {
    document.body.removeChild(iframe);
  }
}

/** Lazy-load PDF.js — нужен при demo-upload PDF для подсчёта страниц. */
let _demoPdfjsPromise = null;
function _loadPdfJsForDemo() {
  if (_demoPdfjsPromise) return _demoPdfjsPromise;
  const VER = "4.8.69";
  const BASE = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${VER}`;
  _demoPdfjsPromise = import(/* @vite-ignore */ `${BASE}/pdf.min.mjs`).then((mod) => {
    mod.GlobalWorkerOptions.workerSrc = `${BASE}/pdf.worker.min.mjs`;
    return { pdfjsLib: mod };
  });
  return _demoPdfjsPromise;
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

/**
 * URL PDF загруженного документа (для рендера превью на клиенте через PDF.js).
 *
 * Demo-режим:
 *   - если юзер загрузил .pdf — возвращаем ObjectURL живого файла (показывает
 *     реальное содержимое его страниц)
 *   - иначе (.doc/.docx) — fallback на встроенный sample.pdf
 *
 * Production: всегда серверный endpoint /api/files/{id}/pdf.
 *
 * @param {string} fileId
 * @returns {string}
 */
export function getPdfUrl(fileId) {
  if (DEMO_MODE) {
    if (_demoLastUpload?.pdfObjectUrl) {
      return _demoLastUpload.pdfObjectUrl;
    }
    return new URL("assets/sample.pdf", document.baseURI).toString();
  }
  return `${API_BASE}/files/${encodeURIComponent(fileId)}/pdf`;
}
