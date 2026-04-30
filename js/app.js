/**
 * @fileoverview Точка входа. Оркестрирует wizard из 4 шагов.
 *
 * Состояние приложения хранится в одном объекте `state`.
 * Переходы между шагами — через функцию goToStep().
 */

import { getPrices, getPdfUrl } from "./api-client.js";
import { initUpload } from "./upload.js";
import { initPrintForm } from "./print-form.js";
import { initiatePayment, readPaymentReturn, clearPaymentParams } from "./payment.js";
import { pollOrderStatus } from "./print-sender.js";
import { parsePageRange, formatCost } from "./calculator.js";

// ============================================================
// Состояние приложения
// ============================================================

/**
 * @typedef {Object} AppState
 * @property {string|null}                          fileId      - ID файла на сервере
 * @property {number|null}                          pages       - Кол-во страниц документа
 * @property {string|null}                          fileName    - Имя файла
 * @property {import('./api-client.js').PricesResponse|null} prices - Тарифы
 * @property {import('./print-form.js').PrintParams|null}    printParams - Параметры печати
 * @property {string|null}                          orderId     - ID заказа после создания
 */

/** @type {AppState} */
const state = {
  fileId:      null,
  pages:       null,
  fileName:    null,
  prices:      null,
  printParams: null,
  orderId:     null,
};

// ============================================================
// DOM-элементы
// ============================================================

const el = {
  // Шаги
  steps: /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll(".step")),
  stepIndicators: /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll(".stepper__item")),

  // Глобальная ошибка
  globalError:     /** @type {HTMLElement}      */ (document.getElementById("global-error")),
  globalErrorText: /** @type {HTMLElement}      */ (document.getElementById("global-error-text")),
  globalErrorClose:/** @type {HTMLButtonElement}*/ (document.getElementById("global-error-close")),

  // Шаг 1
  uploadZone:        /** @type {HTMLElement}       */ (document.getElementById("upload-zone")),
  fileInput:         /** @type {HTMLInputElement}  */ (document.getElementById("file-input")),
  uploadProgress:    /** @type {HTMLElement}       */ (document.getElementById("upload-progress")),
  uploadProgressBar: /** @type {HTMLElement}       */ (document.getElementById("upload-progress-bar")),
  uploadProgressText:/** @type {HTMLElement}       */ (document.getElementById("upload-progress-text")),
  fileInfo:          /** @type {HTMLElement}       */ (document.getElementById("file-info")),
  fileInfoName:      /** @type {HTMLElement}       */ (document.getElementById("file-info-name")),
  fileInfoPages:     /** @type {HTMLElement}       */ (document.getElementById("file-info-pages")),
  btnFileRemove:     /** @type {HTMLButtonElement} */ (document.getElementById("btn-file-remove")),
  btnNext1:          /** @type {HTMLButtonElement} */ (document.getElementById("btn-next-1")),

  // Шаг 2
  printForm:         /** @type {HTMLFormElement}               */ (document.getElementById("print-form")),
  inputPages:        /** @type {HTMLInputElement}              */ (document.getElementById("input-pages")),
  inputCopies:       /** @type {HTMLInputElement}              */ (document.getElementById("input-copies")),
  radiosColor:       /** @type {NodeListOf<HTMLInputElement>}  */ (document.querySelectorAll('input[name="color"]')),
  pagesError:        /** @type {HTMLElement}                   */ (document.getElementById("pages-error")),
  copiesError:       /** @type {HTMLElement}                   */ (document.getElementById("copies-error")),
  totalPagesDisplay: /** @type {HTMLElement}                   */ (document.getElementById("total-pages-display")),
  costValue:         /** @type {HTMLElement}                   */ (document.getElementById("cost-value")),
  btnBack2:          /** @type {HTMLButtonElement}             */ (document.getElementById("btn-back-2")),
  btnNext2:          /** @type {HTMLButtonElement}             */ (document.getElementById("btn-next-2")),

  // Шаг 3
  summaryFilename: /** @type {HTMLElement}      */ (document.getElementById("summary-filename")),
  summaryPages:    /** @type {HTMLElement}      */ (document.getElementById("summary-pages")),
  summaryCopies:   /** @type {HTMLElement}      */ (document.getElementById("summary-copies")),
  summaryColor:    /** @type {HTMLElement}      */ (document.getElementById("summary-color")),
  summaryTotal:    /** @type {HTMLElement}      */ (document.getElementById("summary-total")),
  btnBack3:        /** @type {HTMLButtonElement}*/ (document.getElementById("btn-back-3")),
  btnPay:          /** @type {HTMLButtonElement}*/ (document.getElementById("btn-pay")),

  // Шаг 4
  resultPending:      /** @type {HTMLElement} */ (document.getElementById("result-pending")),
  resultSuccess:      /** @type {HTMLElement} */ (document.getElementById("result-success")),
  resultPaymentError: /** @type {HTMLElement} */ (document.getElementById("result-payment-error")),
  resultJobId:        /** @type {HTMLElement} */ (document.getElementById("result-job-id")),
  btnNewOrder:        /** @type {HTMLButtonElement} */ (document.getElementById("btn-new-order")),
  btnRetryPayment:    /** @type {HTMLButtonElement} */ (document.getElementById("btn-retry-payment")),
};

// ============================================================
// Навигация между шагами
// ============================================================

/**
 * Переходит на указанный шаг (1–4). Скрывает остальные через display:none
 * (мгновенно), показывает целевой — он появляется с CSS-анимацией stepEnter.
 *
 * @param {1|2|3|4} stepNumber
 */
function goToStep(stepNumber) {
  el.steps.forEach((step, i) => {
    step.classList.toggle("hidden", i + 1 !== stepNumber);
  });

  // После step 4 (оплата/результат) возврат назад через stepper заблокирован —
  // иначе пользователь может случайно пересоздать заказ. Возврат возможен
  // только через специальные кнопки: btnRetryPayment / btnNewOrder.
  const stepperLocked = stepNumber === 4;

  el.stepIndicators.forEach((indicator, i) => {
    const n = i + 1;
    const isActive = n === stepNumber;
    const isDone = n < stepNumber;
    indicator.classList.toggle("stepper__item--active", isActive);
    indicator.classList.toggle("stepper__item--done", isDone);
    if (isActive) {
      indicator.setAttribute("aria-current", "step");
    } else {
      indicator.removeAttribute("aria-current");
    }
    // Клавиатурная доступность — только для done-шагов когда stepper не заблокирован
    if (isDone && !stepperLocked) {
      indicator.setAttribute("role", "button");
      indicator.setAttribute("tabindex", "0");
      indicator.setAttribute("aria-label", `Вернуться к шагу ${n}`);
    } else {
      indicator.removeAttribute("role");
      indicator.removeAttribute("tabindex");
      indicator.removeAttribute("aria-label");
    }
  });
}

// Клик по элементам степпера — переход на done-шаг.
// Работает только когда индикатору проставлен role="button" (т.е. stepper не заблокирован).
el.stepIndicators.forEach((indicator, i) => {
  const n = /** @type {1|2|3|4} */ (i + 1);
  const canNavigate = () =>
    indicator.classList.contains("stepper__item--done") &&
    indicator.getAttribute("role") === "button";

  indicator.addEventListener("click", () => {
    if (canNavigate()) goToStep(n);
  });
  indicator.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && canNavigate()) {
      e.preventDefault();
      goToStep(n);
    }
  });
});

// ============================================================
// Глобальные ошибки
// ============================================================

/**
 * @param {string} message
 */
function showGlobalError(message) {
  el.globalErrorText.textContent = message;
  el.globalError.classList.remove("hidden");
}

function hideGlobalError() {
  el.globalError.classList.add("hidden");
}

el.globalErrorClose.addEventListener("click", hideGlobalError);

// ============================================================
// Шаг 1 — загрузка файла
// ============================================================

initUpload(
  {
    zone:          el.uploadZone,
    input:         el.fileInput,
    progress:      el.uploadProgress,
    progressBar:   el.uploadProgressBar,
    progressText:  el.uploadProgressText,
    fileInfo:      el.fileInfo,
    fileInfoName:  el.fileInfoName,
    fileInfoPages: el.fileInfoPages,
    btnNext:       el.btnNext1,
  },
  (result) => {
    state.fileId   = result.fileId;
    state.pages    = result.pages;
    state.fileName = result.fileName;
    hideGlobalError();
  },
  showGlobalError,
);

/**
 * Сбрасывает шаг 1: убирает файл-инфу, возвращает upload-zone, дизейблит «Далее».
 * Юзер может выбрать другой файл.
 */
function resetUpload() {
  state.fileId   = null;
  state.pages    = null;
  state.fileName = null;
  el.fileInfo.classList.add("hidden");
  el.uploadProgress.classList.add("hidden");
  el.uploadZone.classList.remove("hidden");
  el.btnNext1.disabled = true;
  el.btnNext1.setAttribute("aria-disabled", "true");
  el.fileInput.value = "";
}

el.btnFileRemove?.addEventListener("click", resetUpload);

el.btnNext1.addEventListener("click", async () => {
  if (!state.prices) {
    try {
      state.prices = await getPrices();
    } catch {
      showGlobalError("Не удалось загрузить тарифы. Проверьте соединение.");
      return;
    }
  }

  initPrintForm(
    {
      form:              el.printForm,
      inputPages:        el.inputPages,
      inputCopies:       el.inputCopies,
      radiosColor:       el.radiosColor,
      pagesError:        el.pagesError,
      copiesError:       el.copiesError,
      totalPagesDisplay: el.totalPagesDisplay,
      costValue:         el.costValue,
    },
    state.prices,
    /** @type {number} */ (state.pages),
    (params) => { state.printParams = params; },
    state.fileId ? getPdfUrl(state.fileId) : null,
  );

  // Авто-открыть превью только в первый раз — чтобы юзер сразу увидел реальное
  // содержимое; при повторных переходах состояние сохраняется
  goToStep(2);
});

// ============================================================
// Шаг 2 — параметры печати
// ============================================================

el.btnBack2.addEventListener("click", () => goToStep(1));

el.btnNext2.addEventListener("click", () => {
  if (!state.printParams) return;
  fillOrderSummary();
  goToStep(3);
});

/**
 * Заполняет сводку заказа перед оплатой.
 */
function fillOrderSummary() {
  const { printParams, prices, pages: totalPages, fileName } = state;
  if (!printParams || !prices || !totalPages) return;

  const { pages: pageList } = parsePageRange(printParams.pages, totalPages);
  const pageCount = pageList?.length ?? totalPages;
  const cost = pageCount * printParams.copies * (printParams.color === "color" ? prices.color : prices.bw);

  el.summaryFilename.textContent = fileName ?? "—";
  const pagesLabel = printParams.pages === "all"
    ? `Все (${totalPages} стр.)`
    : `${printParams.pages} — ${pageCount} стр.`;
  el.summaryPages.textContent = pagesLabel;
  el.summaryCopies.textContent   = String(printParams.copies);
  el.summaryColor.textContent    = printParams.color === "color" ? "Цветной" : "Чёрно-белый";
  el.summaryTotal.textContent    = formatCost(cost, prices.currency);
}

// ============================================================
// Шаг 3 — оплата
// ============================================================

el.btnBack3.addEventListener("click", () => goToStep(2));

el.btnPay.addEventListener("click", async () => {
  const { printParams, prices, pages: totalPages, fileId } = state;
  if (!printParams || !prices || !totalPages || !fileId) return;

  // Сохраняем state в sessionStorage — после редиректа страница перезагрузится,
  // а мы хотим в шаге 4 показать пользователю сводку (fileName, pages, ...).
  sessionStorage.setItem("printState", JSON.stringify({
    fileId:     state.fileId,
    pages:      state.pages,
    fileName:   state.fileName,
    prices:     state.prices,
    printParams: state.printParams,
  }));

  try {
    el.btnPay.disabled = true;
    el.btnPay.textContent = "Создаём заказ...";
    await initiatePayment({
      file_id: fileId,
      pages:   printParams.pages,
      copies:  printParams.copies,
      color:   printParams.color,
    });
    // После initiatePayment браузер уходит на payment_url — кода ниже не будет.
  } catch (err) {
    el.btnPay.disabled = false;
    el.btnPay.textContent = "Оплатить";
    showGlobalError(err instanceof Error ? err.message : "Не удалось создать заказ");
  }
});

// ============================================================
// Шаг 4 — результат после редиректа с платёжного шлюза
// ============================================================

/**
 * Показывает одно из состояний шага 4, скрывая остальные.
 * @param {"pending"|"success"|"payment-error"} which
 */
function showResult(which) {
  el.resultPending.classList.toggle("hidden", which !== "pending");
  el.resultSuccess.classList.toggle("hidden", which !== "success");
  el.resultPaymentError.classList.toggle("hidden", which !== "payment-error");
}

/**
 * Перестраивает форму шага 2 и сводку шага 3 из текущего state.
 * Используется ТОЛЬКО после page reload (возврат с оплаты).
 * В нормальном flow step 2/3 заполняются через btnNext1/btnNext2.
 */
function rehydrateSteps() {
  if (!state.prices || !state.pages) return;

  // Шаг 1 — показать информацию о файле как если бы пользователь его только что загрузил
  if (state.fileName) {
    el.fileInfoName.textContent = state.fileName;
    el.fileInfoPages.textContent = `${state.pages} стр.`;
    el.fileInfo.classList.remove("hidden");
    el.uploadZone.classList.add("hidden");
    el.btnNext1.disabled = false;
    el.btnNext1.removeAttribute("aria-disabled");
  }

  // Шаг 2 — инициализировать форму и восстановить значения полей
  initPrintForm(
    {
      form: el.printForm, inputPages: el.inputPages, inputCopies: el.inputCopies,
      radiosColor: el.radiosColor, pagesError: el.pagesError, copiesError: el.copiesError,
      totalPagesDisplay: el.totalPagesDisplay,
      costValue: el.costValue,
    },
    state.prices,
    /** @type {number} */(state.pages),
    (params) => { state.printParams = params; },
    state.fileId ? getPdfUrl(state.fileId) : null,
  );
  if (state.printParams) {
    el.inputPages.value  = state.printParams.pages === "all" ? "" : state.printParams.pages;
    el.inputCopies.value = String(state.printParams.copies);
    el.radiosColor.forEach((r) => { r.checked = (r.value === state.printParams.color); });
    el.printForm.dispatchEvent(new Event("input", { bubbles: true }));
  }

  // Шаг 3 — сводка
  if (state.printParams) fillOrderSummary();
}

/**
 * Показывает сообщение об ошибке в блоке result-payment-error.
 * @param {string} [message]
 */
function setErrorDetail(message) {
  const detail = /** @type {HTMLElement} */ (document.getElementById("result-error-detail"));
  if (detail) detail.textContent = message ?? "";
}

/**
 * @returns {Promise<boolean>} true если страница открыта после редиректа с оплаты
 */
async function handlePaymentReturn() {
  const result = readPaymentReturn();
  if (!result) return false;

  clearPaymentParams();

  // Всегда восстанавливаем state — нужно и для cancelled (retry), и для success (polling).
  const saved = sessionStorage.getItem("printState");
  if (saved) {
    Object.assign(state, JSON.parse(saved));
    sessionStorage.removeItem("printState");
  }
  state.orderId = result.orderId;

  rehydrateSteps();
  goToStep(4);

  if (result.cancelled) {
    setErrorDetail("Оплата была отменена. Можно вернуться к шагу оплаты и попробовать снова.");
    showResult("payment-error");
    return true;
  }

  showResult("pending");
  setErrorDetail("");

  const pendingText = el.resultPending.querySelector("p");
  const statusMessages = {
    pending_payment: "Ожидаем подтверждение оплаты…",
    queued:          "Оплата подтверждена. Ждём свободного принтера…",
    printing:        "Печатаем документ…",
  };

  await pollOrderStatus(result.orderId, {
    onStatus: (status) => {
      if (pendingText && statusMessages[status]) pendingText.textContent = statusMessages[status];
    },
    onDone: (res) => {
      if (el.resultJobId) el.resultJobId.textContent = res.order_id;
      showResult("success");
    },
    onFailed: (res) => {
      setErrorDetail(res.error || "");
      showResult("payment-error");
    },
    onError: (err) => {
      setErrorDetail(err.message);
      showResult("payment-error");
    },
  });
  return true;
}

el.btnRetryPayment.addEventListener("click", () => goToStep(3));

el.btnNewOrder.addEventListener("click", () => {
  resetUpload();
  state.printParams = null;
  state.orderId = null;
  goToStep(1);
});

// ============================================================
// Инициализация
// ============================================================

(async () => {
  const wasPaymentReturn = await handlePaymentReturn();
  if (!wasPaymentReturn) goToStep(1);
})();
