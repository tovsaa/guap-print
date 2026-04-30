/**
 * @fileoverview Логика загрузки файла: валидация, drag-and-drop, прогресс, UI.
 */

import { uploadFile } from "./api-client.js";

// В demo разрешаем также PDF — для рендера реальных страниц на клиенте
// без сервера. В production на сервере остаётся только .doc/.docx.
const DEMO_MODE = typeof window !== "undefined"
  ? new URLSearchParams(window.location.search).has("demo")
  : false;

const ALLOWED_MIME = [
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ...(DEMO_MODE ? ["application/pdf"] : []),
];
const ALLOWED_EXT = DEMO_MODE
  ? [".doc", ".docx", ".pdf"]
  : [".doc", ".docx"];
const MAX_SIZE_MB = 50;
const MAX_SIZE_BYTES = MAX_SIZE_MB * 1024 * 1024;

/**
 * @typedef {Object} UploadResult
 * @property {string} fileId
 * @property {number} pages
 * @property {string} fileName
 */

/**
 * @typedef {Object} ValidationResult
 * @property {boolean}       ok
 * @property {string|null}   error
 */

/**
 * Валидирует файл по MIME-типу и размеру.
 * Pure функция — удобно тестировать независимо от DOM.
 *
 * @param {File} file
 * @returns {ValidationResult}
 */
export function validateFile(file) {
  if (!file) return { ok: false, error: "Файл не выбран" };

  // Расширение (некоторые браузеры могут дать пустой MIME, полагаемся на имя)
  const name = (file.name || "").toLowerCase();
  const hasAllowedExt = ALLOWED_EXT.some((ext) => name.endsWith(ext));
  const hasAllowedMime = ALLOWED_MIME.includes(file.type);

  if (!hasAllowedExt && !hasAllowedMime) {
    return { ok: false, error: "Поддерживаются только файлы .doc и .docx" };
  }

  if (file.size > MAX_SIZE_BYTES) {
    return { ok: false, error: `Максимальный размер файла — ${MAX_SIZE_MB} МБ` };
  }

  if (file.size === 0) {
    return { ok: false, error: "Файл пустой" };
  }

  return { ok: true, error: null };
}

/**
 * Инициализирует загрузчик: drag-and-drop, клик по зоне, input[type=file].
 *
 * @param {object}                                 elements
 * @param {HTMLElement}                            elements.zone         - Drop-зона
 * @param {HTMLInputElement}                       elements.input        - <input type="file">
 * @param {HTMLElement}                            elements.progress     - Контейнер прогресса
 * @param {HTMLElement}                            elements.progressBar  - Прогресс-бар (width = N%)
 * @param {HTMLElement}                            elements.progressText - Текст "N%"
 * @param {HTMLElement}                            elements.fileInfo     - Карточка с именем файла и страницами
 * @param {HTMLElement}                            elements.fileInfoName
 * @param {HTMLElement}                            elements.fileInfoPages
 * @param {HTMLButtonElement}                      elements.btnNext      - Кнопка "Далее"
 * @param {(result: UploadResult) => void}         onSuccess
 * @param {(message: string) => void}              onError
 */
export function initUpload(elements, onSuccess, onError) {
  const {
    zone, input, progress, progressBar, progressText,
    fileInfo, fileInfoName, fileInfoPages, btnNext,
  } = elements;

  // Клик по drop-зоне → открыть диалог выбора файла
  zone.addEventListener("click", () => input.click());

  zone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      input.click();
    }
  });

  // Drag-and-drop
  zone.addEventListener("dragover", (e) => {
    e.preventDefault();
    zone.classList.add("upload-zone--dragover");
  });

  zone.addEventListener("dragleave", () => {
    zone.classList.remove("upload-zone--dragover");
  });

  zone.addEventListener("drop", async (e) => {
    e.preventDefault();
    zone.classList.remove("upload-zone--dragover");
    const file = e.dataTransfer?.files?.[0];
    if (file) await handleFile(file);
  });

  // Выбор через <input>
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (file) await handleFile(file);
  });

  async function handleFile(file) {
    const validation = validateFile(file);
    if (!validation.ok) {
      onError(validation.error || "Некорректный файл");
      return;
    }

    // UI: скрыть зону, показать прогресс, заблокировать "Далее"
    zone.classList.add("hidden");
    progress.classList.remove("hidden");
    fileInfo.classList.add("hidden");
    btnNext.disabled = true;
    btnNext.setAttribute("aria-disabled", "true");

    setProgress(0);

    try {
      const result = await uploadFile(file, setProgress);

      // Показываем информацию о файле
      fileInfoName.textContent  = file.name;
      fileInfoPages.textContent = `${result.pages} стр.`;
      progress.classList.add("hidden");
      fileInfo.classList.remove("hidden");
      btnNext.disabled = false;
      btnNext.removeAttribute("aria-disabled");

      onSuccess({
        fileId:   result.file_id,
        pages:    result.pages,
        fileName: file.name,
      });
    } catch (err) {
      // Восстановить зону
      progress.classList.add("hidden");
      zone.classList.remove("hidden");
      input.value = "";
      onError(err instanceof Error ? err.message : "Ошибка загрузки файла");
    }
  }

  function setProgress(percent) {
    progressBar.style.width = `${percent}%`;
    progressText.textContent = `${percent}%`;
  }
}
