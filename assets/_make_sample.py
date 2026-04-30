"""Генерирует web/assets/sample.pdf — реалистичный демо-документ для preview.
Запуск разово: python web/assets/_make_sample.py
Файл sample.pdf коммитится в репо.
"""
from pathlib import Path
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import cm
from reportlab.lib.enums import TA_JUSTIFY, TA_CENTER
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, PageBreak, Image,
)


# ─── Регистрация Roboto-подобного шрифта (с поддержкой кириллицы) ──
# Используем DejaVu Sans (установлен на большинстве Linux/Windows систем)
import platform, sys
SYSTEM = platform.system()
if SYSTEM == "Windows":
    candidates = [
        r"C:\Windows\Fonts\arial.ttf",
        r"C:\Windows\Fonts\segoeui.ttf",
    ]
elif SYSTEM == "Darwin":
    candidates = ["/Library/Fonts/Arial.ttf"]
else:
    candidates = ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"]
font_path = next((p for p in candidates if Path(p).exists()), None)
if not font_path:
    print("Не нашёл системный шрифт — попробуйте установить DejaVu/Arial")
    sys.exit(1)
pdfmetrics.registerFont(TTFont("Sans", font_path))


# ─── Стили ────────────────────────────────────────────────────────
styles = getSampleStyleSheet()
title = ParagraphStyle(
    "title", parent=styles["Heading1"],
    fontName="Sans", fontSize=22, spaceAfter=14, leading=28, alignment=TA_CENTER,
)
h2 = ParagraphStyle(
    "h2", parent=styles["Heading2"],
    fontName="Sans", fontSize=16, spaceBefore=14, spaceAfter=6, leading=20,
)
body = ParagraphStyle(
    "body", parent=styles["BodyText"],
    fontName="Sans", fontSize=11, leading=16, alignment=TA_JUSTIFY,
    spaceAfter=8,
)
caption = ParagraphStyle(
    "cap", parent=styles["BodyText"],
    fontName="Sans", fontSize=9, leading=12, alignment=TA_CENTER,
    textColor="#6b7280", spaceAfter=12,
)


# ─── Текст разных страниц ─────────────────────────────────────────
LOREM = (
    "В современном мире цифровых технологий студенты всё чаще обращаются "
    "к электронным библиотекам и онлайн-сервисам для подготовки своих "
    "работ. Однако необходимость в распечатанных материалах сохраняется: "
    "лекторы требуют печатные доклады, рефераты и курсовые работы для "
    "проверки. Автоматизация процесса заказа печати позволяет сэкономить "
    "время как студентам, так и сотрудникам библиотеки."
)

content = [
    # Стр. 1 — обложка
    Spacer(1, 4 * cm),
    Paragraph("Курсовая работа", title),
    Paragraph("Автоматизация очереди печати в университетской библиотеке", h2),
    Spacer(1, 6 * cm),
    Paragraph("Студент: Иванов И. И.", body),
    Paragraph("Группа: С222", body),
    Paragraph("Научный руководитель: Петров П. П.", body),
    Spacer(1, 4 * cm),
    Paragraph("Санкт-Петербург, 2026", caption),
    PageBreak(),

    # Стр. 2 — введение
    Paragraph("Введение", h2),
    Paragraph(LOREM, body),
    Paragraph(
        "Цель работы — спроектировать и реализовать веб-сервис, "
        "позволяющий студентам загружать Word-файлы, выбирать параметры "
        "печати, оплачивать заказ через платёжный шлюз и получать готовые "
        "распечатки в библиотеке без очередей.",
        body,
    ),
    Paragraph("Задачи исследования:", body),
    Paragraph("• Анализ существующих решений для автоматизации печати", body),
    Paragraph("• Проектирование архитектуры клиент-серверного приложения", body),
    Paragraph("• Разработка SPA на базе HTML/CSS/JavaScript", body),
    Paragraph("• Реализация серверной части на Python (FastAPI)", body),
    Paragraph("• Интеграция с платёжной системой YooKassa и принтером CUPS", body),
    PageBreak(),

    # Стр. 3 — теоретическая часть
    Paragraph("1. Теоретическая часть", h2),
    Paragraph(
        "При проектировании системы был использован подход Spec-Driven "
        "Development: все компоненты описаны через формальные "
        "спецификации (OpenAPI, интерфейсы модулей).", body,
    ),
    Paragraph(LOREM, body),
    Paragraph(LOREM, body),
    PageBreak(),

    # Стр. 4 — практическая часть
    Paragraph("2. Практическая реализация", h2),
    Paragraph(
        "Серверная часть реализована на Python 3.11 с использованием "
        "фреймворка FastAPI. Для конвертации Word-документов в PDF "
        "применяется LibreOffice headless. Подсчёт страниц выполняется "
        "через pikepdf. Печать осуществляется через CUPS API.", body,
    ),
    Paragraph(LOREM, body),
    Paragraph(LOREM, body),
    PageBreak(),

    # Стр. 5 — заключение
    Paragraph("Заключение", h2),
    Paragraph(
        "В ходе работы была спроектирована и реализована система "
        "автоматизации заказа печати документов. Тестирование показало, "
        "что предложенное решение значительно сокращает время "
        "обслуживания пользователей в библиотеке.", body,
    ),
    Paragraph(LOREM, body),
    Paragraph("Список литературы:", h2),
    Paragraph("1. ГОСТ 7.32-2017. Отчёт о научно-исследовательской работе.", body),
    Paragraph("2. Tiangolo S. FastAPI documentation, 2023.", body),
    Paragraph("3. CUPS Programming Manual. Apple Inc., 2024.", body),
]


out_path = Path(__file__).parent / "sample.pdf"
doc = SimpleDocTemplate(
    str(out_path),
    pagesize=A4,
    leftMargin=2.5 * cm, rightMargin=2.5 * cm,
    topMargin=2 * cm, bottomMargin=2 * cm,
    title="Sample Document — GUAP Print Demo",
)
doc.build(content)
print(f"Built {out_path} ({out_path.stat().st_size} bytes)")
