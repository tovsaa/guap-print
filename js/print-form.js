/**
 * @fileoverview Управление формой параметров печати.
 * Валидирует ввод, рассчитывает стоимость в реальном времени.
 * Управляет preview-grid'ом: клик по миниатюре toggle'ит выбор страницы,
 * текстовое поле синхронизируется в обе стороны.
 */

import { parsePageRange, calcCost, formatCost } from "./calculator.js";
import { getDemoCanvases } from "./api-client.js";

/**
 * @typedef {import('./api-client.js').PricesResponse} PricesResponse
 */

/**
 * @typedef {Object} PrintParams
 * @property {string}        pages    - Строка диапазона страниц ("all", "1-5", ...)
 * @property {number}        copies   - Количество копий
 * @property {"bw"|"color"}  color    - Режим печати
 */

/**
 * Инициализирует форму параметров печати.
 *
 * @param {object}                              elements
 * @param {HTMLFormElement}                     elements.form           - Форма
 * @param {HTMLInputElement}                    elements.inputPages     - Поле диапазона страниц
 * @param {HTMLInputElement}                    elements.inputCopies    - Поле количества копий
 * @param {NodeListOf<HTMLInputElement>}        elements.radiosColor    - Радиокнопки цвета
 * @param {HTMLElement}                         elements.pagesError     - Блок ошибки страниц
 * @param {HTMLElement}                         elements.copiesError    - Блок ошибки копий
 * @param {HTMLElement}                         elements.totalPagesDisplay - Отображение кол-ва страниц
 * @param {HTMLElement}                         elements.costValue      - Значение стоимости (включая символ валюты)
 * @param {PricesResponse}                      prices                  - Тарифы с сервера
 * @param {number}                              totalPages              - Всего страниц в документе
 * @param {(params: PrintParams) => void}       onChange                - Коллбэк при изменении параметров
 */
export function initPrintForm(elements, prices, totalPages, onChange, pdfUrl) {
  const { form, inputPages, inputCopies, radiosColor,
          pagesError, copiesError, totalPagesDisplay,
          costValue } = elements;

  totalPagesDisplay.textContent = totalPages;

  const previewSection = document.getElementById("preview-section");
  const previewGrid    = document.getElementById("preview-grid");
  const previewStatus  = document.getElementById("preview-status");
  const btnAll  = document.getElementById("btn-select-all");
  const btnNone = document.getElementById("btn-select-none");

  // Сразу создаём пустые ячейки — без рендера картинок.
  // Картинки появятся только когда юзер раскроет <details>.
  if (previewGrid) {
    renderEmptyCells(previewGrid, totalPages);
    updateGridFromInput(inputPages.value.trim(), totalPages, previewGrid);
  }

  // ─── Ленивый рендер при раскрытии details ──────────────────
  let _renderStarted = false;
  previewSection?.addEventListener("toggle", async () => {
    if (!previewSection.open || _renderStarted) return;
    _renderStarted = true;
    await loadAndRenderPreviews(previewGrid, totalPages, pdfUrl, previewStatus);
  });

  // Клики по миниатюрам toggle'ят выбор
  previewGrid?.addEventListener("click", (e) => {
    const cell = /** @type {HTMLElement} */ (e.target).closest?.(".preview-cell");
    if (!cell) return;
    cell.classList.toggle("preview-cell--selected");
    inputPages.value = buildRangeStringFromGrid(previewGrid, totalPages);
    recalculate();
  });
  previewGrid?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const cell = /** @type {HTMLElement} */ (e.target).closest?.(".preview-cell");
    if (!cell) return;
    e.preventDefault();
    cell.click();
  });

  btnAll?.addEventListener("click", (e) => {
    e.preventDefault();
    previewGrid?.querySelectorAll(".preview-cell").forEach((c) => c.classList.add("preview-cell--selected"));
    inputPages.value = "";  // "все" = пусто
    recalculate();
  });
  btnNone?.addEventListener("click", (e) => {
    e.preventDefault();
    previewGrid?.querySelectorAll(".preview-cell").forEach((c) => c.classList.remove("preview-cell--selected"));
    inputPages.value = "0";  // невалидно — покажет ошибку и заблокирует "Далее"
    recalculate();
  });

  recalculate();

  form.addEventListener("input", (e) => {
    // Если юзер пишет в inputPages — синхронизируем grid
    if (e.target === inputPages && previewGrid) {
      updateGridFromInput(inputPages.value.trim(), totalPages, previewGrid);
    }
    recalculate();
  });

  function recalculate() {
    const params = getParams();
    const valid = validate(params);
    if (valid) {
      updateCost(params);
      onChange(params);
    }
  }

  /**
   * Считывает текущие значения из формы.
   * @returns {PrintParams}
   */
  function getParams() {
    const colorRadio = [...radiosColor].find((r) => r.checked);
    return {
      pages:  inputPages.value.trim() || "all",
      copies: parseInt(inputCopies.value, 10) || 1,
      color:  /** @type {"bw"|"color"} */ (colorRadio?.value ?? "bw"),
    };
  }

  /**
   * Валидирует параметры, показывает/скрывает ошибки.
   * @param {PrintParams} params
   * @returns {boolean} true если всё валидно
   */
  function validate(params) {
    let valid = true;

    // Диапазон страниц
    const { error: pagesErr } = parsePageRange(params.pages, totalPages);
    if (pagesErr) {
      showError(pagesError, pagesErr);
      valid = false;
    } else {
      hideError(pagesError);
    }

    // Количество копий
    if (!Number.isInteger(params.copies) || params.copies < 1 || params.copies > 10) {
      showError(copiesError, "Количество копий должно быть от 1 до 10");
      valid = false;
    } else {
      hideError(copiesError);
    }

    return valid;
  }

  /**
   * Пересчитывает и отображает стоимость.
   * @param {PrintParams} params
   */
  function updateCost(params) {
    const { pages } = parsePageRange(params.pages, totalPages);
    if (!pages) {
      costValue.textContent = "—";
      return;
    }
    const cost = calcCost(pages.length, params.copies, params.color, prices);
    costValue.textContent = formatCost(cost, prices.currency);
  }
}

/**
 * @param {HTMLElement} el
 * @param {string} message
 */
function showError(el, message) {
  el.textContent = message;
  el.classList.remove("hidden");
}

/**
 * @param {HTMLElement} el
 */
function hideError(el) {
  el.textContent = "";
  el.classList.add("hidden");
}

// ════════════════════════════════════════════════════════════════
// Preview grid — миниатюры страниц с кликабельным выбором
// ════════════════════════════════════════════════════════════════

/**
 * Создаёт пустые ячейки grid'а с placeholder-canvas и номером страницы.
 * Реальный рендер через PDF.js происходит позже, при раскрытии details.
 *
 * @param {HTMLElement} container
 * @param {number}      totalPages
 */
function renderEmptyCells(container, totalPages) {
  container.innerHTML = "";
  for (let i = 1; i <= totalPages; i++) {
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "preview-cell preview-cell--selected preview-cell--unloaded";
    cell.dataset.page = String(i);
    cell.setAttribute("aria-pressed", "true");
    cell.setAttribute("aria-label", `Страница ${i}`);

    const canvas = document.createElement("canvas");
    canvas.className = "preview-cell__image";
    drawPlaceholder(canvas, i);

    const label = document.createElement("span");
    label.className = "preview-cell__num";
    label.textContent = String(i);

    const check = document.createElement("span");
    check.className = "preview-cell__check";
    check.innerHTML = "&#10003;";
    check.setAttribute("aria-hidden", "true");

    cell.append(canvas, label, check);
    container.appendChild(cell);
  }
}

/** Placeholder-canvas: серый A4-квадрат с номером страницы. */
function drawPlaceholder(canvas, pageNum) {
  canvas.width = 180;
  canvas.height = 254;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = "#f3f4f6";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = "#d1d5db";
  ctx.lineWidth = 1;
  ctx.strokeRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#9ca3af";
  ctx.font = "600 48px Roboto, Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(pageNum), canvas.width / 2, canvas.height / 2);
}

// ─── PDF.js lazy-load ────────────────────────────────────────────

/** Кеш модуля PDF.js — загружаем только один раз за сессию. */
let _pdfjsPromise = null;

/**
 * Динамически загружает PDF.js v4 с CDN. Возвращает модуль с готовым worker.
 * Вызывается только при первом раскрытии preview-section.
 */
function loadPdfJs() {
  if (_pdfjsPromise) return _pdfjsPromise;
  const VER = "4.8.69";
  const BASE = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${VER}`;
  _pdfjsPromise = import(/* @vite-ignore */ `${BASE}/pdf.min.mjs`).then((mod) => {
    // Worker должен быть указан перед getDocument()
    mod.GlobalWorkerOptions.workerSrc = `${BASE}/pdf.worker.min.mjs`;
    return mod;
  }).catch((err) => {
    _pdfjsPromise = null; // позволяем повторить при следующем открытии
    throw err;
  });
  return _pdfjsPromise;
}

/**
 * Скачивает PDF и рендерит каждую страницу в canvas соответствующей ячейки.
 * В demo-режиме (pdfUrl = null) — placeholder'ы остаются как есть.
 *
 * @param {HTMLElement|null} grid
 * @param {number}           totalPages
 * @param {string|null}      pdfUrl
 * @param {HTMLElement|null} statusEl
 */
async function loadAndRenderPreviews(grid, totalPages, pdfUrl, statusEl) {
  if (!grid) return;

  // Demo: docx был сконвертирован в canvas-страницы прямо в браузере
  // (mammoth + html2canvas) — копируем их в ячейки grid'а, без PDF.js.
  const demoCanvases = getDemoCanvases?.();
  if (demoCanvases && demoCanvases.length) {
    setStatus(statusEl, "");
    for (let i = 0; i < demoCanvases.length; i++) {
      copyCanvasToCell(grid, i + 1, demoCanvases[i]);
    }
    return;
  }

  if (!pdfUrl) {
    setStatus(statusEl, "demo-режим: показаны placeholder'ы");
    return;
  }

  setStatus(statusEl, "Загружаю PDF…");
  let pdfjsLib;
  try {
    pdfjsLib = await loadPdfJs();
  } catch (err) {
    setStatus(statusEl, "Не удалось загрузить рендерер PDF");
    console.error("PDF.js load failed:", err);
    return;
  }

  let pdf;
  try {
    pdf = await pdfjsLib.getDocument(pdfUrl).promise;
  } catch (err) {
    setStatus(statusEl, "Не удалось скачать PDF с сервера");
    console.error("PDF fetch/parse failed:", err);
    return;
  }

  setStatus(statusEl, `Рендерю страницы 1/${totalPages}…`);

  // Рендерим последовательно (не Promise.all) — проще для UX:
  // первые страницы появляются сразу, последние — позже.
  for (let i = 1; i <= Math.min(totalPages, pdf.numPages); i++) {
    try {
      await renderPageToCell(pdf, i, grid);
      setStatus(statusEl, `Рендерю страницы ${i}/${totalPages}…`);
    } catch (err) {
      console.warn(`PDF.js: render page ${i} failed`, err);
    }
  }

  setStatus(statusEl, "");
}

async function renderPageToCell(pdf, pageNum, grid) {
  const cell = grid.querySelector(`.preview-cell[data-page="${pageNum}"]`);
  if (!cell) return;
  const canvas = /** @type {HTMLCanvasElement} */ (cell.querySelector("canvas.preview-cell__image"));
  if (!canvas) return;

  const page = await pdf.getPage(pageNum);
  const baseViewport = page.getViewport({ scale: 1 });
  // Целимся в ширину ~180px (видимый размер) × DPR для чёткости
  const dpr = window.devicePixelRatio || 1;
  const targetWidth = 180 * dpr;
  const scale = targetWidth / baseViewport.width;
  const viewport = page.getViewport({ scale });

  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  // Внешний размер фиксируем — чтобы layout не дёргался при разной aspect-ratio страниц
  canvas.style.width = "100%";
  canvas.style.aspectRatio = `${baseViewport.width} / ${baseViewport.height}`;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  await page.render({ canvasContext: ctx, viewport }).promise;
  cell.classList.remove("preview-cell--unloaded");
}

function setStatus(el, text) {
  if (!el) return;
  el.textContent = text || "";
  el.classList.toggle("hidden", !text);
}

/**
 * Копирует содержимое source-canvas в canvas внутри ячейки превью с резком
 * масштабированием под отображаемый размер ячейки.
 */
function copyCanvasToCell(grid, pageNum, sourceCanvas) {
  const cell = grid.querySelector(`.preview-cell[data-page="${pageNum}"]`);
  if (!cell) return;
  const canvas = /** @type {HTMLCanvasElement} */ (cell.querySelector("canvas.preview-cell__image"));
  if (!canvas) return;

  const dpr = window.devicePixelRatio || 1;
  const targetWidth = 180 * dpr;
  const scale = targetWidth / sourceCanvas.width;
  canvas.width = Math.round(sourceCanvas.width * scale);
  canvas.height = Math.round(sourceCanvas.height * scale);
  canvas.style.width = "100%";
  canvas.style.aspectRatio = `${sourceCanvas.width} / ${sourceCanvas.height}`;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(sourceCanvas, 0, 0, canvas.width, canvas.height);
  cell.classList.remove("preview-cell--unloaded");
}

/**
 * По состоянию grid строит компактную строку "1-3, 5, 7-9".
 * Пустое = "" (пустая строка) при всех выбранных (== "все").
 */
function buildRangeStringFromGrid(grid, totalPages) {
  const selected = [...grid.querySelectorAll(".preview-cell--selected")]
    .map((c) => Number(c.dataset.page))
    .sort((a, b) => a - b);
  if (selected.length === 0) return "0";  // ни одной — невалидно, валидатор даст ошибку
  if (selected.length === totalPages) return "";  // все = пусто
  return compactRange(selected);
}

/** [1,2,3,5,7,8] → "1-3, 5, 7-8" */
function compactRange(nums) {
  const parts = [];
  let start = nums[0], prev = nums[0];
  for (let i = 1; i <= nums.length; i++) {
    if (i === nums.length || nums[i] !== prev + 1) {
      parts.push(start === prev ? String(start) : `${start}-${prev}`);
      start = nums[i];
    }
    prev = nums[i];
  }
  return parts.join(", ");
}

/** По строке inputPages обновляет классы ячеек grid'а. */
function updateGridFromInput(rangeStr, totalPages, grid) {
  const { pages, error } = parsePageRange(rangeStr, totalPages);
  const cells = grid.querySelectorAll(".preview-cell");
  if (error || !pages) {
    // Невалидный ввод — не перекрашиваем grid, оставляем как было
    return;
  }
  const selectedSet = new Set(pages);
  cells.forEach((c) => {
    const n = Number(/** @type {HTMLElement} */(c).dataset.page);
    const sel = selectedSet.has(n);
    c.classList.toggle("preview-cell--selected", sel);
    c.setAttribute("aria-pressed", sel ? "true" : "false");
  });
}
