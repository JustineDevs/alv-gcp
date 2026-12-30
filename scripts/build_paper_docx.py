#!/usr/bin/env python3
"""Build the ALV-GCP publication artifact from repository evidence."""

from __future__ import annotations

import csv
import os
from pathlib import Path
from typing import Iterable, Sequence

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK, WD_LINE_SPACING
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Inches, Mm, Pt, RGBColor


ROOT = Path(__file__).resolve().parents[1]
PAPER = ROOT / "paper"
RESULTS = ROOT / "results"
OUT = PAPER / "ALV-GCP_Research_Paper_v0.1.docx"
NAVY = "0F172A"
SLATE = "1E293B"
MUTED = "64748B"
LIGHT = "F8FAFC"
RULE = "CBD5E1"
ACCENT = "2563EB"


def set_cell_shading(cell, fill: str) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = tc_pr.find(qn("w:shd"))
    if shd is None:
        shd = OxmlElement("w:shd")
        tc_pr.append(shd)
    shd.set(qn("w:fill"), fill)
    shd.set(qn("w:val"), "clear")


def set_cell_border(cell, **kwargs) -> None:
    tc = cell._tc
    tc_pr = tc.get_or_add_tcPr()
    borders = tc_pr.first_child_found_in("w:tcBorders")
    if borders is None:
        borders = OxmlElement("w:tcBorders")
        tc_pr.append(borders)
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        if edge not in kwargs:
            continue
        edge_data = kwargs.get(edge)
        tag = "w:{}".format(edge)
        element = borders.find(qn(tag))
        if element is None:
            element = OxmlElement(tag)
            borders.append(element)
        for key in ["val", "sz", "space", "color"]:
            if key in edge_data:
                element.set(qn("w:{}".format(key)), str(edge_data[key]))


def set_cell_margins(cell, top=90, start=110, bottom=90, end=110) -> None:
    tc = cell._tc
    tc_pr = tc.get_or_add_tcPr()
    tc_mar = tc_pr.first_child_found_in("w:tcMar")
    if tc_mar is None:
        tc_mar = OxmlElement("w:tcMar")
        tc_pr.append(tc_mar)
    for margin, value in (("top", top), ("start", start), ("bottom", bottom), ("end", end)):
        node = tc_mar.find(qn(f"w:{margin}"))
        if node is None:
            node = OxmlElement(f"w:{margin}")
            tc_mar.append(node)
        node.set(qn("w:w"), str(value))
        node.set(qn("w:type"), "dxa")


def set_repeat_table_header(row) -> None:
    tr_pr = row._tr.get_or_add_trPr()
    tbl_header = OxmlElement("w:tblHeader")
    tbl_header.set(qn("w:val"), "true")
    tr_pr.append(tbl_header)


def set_col_width(cell, width: float) -> None:
    cell.width = Inches(width)
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_w = tc_pr.find(qn("w:tcW"))
    if tc_w is None:
        tc_w = OxmlElement("w:tcW")
        tc_pr.append(tc_w)
    tc_w.set(qn("w:w"), str(int(width * 1440)))
    tc_w.set(qn("w:type"), "dxa")


def set_run_font(run, name: str, size: float, color: str | None = None, bold: bool | None = None) -> None:
    run.font.name = name
    run._element.rPr.rFonts.set(qn("w:eastAsia"), name)
    run.font.size = Pt(size)
    if color:
        run.font.color.rgb = RGBColor.from_string(color)
    if bold is not None:
        run.bold = bold


def configure_document(doc: Document) -> None:
    section = doc.sections[0]
    section.page_width = Inches(8.5)
    section.page_height = Inches(11)
    section.top_margin = Inches(0.85)
    section.bottom_margin = Inches(0.85)
    section.left_margin = Inches(0.85)
    section.right_margin = Inches(0.85)
    section.header_distance = Inches(0.35)
    section.footer_distance = Inches(0.35)
    section.different_first_page_header_footer = True

    normal = doc.styles["Normal"]
    normal.font.name = "Georgia"
    normal._element.rPr.rFonts.set(qn("w:eastAsia"), "Georgia")
    normal.font.size = Pt(10.5)
    normal.font.color.rgb = RGBColor.from_string(NAVY)
    normal.paragraph_format.line_spacing = 1.18
    normal.paragraph_format.space_after = Pt(6)
    normal.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY

    for style_name, size, color in (("Heading 1", 14, NAVY), ("Heading 2", 11.5, SLATE), ("Heading 3", 10.5, SLATE)):
        style = doc.styles[style_name]
        style.font.name = "Liberation Sans"
        style._element.rPr.rFonts.set(qn("w:eastAsia"), "Liberation Sans")
        style.font.size = Pt(size)
        style.font.bold = True
        style.font.color.rgb = RGBColor.from_string(color)
        style.paragraph_format.space_before = Pt(12 if style_name == "Heading 1" else 7)
        style.paragraph_format.space_after = Pt(4)
        style.paragraph_format.keep_with_next = True

    header = section.header
    p = header.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    r = p.add_run("ALV-GCP: Zero-Write-Tax Context & Grammar-Locked Decoding")
    set_run_font(r, "Liberation Sans", 8.5, MUTED)
    footer = section.footer
    fp = footer.paragraphs[0]
    fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = fp.add_run("Page ")
    set_run_font(r, "Liberation Sans", 8.5, MUTED)
    add_field(fp, "PAGE")
    r = fp.add_run(" of ")
    set_run_font(r, "Liberation Sans", 8.5, MUTED)
    add_field(fp, "NUMPAGES")


def add_field(paragraph, field: str) -> None:
    run = paragraph.add_run()
    fld_char1 = OxmlElement("w:fldChar")
    fld_char1.set(qn("w:fldCharType"), "begin")
    instr_text = OxmlElement("w:instrText")
    instr_text.set(qn("xml:space"), "preserve")
    instr_text.text = field
    fld_char2 = OxmlElement("w:fldChar")
    fld_char2.set(qn("w:fldCharType"), "end")
    run._r.append(fld_char1)
    run._r.append(instr_text)
    run._r.append(fld_char2)
    set_run_font(run, "Liberation Sans", 8.5, MUTED)


def add_title(doc: Document) -> None:
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_after = Pt(4)
    r = p.add_run("Zero-Write-Tax Context: Deterministic Active Vocabulary Induction and Retrieval-Compiled Grammar Decoding for Referentially Grounded Agents")
    set_run_font(r, "Liberation Sans", 18, NAVY, True)
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run("Justine Lupasi")
    set_run_font(r, "Liberation Sans", 10.5, SLATE, True)
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run("Repository: https://github.com/JustineDevs/alv-gcp")
    set_run_font(r, "Liberation Sans", 8.5, MUTED)
    p.paragraph_format.space_after = Pt(10)

    box = doc.add_table(rows=1, cols=1)
    box.alignment = WD_TABLE_ALIGNMENT.CENTER
    box.autofit = True
    cell = box.cell(0, 0)
    set_cell_shading(cell, LIGHT)
    set_cell_border(cell, left={"val": "single", "sz": "18", "color": ACCENT}, top={"val": "nil"}, bottom={"val": "nil"}, right={"val": "nil"})
    set_cell_margins(cell, top=140, start=180, bottom=140, end=180)
    p = cell.paragraphs[0]
    p.paragraph_format.space_after = Pt(4)
    r = p.add_run("Abstract. ")
    set_run_font(r, "Liberation Sans", 10.5, NAVY, True)
    r = p.add_run("ALV-GCP combines deterministic extraction, local SQLite retrieval, append-only aliases, and output constraints compiled from retrieved active symbols. Its write path uses 0 LLM tokens; append-only serialization measured 100.00% local prefix stability, versus 71.44% for a mutable-prefix ablation on the live stratified 100-task run and 7.65% in historical 500-task retrieval telemetry. A BPE break-even gate rejects low-frequency prose aliases, but does not guarantee whole-prompt savings: full ALV-GCP averaged 6,056.99 tokens versus 5,948.27 without aliasing on LongMemEval-S. In a 50-task local Gemma RAGTruth subset, same-model judging estimated 0.00% unsupported claims with grammar locking (0/50) and 12.00% without it (6/50). On LongMemEval-S, full-mode accuracy was 21%, 2 percentage points below SQLite FTS5 and no-grammar (23%); full and no-aliasing both scored 21%. These bounded results are exploratory signals, not general guarantees or official benchmark scores.")
    set_run_font(r, "Georgia", 10.5, NAVY)
    p = cell.add_paragraph()
    p.paragraph_format.space_after = Pt(0)
    r = p.add_run("Keywords: ")
    set_run_font(r, "Liberation Sans", 9, SLATE, True)
    r = p.add_run("deterministic memory · active vocabulary · KV-cache · constrained decoding · SQLite FTS5 · streaming de-aliasing")
    set_run_font(r, "Liberation Sans", 9, MUTED)
    doc.add_paragraph()


def add_heading(doc: Document, text: str, level: int = 1) -> None:
    p = doc.add_heading(text, level=level)
    p.paragraph_format.keep_with_next = True
    p.paragraph_format.widow_control = True


def add_para(doc: Document, text: str, bold_lead: str | None = None) -> None:
    p = doc.add_paragraph()
    if bold_lead and text.startswith(bold_lead):
        r = p.add_run(bold_lead)
        set_run_font(r, "Georgia", 10.5, NAVY, True)
        r = p.add_run(text[len(bold_lead):])
        set_run_font(r, "Georgia", 10.5, NAVY)
    else:
        r = p.add_run(text)
        set_run_font(r, "Georgia", 10.5, NAVY)
    p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    p.paragraph_format.line_spacing = 1.18


def add_bullets(doc: Document, items: Iterable[str]) -> None:
    for text in items:
        p = doc.add_paragraph(style="List Bullet")
        p.paragraph_format.left_indent = Inches(0.2)
        p.paragraph_format.space_after = Pt(2)
        r = p.add_run(text)
        set_run_font(r, "Georgia", 10.2, NAVY)


def add_code_block(doc: Document, title: str, code: str) -> None:
    p = doc.add_paragraph()
    p.paragraph_format.keep_with_next = True
    r = p.add_run(title)
    set_run_font(r, "Liberation Sans", 9, SLATE, True)
    table = doc.add_table(rows=1, cols=1)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    cell = table.cell(0, 0)
    set_cell_shading(cell, "F1F5F9")
    set_cell_border(cell, left={"val": "single", "sz": "8", "color": RULE}, top={"val": "single", "sz": "4", "color": RULE}, bottom={"val": "single", "sz": "4", "color": RULE}, right={"val": "single", "sz": "4", "color": RULE})
    set_cell_margins(cell, top=100, start=140, bottom=100, end=140)
    p = cell.paragraphs[0]
    p.paragraph_format.space_after = Pt(0)
    p.paragraph_format.line_spacing = 1.0
    for index, line in enumerate(code.splitlines()):
        if index:
            p.add_run().add_break()
        r = p.add_run(line)
        set_run_font(r, "Liberation Mono", 8.1, NAVY)


def add_table(doc: Document, title: str, headers: Sequence[str], rows: Sequence[Sequence[str]], numeric_columns: set[int] | None = None) -> None:
    numeric_columns = numeric_columns or set()
    p = doc.add_paragraph()
    p.paragraph_format.keep_with_next = True
    r = p.add_run(title)
    set_run_font(r, "Liberation Sans", 9.5, SLATE, True)
    table = doc.add_table(rows=1, cols=len(headers))
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = True
    table.style = "Table Grid"
    header = table.rows[0]
    set_repeat_table_header(header)
    for i, value in enumerate(headers):
        cell = header.cells[i]
        set_cell_shading(cell, SLATE)
        set_cell_margins(cell, top=110, start=90, bottom=110, end=90)
        set_cell_border(cell, bottom={"val": "single", "sz": "8", "color": SLATE}, top={"val": "nil"}, left={"val": "nil"}, right={"val": "nil"})
        cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.RIGHT if i in numeric_columns else WD_ALIGN_PARAGRAPH.LEFT
        r = p.add_run(value)
        set_run_font(r, "Liberation Sans", 8.4, "FFFFFF", True)
    for row_index, row_values in enumerate(rows):
        row = table.add_row()
        for i, value in enumerate(row_values):
            cell = row.cells[i]
            set_cell_shading(cell, LIGHT if row_index % 2 == 0 else "FFFFFF")
            set_cell_margins(cell, top=95, start=90, bottom=95, end=90)
            set_cell_border(cell, bottom={"val": "single", "sz": "4", "color": RULE}, top={"val": "nil"}, left={"val": "nil"}, right={"val": "nil"})
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.RIGHT if i in numeric_columns else WD_ALIGN_PARAGRAPH.LEFT
            r = p.add_run(str(value))
            set_run_font(r, "Liberation Sans", 8.2, NAVY)
    doc.add_paragraph().paragraph_format.space_after = Pt(0)


def read_csv(name: str) -> list[dict[str, str]]:
    with (RESULTS / name).open(newline="", encoding="utf-8") as handle:
        return list(csv.DictReader(handle))


def read_optional_csv(path: Path) -> list[dict[str, str]]:
    if not path.is_file():
        return []
    with path.open(newline="", encoding="utf-8") as handle:
        return list(csv.DictReader(handle))


def make_figures(benchmark: list[dict[str, str]], ablation: list[dict[str, str]]) -> tuple[Path, Path]:
    PAPER.mkdir(parents=True, exist_ok=True)
    fig, ax = plt.subplots(figsize=(11, 4.4), dpi=300)
    fig.patch.set_facecolor("white")
    stages = ["1  Deterministic\ningestion", "2  Append-only\nSQLite .alv.db", "3  KV-cache-safe\n$S_n$ prefix", "4  Retrieval-compiled\nmask + de-aliaser"]
    colors = ["#2563EB", "#0F766E", "#7C3AED", "#EA580C"]
    for i, (stage, color) in enumerate(zip(stages, colors)):
        x = i * 2.5
        ax.text(x, 0.5, stage, ha="center", va="center", fontsize=10, fontweight="bold", color="#0F172A", bbox=dict(boxstyle="round,pad=0.8", fc="#F8FAFC", ec=color, lw=2))
        if i < len(stages) - 1:
            ax.annotate("", xy=(x + 1.68, 0.5), xytext=(x + 1.05, 0.5), arrowprops=dict(arrowstyle="-|>", lw=2, color="#64748B"))
    ax.text(0, 0.02, "write_path_llm_tokens = 0", ha="center", fontsize=8.5, color="#64748B")
    ax.text(7.5, 0.02, "boundary-safe SSE flush on [DONE]", ha="center", fontsize=8.5, color="#64748B")
    ax.set_xlim(-1.2, 8.8); ax.set_ylim(-0.2, 1.2); ax.axis("off")
    fig.tight_layout()
    fig1 = PAPER / "fig1_architecture.png"
    fig.savefig(fig1, dpi=300, bbox_inches="tight")
    plt.close(fig)

    labels = ["full", "no grammar", "no aliasing", "mutable prefix"]
    rows = {item["ablation"]: item for item in ablation}
    compression = [float(rows[key]["saved_pct"]) for key in ("alv_gcp_full", "alv_gcp_no_grammar", "alv_gcp_no_aliasing", "alv_gcp_mutable_prefix")]
    kv = [float(rows[key]["kv_cache_hit_pct"]) for key in ("alv_gcp_full", "alv_gcp_no_grammar", "alv_gcp_no_aliasing", "alv_gcp_mutable_prefix")]
    cost = [float(rows[key]["write_path_llm_tokens"]) for key in ("alv_gcp_full", "alv_gcp_no_grammar", "alv_gcp_no_aliasing", "alv_gcp_mutable_prefix")]
    fig, axes = plt.subplots(1, 3, figsize=(11, 3.8), dpi=300)
    fig.patch.set_facecolor("white")
    palette = ["#2563EB", "#0F766E", "#94A3B8", "#EA580C"]
    for axis, values, title, ylabel in zip(axes, (cost, compression, kv), ("Write-path token cost", "Whole-prompt token savings", "Local prefix-byte stability"), ("LLM tokens", "%", "%")):
        bars = axis.bar(labels, values, color=palette, edgecolor="#0F172A", linewidth=0.4)
        axis.set_title(title, fontsize=9.5, fontweight="bold", color="#0F172A")
        axis.set_ylabel(ylabel, fontsize=8.5, color="#475569")
        axis.tick_params(axis="x", labelrotation=35, labelsize=7.5)
        axis.grid(axis="y", alpha=0.2)
        axis.set_axisbelow(True)
        for bar, value in zip(bars, values):
            axis.text(bar.get_x() + bar.get_width() / 2, value + (0.5 if value >= 0 else -0.5), f"{value:.2f}", ha="center", va="bottom" if value >= 0 else "top", fontsize=7.5)
    axes[0].set_ylim(0, 1)
    axes[1].set_ylim(min(0, min(compression) * 1.25), max(1, max(compression) * 1.25))
    axes[2].set_ylim(0, 110)
    fig.suptitle("ALV-GCP repository telemetry: four-way ablation", fontsize=11, fontweight="bold", color="#0F172A")
    fig.tight_layout(rect=(0, 0, 1, 0.93))
    fig2 = PAPER / "fig2_benchmarks.png"
    fig.savefig(fig2, dpi=300, bbox_inches="tight")
    plt.close(fig)
    return fig1, fig2


def add_figure(doc: Document, image: Path, caption: str) -> None:
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.add_run().add_picture(str(image), width=Inches(6.75))
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_after = Pt(8)
    r = p.add_run(caption)
    set_run_font(r, "Liberation Sans", 8.8, MUTED)


def main() -> None:
    benchmark = read_csv("alv_gcp_benchmark.csv")
    ablation = read_csv("alv_gcp_ablation.csv")
    retrieval = read_optional_csv(RESULTS / "longmemeval_s_pruned_2026_12_30" / "retrieval_summary.csv")
    stratified_live_rows = read_optional_csv(RESULTS / "longmemeval_gemma12b_stratified_100" / "summary.csv")
    live_rows = stratified_live_rows or read_optional_csv(RESULTS / "longmemeval_local_gemma_20_verified" / "summary.csv")
    hybrid_rows = read_optional_csv(RESULTS / "longmemeval_hybrid_retrieval_100.csv")
    industry_rows = read_optional_csv(RESULTS / "industry_summary.csv")
    fig1, fig2 = make_figures(benchmark, ablation)
    doc = Document()
    configure_document(doc)
    add_title(doc)

    add_heading(doc, "1. Introduction")
    add_para(doc, "Long-horizon agents face a trade-off among context volume, memory-write cost, and grounded references. ALV-GCP uses Tree-sitter AST parsing, deterministic JSON walking, statistical n-grams, and bi-temporal SQLite instead of LLM-based memory writes. Its deterministic write path spends 0 LLM tokens, and ascending symbol IDs preserve prior prefix bytes: the full mode measured 100.00% local prefix stability. The mutable-prefix ablation measured 71.44% on the live stratified 100-task LongMemEval run and 7.65% in historical 500-task retrieval telemetry; these are local serialization measurements, not provider KV-cache telemetry.")
    add_para(doc, "The protocol's central invariant is operational rather than aspirational: Tree-sitter AST extraction, deterministic JSON walking, statistical n-gram promotion, SQLite retrieval, and cl100k_base accounting occur without an LLM call. The current repository fixture reports C_write = 0 write-path LLM tokens and 100.00% local prefix stability. Whole-prompt accounting includes a cl100k_base estimate of the serialized JSON Schema: the full mode is 105 raw versus 122 compiled tokens (-16.19% savings), no-grammar is 60 tokens, and no-aliasing is 286 tokens because its schema enumerates canonical names. This tiny fixture shows schema overhead, not reader-LLM accuracy or an ALV compression win.")
    add_para(doc, "A cl100k_base break-even gate admits an alias only when repeated occurrences repay its dictionary definition. Unit tests show low-frequency prose candidates are omitted, while repeated code paths can be admitted. The deterministic six-domain industry fixture reports 7.07%–14.03% mean runtime context compression for ALV-GCP. These synthetic results are not repository-scale AST evaluation: the live SWE-bench subset contains issue text only, shows 0.64% mean context compression, and has no patch-resolution or AST-recall score. Whole-prompt savings also remain unproven on prose; LongMemEval full mode averaged 6,056.99 tokens versus 5,948.27 in the no-aliasing mode because schema and instruction overhead remain.")
    add_para(doc, "On 50 local RAGTruth tasks, same-model Gemma judging estimated 0.00% unsupported claims for full ALV-GCP (0/50) and 12.00% without grammar locking (6/50); the SQLite baseline also scored 0/50. On the stratified 100-task LongMemEval-S slice, full ALV-GCP scored 21% versus 23% for SQLite FTS5 and no-grammar, while full and no-aliasing tied at 21%. These measurements are exploratory referential-grounding signals, not evidence of general hallucination prevention or logical correctness.")

    add_para(doc, "ALV-GCP closes the loop between retrieval and decoding. Active symbols with valid_to IS NULL are compiled into a JSON enum or equivalent CFG terminal set; streamed output is passed through a prefix-buffered StreamDeAliaser, which holds a trailing $, $S, or $S<digits> across transport boundaries and flushes at [DONE]. This couples compact context delivery to an explicit out-of-vocabulary rejection surface.")
    add_heading(doc, "Contributions", level=2)
    add_bullets(doc, [
        "A bi-temporal, append-only SQLite/FTS5 state model whose symbol IDs and serialized prefix rows never reorder.",
        "A deterministic aliasing path with a cl100k_base threshold of three tokens, longest-first substitution, and a negative-compression guard.",
        "A retrieval-compiled schema/grammar interface that caps active enum terminals at 100 symbols and excludes invalidated rows.",
        "A reproducible benchmark and four-way ablation runner that isolates grammar lock, aliasing, and mutable-prefix effects offline.",
    ])

    add_heading(doc, "2. Related Work")
    add_para(doc, "The repository's research synthesis positions ALV-GCP against five adjacent families. Mem0 and Graphiti represent memory systems that use consolidation or graph updates to retain conversational state; OMEGA represents a local-first lexical/relational direction; DKB motivates deterministic structural indexing; and Focus and LLM-KB illustrate agent-managed or model-mediated knowledge stores. These systems differ in write-path cost, persistence model, and whether output constraints are derived from retrieval. ALV-GCP's claim is narrower: deterministic indexing and a grammar derived from V_active can be composed without introducing an external graph or vector service.")
    add_para(doc, "For compression, zip2zip and CoVE motivate learned or model-adjacent compact representations, while CompLLM emphasizes the value of reusable prompt segments. ALV-GCP takes a provider-agnostic alternative: aliases are prompt macros, not tokenizer-weight modifications, and the immutable dictionary header is serialized by ascending symbol_id. For faithfulness evaluation, RAGTruth and HALC-Bench are relevant external evaluation families. This repository includes a 50-task live RAGTruth subset judged by the same local reader model; it is an exploratory unsupported-claim estimate, not the corpus word-span annotation score.")
    add_para(doc, "The design also complements constrained-decoding systems such as Outlines, Guidance, and LLGuidance. Their schemas or grammars enforce structure; ALV-GCP adds an epistemic source for the allowed terminals by compiling the retrieved active subgraph. The result is a protocol boundary between evidence selection and generation rather than a claim that syntax enforcement alone proves factuality.")

    add_heading(doc, "3. Methodology & Formal Protocol Specification")
    add_heading(doc, "3.1 Deterministic write path and state", level=2)
    add_para(doc, "A single .alv.db file stores symbols and event_edges under WAL and foreign-key enforcement. INSERT OR IGNORE establishes symbol identity; invalidation updates only valid_to. The canonical string, kind, token_len, valid_from, and symbol_id are never rewritten. This makes the dictionary a monotonic event log suitable for prefix reuse rather than a cache that can be compacted in place.")
    add_code_block(doc, "Listing 1. Portable .alv.db DDL (PROTOCOL.md).", """PRAGMA journal_mode = WAL;\nPRAGMA foreign_keys = ON;\n\nCREATE TABLE symbols (\n  symbol_id INTEGER PRIMARY KEY AUTOINCREMENT,\n  canonical TEXT NOT NULL, kind TEXT NOT NULL,\n  token_len INTEGER NOT NULL CHECK(token_len >= 3),\n  valid_from INTEGER NOT NULL, valid_to INTEGER DEFAULT NULL,\n  is_aliased INTEGER NOT NULL DEFAULT 0, acl_scope TEXT NOT NULL DEFAULT 'public',\n  UNIQUE(canonical, acl_scope)\n);\n\nCREATE TABLE event_edges (\n  edge_id INTEGER PRIMARY KEY AUTOINCREMENT,\n  src_id INTEGER NOT NULL REFERENCES symbols(symbol_id),\n  rel_type TEXT NOT NULL, dst_id INTEGER NOT NULL REFERENCES symbols(symbol_id),\n  seq_id INTEGER NOT NULL, payload TEXT NOT NULL,\n  acl_scope TEXT NOT NULL DEFAULT 'public',\n  parent_edge_id INTEGER REFERENCES event_edges(edge_id)\n);\n\nCREATE VIRTUAL TABLE edges_fts USING fts5(\n  payload, content='event_edges', content_rowid='edge_id'\n);\nCREATE VIRTUAL TABLE symbols_vec USING vec0(\n  symbol_id INTEGER PRIMARY KEY, embedding float[384]\n);""")
    add_heading(doc, "3.2 Active vocabulary and prefix stability", level=2)
    add_para(doc, "Let T_raw be the tokenized dynamic payload and T_ALV the payload after eligible canonical strings are substituted. The reported compression ratio is rho = 1 - T_ALV / T_raw. A symbol is eligible only when its cl100k_base token length is at least three and |canonical| > |$S_id|. Candidate strings are ordered by decreasing character length, preventing a shorter substring from consuming a longer identifier.")
    add_para(doc, "Let P_t denote the system prompt plus [ACTIVE_VOCABULARY_TABLE] at turn t. Prefix stability is H_KV(P_t, P_{t+1}) = |LCP(P_t, P_{t+1})| / |P_t|. ALV-GCP serializes all rows in symbol_id ASC order, including invalidated rows, so appending new symbols extends the prefix without mutating earlier bytes. The mutable-prefix ablation deliberately sorts canonical strings alphabetically to expose the resulting invalidation penalty.")
    add_heading(doc, "3.3 Retrieval-compiled grammar and streaming", level=2)
    add_para(doc, "The retriever sanitizes FTS5 operators, executes BM25 lexical matching, expands one relational hop, and filters the active subgraph by valid_to IS NULL. The compiler injects the first 100 active symbols into the referenced_symbols enum. A grammar mask can be expressed as M_t(v) = 1[v in G(V_active, state_t)], where G is the JSON-schema or CFG language and v is a candidate token at decoding step t. Tokens that would produce an entity outside V_active are not admitted by the compiled output contract.")
    add_para(doc, "Conversation turns are indexed as separate event edges. Candidates are traversed in ascending FTS5 BM25 score order, and whole snippets are greedily admitted while their cl100k_base token count plus separator cost remains at or below ALV_MAX_CONTEXT_TOKENS (default 6,000). The cap bounds retrieved-history snippets, not the vocabulary prefix, instructions, or question. This distinction is necessary when interpreting context-token and whole-prompt telemetry.")
    add_code_block(doc, "Listing 2. Boundary-safe StreamDeAliaser (repository implementation).", """push(chunk):\n  buffer += chunk\n  while buffer has characters:\n    emit ordinary characters\n    hold trailing '$', '$S', or '$S<digits>'\n    when a non-digit delimiter follows, expand $S<digits>\n  retain the unconsumed suffix\n\nflush():\n  expand a complete buffered $S<digits> at EOF\n  clear the buffer\n\nProxy invariant: call flush() before completing the [DONE] SSE frame.""")
    add_figure(doc, fig1, "Figure 1. ALV-GCP closed loop: deterministic ingestion produces append-only SQLite state; the immutable prefix carries aliases into a retrieval-compiled grammar and a boundary-safe streaming return path.")

    add_heading(doc, "4. Experimental Setup & Empirical Evaluation")
    add_para(doc, "The included benchmark fixture is an offline deterministic run of the released TypeScript runner. It measures cl100k_base token counts for the sample tasks, reports write-path LLM tokens explicitly as zero, and computes exact local prefix stability from serialized prefixes. It is not a claim of SWE-bench Verified or LongMemEval-S task accuracy. scripts/prepare_datasets.py normalizes those official records into BenchmarkTask JSONL when the optional HuggingFace datasets package and the relevant dataset identifiers are supplied.")
    b = benchmark[0]
    add_table(doc, "Table 1. Architecture and benchmark comparison of 2026 agent-context systems (qualitative protocol comparison; repository synthesis).", ["System", "Write path", "State / retrieval", "Prefix contract", "Output grounding"], [
        ["Maximem", "Model-mediated memory", "Long-context memory", "Not specified here", "Not specified here"],
        ["OMEGA", "Local lexical/relational", "Embedded or local retrieval", "Not specified here", "Retrieval-oriented"],
        ["Mastra", "Framework-managed", "Application memory", "Application-dependent", "Tool/schema dependent"],
        ["Mem0", "LLM extraction/consolidation", "Memory records", "Mutable memory", "Not inherently retrieval-compiled"],
        ["DKB", "Deterministic structural", "AST-derived graphs", "Not specified here", "Indexing-focused"],
        ["Graphiti", "Temporal graph updates", "Bi-temporal graph", "Graph state mutable", "Not inherently enum-locked"],
        ["Focus", "Agent-managed context", "Agent memory", "Agent-dependent", "Generation-dependent"],
        ["LLM-KB", "Model-mediated knowledge", "Knowledge base", "Implementation-dependent", "Generation-dependent"],
        ["ALV-GCP", "Deterministic; 0 LLM tokens", "SQLite + FTS5 + edges", "Append-only $S_n prefix", "V_active enum / CFG"],
    ])
    add_table(doc, "Table 2. Primary empirical telemetry parsed from results/alv_gcp_benchmark.csv (offline --dry-run deterministic telemetry; not a live reader-LLM run).", ["Write-path LLM tokens", "Raw cl100k tokens", "Compressed cl100k tokens", "Saved (%)", "KV hit (%)"], [[b["write_path_llm_tokens"], b["raw_tokens"], b["compressed_tokens"], b["saved_pct"], b["kv_cache_hit_pct"]]], {0, 1, 2, 3, 4})
    add_table(doc, "Table 3. Four-way ablation parsed from results/alv_gcp_ablation.csv (offline --dry-run deterministic telemetry).", ["Ablation", "Write tokens", "Raw", "Compressed", "Saved (%)", "KV hit (%)", "Grammar"], [[r["ablation"], r["write_path_llm_tokens"], r["raw_tokens"], r["compressed_tokens"], r["saved_pct"], r["kv_cache_hit_pct"], r["grammar_locked"]] for r in ablation], {1, 2, 3, 4, 5})
    add_figure(doc, fig2, "Figure 2. Deterministic fixture telemetry across four ablations. Negative token savings remain visible; prefix stability is a local serialization measurement, not a provider cache-hit report.")
    if retrieval:
        selected_modes = {"raw_context", "sqlite_fts5", "alv_gcp_full", "alv_gcp_no_aliasing"}
        retrieval_rows = [row for row in retrieval if row["mode"] in selected_modes]
        add_table(doc, "Table 4. Historical v0.1 LongMemEval-S retrieval-only telemetry (500 tasks per mode; no model calls). ALV_MAX_CONTEXT_TOKENS=6,000 limits retrieved history, not total prompt tokens.", ["Mode", "Tasks", "Mean context tokens", "Context reduction (%)", "Mean prompt tokens", "Answer-session recall (%)", "Prefix stability (%)"], [[row["mode"], row["tasks"], row["mean_context_tokens"], row["mean_context_compression_vs_raw_pct"], row["mean_prompt_tokens"], row["mean_answer_session_recall_pct"], row["mean_prefix_stability_pct"]] for row in retrieval_rows], {1, 2, 3, 4, 5, 6})
        full = next(row for row in retrieval if row["mode"] == "alv_gcp_full")
        add_para(doc, f"The full ALV-GCP mode reduced retrieved-history tokens by {full['mean_context_compression_vs_raw_pct']}% on average and reduced whole-prompt tokens by {full['mean_prompt_compression_vs_raw_pct']}%. Annotated answer-session recall was {full['mean_answer_session_recall_pct']}%; this is a retrieval coverage diagnostic, not QA accuracy. Source: results/longmemeval_s_pruned_2026_12_30/retrieval_summary.csv.")
    if live_rows:
        selected_live = [row for row in live_rows if ":" not in row["group"]]
        n = selected_live[0]["count"] if selected_live else "0"
        source_dir = "results/longmemeval_gemma12b_stratified_100" if stratified_live_rows else "results/longmemeval_local_gemma_20_verified"
        add_table(doc, f"Table 5. Local Gemma model-as-judge LongMemEval-S run (n={n} per mode; raw_context skipped). Same-model judgments are exploratory, not official benchmark scores.", ["Mode", "Accuracy (%)", "Correct / n", "Mean context tokens", "Mean prompt tokens", "Reader", "Judge"], [[row["group"], row["accuracy_pct"], f"{round(float(row['accuracy_pct']) * int(row['count']) / 100)} / {row['count']}", row["mean_context_tokens"], row["mean_prompt_tokens"], row["reader_model"], row["judge_model"]] for row in selected_live], {1, 2, 3, 4})
        add_para(doc, f"This live run used local gemma-4-12B-Q4_0 for both response generation and same-model judging. The selection is stratified across LongMemEval question types when the 100-task run is present. These estimates are not independent or official leaderboard scores. Source: {source_dir}/summary.csv.")
        full_live = next((row for row in selected_live if row["group"] == "alv_gcp_full"), None)
        sqlite_live = next((row for row in selected_live if row["group"] == "sqlite_fts5"), None)
        no_grammar_live = next((row for row in selected_live if row["group"] == "alv_gcp_no_grammar"), None)
        if full_live and sqlite_live and no_grammar_live:
            add_para(doc, f"Observed LongMemEval-S accuracy was {full_live['accuracy_pct']}% for full ALV-GCP, {sqlite_live['accuracy_pct']}% for SQLite FTS5, and {no_grammar_live['accuracy_pct']}% without grammar locking. Full ALV-GCP did not improve this sample; the same-model judge and 32.05% answer-session recall limit interpretation.")
    external_table_number = 6
    for family, label in (("swebench", "SWE-bench Verified context-reader subset"), ("ragtruth", "RAGTruth QA subset")):
        external_rows = read_optional_csv(RESULTS / f"external_{family}.csv")
        live_external = [row for row in external_rows if row.get("evaluation_mode") == "live-reader-llm"]
        if not live_external:
            continue
        mode_rows: list[list[str]] = []
        for mode in sorted({row["mode"] for row in live_external}):
            selected = [row for row in live_external if row["mode"] == mode]
            def mean_metric(key: str) -> str:
                values = [float(row[key]) for row in selected if row.get(key, "NA") != "NA"]
                return f"{sum(values) / len(values):.2f}" if values else "NA"
            mode_rows.append([mode, str(len(selected)), mean_metric("runtime_compression_pct"), mean_metric("whole_prompt_tokens"), mean_metric("whole_prompt_compression_pct"), mean_metric("entity_hallucination_pct"), str(sum(row.get("reader_status") == "error" for row in selected))])
        add_table(doc, f"Table {external_table_number}. {label} live telemetry (local model; reader output is exploratory and task success is not official benchmark performance).", ["Mode", "Tasks", "Mean context savings (%)", "Mean whole-prompt tokens", "Mean prompt savings (%)", "Mean judge-estimated unsupported claims (%)", "Errors"], mode_rows, {1, 2, 3, 4, 5, 6})
        add_para(doc, f"Source: results/external_{family}.csv. SWE-bench rows evaluate issue-text context/reader behavior only; they do not execute patches or the official SWE-bench test harness. RAGTruth faithfulness is estimated by the same local reader model and is not the corpus's human word-span annotation score.")
        external_table_number += 1

    if hybrid_rows:
        add_table(doc, "Table 8. Zero-API retrieval routing ablation on the exact 100 LongMemEval-S task IDs from the live run.", ["Routing mode", "Tasks", "Answer-session recall (%)", "Mean retrieved tokens", "Mean retrieval latency (ms)"], [[row["mode"], row["task_count"], row["answer_session_recall_pct"], row["mean_retrieved_tokens"], row["retrieval_latency_ms"]] for row in hybrid_rows], {1, 2, 3, 4})
        add_para(doc, "The local quantized embedder runs after explicit cache preparation; runtime remote model loading is disabled. No reader LLM is called. The hybrid mode reduced answer-session recall by 1.63 percentage points and added 3.905 ms mean retrieval latency on this slice. The timing includes query embedding but excludes ingestion and symbol embedding. Source: results/longmemeval_hybrid_retrieval_100.csv.")

    if industry_rows:
        selected_industry = [row for row in industry_rows if row["mode"] in {"sqlite_fts5", "alv_gcp"}]
        add_table(doc, "Table 9. Deterministic generated multi-industry hard-suite summary (five tasks per industry; not production repository workloads).", ["Industry", "Mode", "Tasks", "Runtime compression (%)", "Temporal accuracy (%)", "Entity hallucination (%)"], [[row["industry_short"], row["mode"], row["tasks"], f"{float(row['runtime_compression_pct']):.2f}", f"{float(row['temporal_accuracy_pct']):.2f}", f"{float(row['entity_hallucination_pct']):.2f}"] for row in selected_industry], {2, 3, 4, 5})
        add_para(doc, "These are deterministic synthetic fixture checks, not live model outputs. Across six domains, ALV-GCP averaged 10.65% context compression versus 2.90% for SQLite FTS5; temporal and entity checks are generated-task invariants. Source: results/industry_summary.csv.")

    add_heading(doc, "5. Cross-Industry Applications & Deployment Architecture")
    add_para(doc, "The Matrix.md inventory maps the same protocol boundary to six operational domains. In each case, the deterministic extractor defines what may enter V_active, and the grammar compiler defines what the model may reference in structured output. The protocol does not make domain decisions; it makes the provenance and admissible identifier set explicit.")
    add_table(doc, "Table 10. Cross-industry deterministic grounding matrix (MATRIX.md).", ["Domain", "Deterministic identifiers", "Grounding guarantee"], [
        ["Software engineering", "Files, functions, imports, cloud resource IDs", "No fabricated repository references"],
        ["Workflow automation / n8n", "Endpoint paths, payload keys, node IDs", "Only verified workflow nodes may be wired"],
        ["FinTech / Web3", "Contract addresses, selectors, ledger IDs", "No invented on-chain identifiers"],
        ["Healthcare / FHIR", "Encounter IDs, medication and billing codes", "Outputs stay within retrieved clinical vocabulary"],
        ["Legal / compliance", "Clause IDs, citations, defined parties", "Superseded or unknown references remain excluded"],
        ["E-commerce / ERP", "SKUs, warehouses, tracking IDs", "No fabricated inventory or shipment IDs"],
    ])
    add_para(doc, "Deployment is intentionally small: a process owns the .alv.db file, the Hono proxy forwards OpenAI-compatible requests, and the stdio MCP server exposes ingestion, subgraph query, and entity verification tools. No Docker requirement, cloud graph, vector server, or background daemon is part of the protocol. The single-file state boundary is therefore suitable for a workstation, a CI worker, or a per-tenant local service.")

    add_heading(doc, "6. Limitations, Threats to Validity & Future Work")
    add_para(doc, "The fixture benchmark and ablation CSVs are deterministic local telemetry, not task success or hallucination-rate measurements. LongMemEval retrieval telemetry is reported separately from the live reader run: the 6,000-token cap applies to retrieved snippets, not the whole prompt, and answer-session recall is a coverage diagnostic. The live LongMemEval run uses a single local reader and same-model judge; it therefore estimates model-as-judge accuracy for the selected sample and is neither an independent nor official leaderboard score. SWE-bench context-reader rows do not establish patch resolution; that requires its official test-based harness. RAGTruth same-model faithfulness estimates must not be represented as corpus annotation scores.")
    add_para(doc, "Remaining evaluation limits include same-model judging bias, local-model dependence, a finite stratified LongMemEval sample, and absence of official SWE-bench patch-resolution evaluation. Prefix-byte stability measures local serialization rather than provider KV-cache reuse. Grammar constraints limit structured identifier references but do not prove the logical correctness of free text. These boundaries scope the results and define the next validation work.")

    add_heading(doc, "7. Conclusion")
    add_para(doc, "ALV-GCP combines deterministic writes, ACL-filtered SQLite state, local semantic-lexical retrieval, parent-section rollups, workload-adaptive alias admission, bounded prompt construction, and retrieval-derived output constraints. The fixture telemetry confirms zero write-path LLM tokens; benchmark-specific accuracy and token results are reported separately with their data source and judging limitations. Local prefix stability is not provider cache telemetry, and referential constraints are not a guarantee of general reasoning correctness.")

    add_heading(doc, "References")
    refs = [
        "ALV-GCP repository. SPEC.md, PROTOCOL.md, RESEARCH.md, MATRIX.md, README.md, and results/*.csv. v0.1.0.",
        "Mem0. Repository research synthesis in RESEARCH.md; LLM-assisted memory extraction and consolidation family.",
        "Graphiti. Repository research synthesis in RESEARCH.md; bi-temporal graph memory family.",
        "DKB and OMEGA. Repository research synthesis in RESEARCH.md; deterministic indexing and local lexical/relational retrieval families.",
        "zip2zip, CoVE, and CompLLM. Repository research synthesis in RESEARCH.md; vocabulary adaptation and prompt-compaction families.",
        "RAGTruth. The included local n=50 subset reports same-model judge estimates only; it is not scored against the corpus word-span annotations.",
        "Outlines, Guidance, and LLGuidance. Constrained decoding systems referenced in RESEARCH.md for schema and CFG compilation context.",
    ]
    for ref in refs:
        p = doc.add_paragraph(style="List Number")
        p.paragraph_format.left_indent = Inches(0.2)
        r = p.add_run(ref)
        set_run_font(r, "Georgia", 9.5, NAVY)

    doc.core_properties.title = "Zero-Write-Tax Context: Deterministic Active Vocabulary Induction and Retrieval-Compiled Grammar Decoding for Referentially Grounded Agents"
    doc.core_properties.author = "Justine Lupasi"
    doc.core_properties.subject = "Deterministic active vocabulary and retrieval-compiled grammar decoding"
    doc.save(OUT)

    section_names = [
        "1. Introduction", "2. Related Work", "3. Methodology & Formal Protocol Specification",
        "4. Experimental Setup & Empirical Evaluation", "5. Cross-Industry Applications & Deployment Architecture",
        "6. Limitations, Threats to Validity & Future Work", "7. Conclusion", "References",
    ]
    print(f"output={OUT}")
    print(f"bytes={OUT.stat().st_size}")
    print("section_audit:")
    for index, name in enumerate(section_names, 1):
        print(f"  {index:02d} | {name} | included")
    print("table_audit:")
    print("  Table 1 | 9 systems | included")
    print("  Table 2 | parsed primary CSV | included")
    print(f"  Table 3 | {len(ablation)} ablation rows | included")
    print(f"  Table 4 | {len(retrieval)} LongMemEval-S modes | included" if retrieval else "  Table 4 | LongMemEval-S retrieval CSV absent | omitted")
    print("  Table 5 | live local Gemma QA rows | included" if live_rows else "  Table 5 | local Gemma QA CSV absent | omitted")
    for table_number, family in ((6, "swebench"), (7, "ragtruth")):
        external_rows = read_optional_csv(RESULTS / f"external_{family}.csv")
        live_external = [row for row in external_rows if row.get("evaluation_mode") == "live-reader-llm"]
        print(f"  Table {table_number} | {len(live_external)} live {family} rows | included" if live_external else f"  Table {table_number} | live {family} rows absent | omitted")
    print(f"  Table 8 | {len(hybrid_rows)} hybrid-routing rows | included" if hybrid_rows else "  Table 8 | hybrid retrieval CSV absent | omitted")
    print(f"  Table 9 | {len([row for row in industry_rows if row['mode'] in {'sqlite_fts5', 'alv_gcp'}])} deterministic industry rows | included" if industry_rows else "  Table 9 | industry summary CSV absent | omitted")
    print("  Table 10 | 6-industry grounding matrix | included")
    print("figure_audit:")
    for figure in (fig1, fig2):
        print(f"  {figure.name} | {figure.stat().st_size} bytes | 300 DPI PNG | embedded")
    print("page_audit: dynamic PAGE/NUMPAGES fields embedded; US Letter with 0.85-inch margins")


if __name__ == "__main__":
    main()
