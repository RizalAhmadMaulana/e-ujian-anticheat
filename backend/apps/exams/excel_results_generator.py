import io
from datetime import datetime
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from django.utils import timezone
from apps.accounts.models import SchoolSetting
from apps.exams.models import Question


def _matches_status_filter(row_status, status_filter):
    if not status_filter or str(status_filter).strip().upper() == 'ALL':
        return True
    st_filter = str(status_filter).strip().upper()
    if st_filter == 'SUBMITTED':
        return row_status == 'SUBMITTED'
    if st_filter in ('WORKING', 'IN_PROGRESS'):
        return row_status in ('WORKING', 'LOCKED_VIOLATION')
    return row_status == st_filter


def _format_duration_minutes(started_iso, finished_iso):
    if not started_iso or not finished_iso:
        return "-"
    try:
        st_dt = datetime.fromisoformat(started_iso)
        fn_dt = datetime.fromisoformat(finished_iso)
        mins = round((fn_dt - st_dt).total_seconds() / 60)
        if mins < 1:
            return "< 1 Mnt"
        return f"{mins} Mnt"
    except Exception:
        return "-"


def _format_finished_datetime(finished_iso):
    if not finished_iso:
        return "-"
    try:
        fin_dt = datetime.fromisoformat(finished_iso)
        local_fin = timezone.localtime(fin_dt) if timezone.is_aware(fin_dt) else fin_dt
        return local_fin.strftime("%d/%m/%Y %H:%M:%S")
    except Exception:
        return str(finished_iso)


def generate_session_results_excel(
    session,
    questions,
    students_with_attempts,
    classroom_display=None,
    status_filter=None,
) -> bytes:
    """
    Menghasilkan file Excel (.xlsx) resmi Rekapitulasi Nilai Siswa multi-sheet dinamis:
      - Sheet 1: Rekap Pengerjaan 1
      - Sheet 2..N (jika ada remidi): Rekap Pengerjaan 2, dst. (hanya peserta remidi + catatan jumlah peserta remidi)
      - Sheet Terakhir: Kunci Jawaban & Butir Soal
    """
    school_setting = SchoolSetting.get_settings()
    wb = openpyxl.Workbook()
    # Hapus sheet default kosong nanti setelah sheet dinamis dibuat
    default_ws = wb.active

    # Styling Palettes
    font_title = Font(name="Calibri", size=14, bold=True, color="1E293B")
    font_subtitle = Font(name="Calibri", size=11, bold=True, color="475569")
    font_note = Font(name="Calibri", size=10, bold=True, color="92400E")
    font_meta_label = Font(name="Calibri", size=10, bold=True, color="334155")
    font_meta_val = Font(name="Calibri", size=10, color="0F172A")

    font_header = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
    font_header_q = Font(name="Calibri", size=9, bold=True, color="FFFFFF")
    font_data = Font(name="Calibri", size=10, color="1E293B")
    font_bold = Font(name="Calibri", size=10, bold=True, color="1E293B")
    font_mono = Font(name="Consolas", size=9, color="1E293B")

    font_correct = Font(name="Calibri", size=9, bold=True, color="15803D")
    font_partial = Font(name="Calibri", size=9, bold=True, color="B45309")
    font_incorrect = Font(name="Calibri", size=9, bold=True, color="B91C1C")
    font_essay = Font(name="Calibri", size=9, bold=True, color="1D4ED8")

    fill_header_main = PatternFill(start_color="1E3A8A", end_color="1E3A8A", fill_type="solid")
    fill_header_q = PatternFill(start_color="0F766E", end_color="0F766E", fill_type="solid")
    fill_zebra = PatternFill(start_color="F8FAFC", end_color="F8FAFC", fill_type="solid")
    fill_correct = PatternFill(start_color="DCFCE7", end_color="DCFCE7", fill_type="solid")
    fill_partial = PatternFill(start_color="FEF3C7", end_color="FEF3C7", fill_type="solid")
    fill_incorrect = PatternFill(start_color="FEE2E2", end_color="FEE2E2", fill_type="solid")
    fill_essay = PatternFill(start_color="DBEAFE", end_color="DBEAFE", fill_type="solid")
    fill_summary = PatternFill(start_color="E2E8F0", end_color="E2E8F0", fill_type="solid")
    fill_note = PatternFill(start_color="FEF3C7", end_color="FEF3C7", fill_type="solid")

    thin_border = Border(
        left=Side(style='thin', color='CBD5E1'),
        right=Side(style='thin', color='CBD5E1'),
        top=Side(style='thin', color='CBD5E1'),
        bottom=Side(style='thin', color='CBD5E1')
    )

    align_center = Alignment(horizontal='center', vertical='center', wrap_text=True)
    align_left = Alignment(horizontal='left', vertical='center')

    pkg_title = session.package.title if session.package else "Asesmen Ujian"
    subj_name = session.package.subject_name if session.package else "-"
    date_str = session.start_time.strftime("%d %B %Y") if session.start_time else "-"
    time_str = f"{session.start_time.strftime('%H:%M')} - {session.end_time.strftime('%H:%M')} WIB" if session.start_time and session.end_time else "-"
    cls_display = classroom_display if classroom_display else session.get_classrooms_display()

    # Kelompokkan baris per attempt_number
    rows_by_attempt = {}
    for st in students_with_attempts:
        for att_row in st.get("attempts", []):
            num = int(att_row.get("attempt_number") or 1)
            row_status = att_row.get("status", "NOT_STARTED")
            if num >= 2 and row_status == "REMEDIAL_WAITING":
                # Baris 'Menunggu Siswa' belum memiliki pengerjaan ke-N di Excel kecuali sudah mulai/selesai
                continue
            if not _matches_status_filter(row_status, status_filter):
                continue
            rows_by_attempt.setdefault(num, []).append({
                "nisn": st.get("nisn", "-"),
                "student_name": st.get("student_name", "-"),
                "classroom_name": st.get("classroom_name", "-"),
                "attempt": att_row,
            })

    if 1 not in rows_by_attempt:
        rows_by_attempt[1] = []

    attempt_numbers = sorted(rows_by_attempt.keys())
    primary_question_correct_counts = {q.id: 0 for q in questions}
    primary_total_submitted = 0

    for attempt_num in attempt_numbers:
        sheet_rows = rows_by_attempt[attempt_num]
        ws = wb.create_sheet(title=f"Rekap Pengerjaan {attempt_num}"[:31])
        ws.views.sheetView[0].showGridLines = True

        # Kop & Judul
        ws["A1"] = school_setting.name.upper()
        ws["A1"].font = font_title
        ws["A2"] = f"REKAPITULASI NILAI ASESMEN — PENGERJAAN KE-{attempt_num}"
        ws["A2"].font = font_subtitle

        meta_info = [
            ("Mata Pelajaran", subj_name, "Hari / Tanggal", date_str),
            ("Kelas / Rombel", cls_display, "Waktu Sesi", time_str),
            ("Judul Paket Soal", pkg_title, "Durasi Ujian", f"{session.duration_minutes} Menit"),
            ("Mode Asesmen", "Zero-Tolerance Anti-Cheat", "Jumlah Soal", f"{len(questions)} Butir"),
        ]

        for r_idx, (k1, v1, k2, v2) in enumerate(meta_info, start=4):
            ws[f"A{r_idx}"] = k1
            ws[f"A{r_idx}"].font = font_meta_label
            ws[f"B{r_idx}"] = f": {v1}"
            ws[f"B{r_idx}"].font = font_meta_val

            ws[f"E{r_idx}"] = k2
            ws[f"E{r_idx}"].font = font_meta_label
            ws[f"F{r_idx}"] = f": {v2}"
            ws[f"F{r_idx}"].font = font_meta_val

        # Catatan jumlah peserta (khususnya peserta remidi pada Pengerjaan >= 2)
        if attempt_num >= 2:
            ws.merge_cells("A8:J8")
            note_cell = ws["A8"]
            note_cell.value = f"CATATAN REMIDI (PENGERJAAN KE-{attempt_num}): Jumlah Peserta yang Mengikuti Remidi = {len(sheet_rows)} Siswa"
            note_cell.font = font_note
            note_cell.fill = fill_note
            note_cell.alignment = align_left
            start_row = 10
        else:
            remedial_count_2 = len(rows_by_attempt.get(2, []))
            if remedial_count_2 > 0:
                ws.merge_cells("A8:J8")
                note_cell = ws["A8"]
                note_cell.value = f"CATATAN: Total Peserta = {len(sheet_rows)} Siswa • Peserta Mengikuti Remidi (Tab Pengerjaan 2) = {remedial_count_2} Siswa"
                note_cell.font = font_note
                note_cell.fill = fill_note
                note_cell.alignment = align_left
                start_row = 10
            else:
                start_row = 9

        fixed_headers = [
            "No", "NISN", "Nama Siswa", "Kelas", "Status",
            "Waktu Selesai", "Durasi", "Sensor Anti-Cheat", "Total Benar", "Nilai Akhir"
        ]
        question_headers = [f"No. {q.order_number}\n({q.points} Poin)" for q in questions]
        all_headers = fixed_headers + question_headers

        for col_idx, h in enumerate(all_headers, start=1):
            cell = ws.cell(row=start_row, column=col_idx, value=h)
            cell.alignment = align_center
            cell.border = thin_border
            if col_idx <= len(fixed_headers):
                cell.font = font_header
                cell.fill = fill_header_main
            else:
                cell.font = font_header_q
                cell.fill = fill_header_q

        current_row = start_row + 1
        scores_list = []
        sheet_q_correct_counts = {q.id: 0 for q in questions}
        sheet_submitted_count = 0

        for idx, item in enumerate(sheet_rows, start=1):
            att_row = item["attempt"]
            answers = att_row.get("answers_json") or {}
            essay_scores = att_row.get("essay_scores") or {}
            row_status = att_row.get("status", "NOT_STARTED")
            is_submitted = (row_status == "SUBMITTED")
            if is_submitted:
                sheet_submitted_count += 1

            is_zebra = idx % 2 == 0
            default_row_fill = fill_zebra if is_zebra else None

            finished_str = _format_finished_datetime(att_row.get("finished_at"))
            duration_str = _format_duration_minutes(att_row.get("started_at"), att_row.get("finished_at"))

            status_display = (
                "Selesai" if row_status == "SUBMITTED"
                else ("Mengerjakan" if row_status == "WORKING"
                else ("Terkunci" if row_status == "LOCKED_VIOLATION"
                else "Belum Masuk"))
            )

            score_val = att_row.get("total_score")
            has_ungraded = bool(att_row.get("has_ungraded_essay"))
            if score_val is not None and is_submitted and not has_ungraded:
                scores_list.append(score_val)

            viol_cnt = att_row.get("violation_count", 0)
            viol_display = f"{viol_cnt} Pelanggaran" if viol_cnt > 0 else "0 Bersih"
            correct_display = f"{att_row.get('correct_count', 0)} / {len(questions)}" if is_submitted else "-"
            display_score_val = "Belum Dinilai" if has_ungraded else (score_val if score_val is not None else "-")

            fixed_values = [
                (idx, align_center, font_data),
                (item.get("nisn", "-"), align_center, font_mono),
                (item.get("student_name", "-"), align_left, font_bold),
                (item.get("classroom_name", "-"), align_center, font_data),
                (status_display, align_center, font_data),
                (finished_str, align_center, font_mono),
                (duration_str, align_center, font_data),
                (viol_display, align_center, font_data),
                (correct_display, align_center, font_bold),
                (display_score_val, align_center, font_bold),
            ]

            for col_idx, (val, align, font_style) in enumerate(fixed_values, start=1):
                cell = ws.cell(row=current_row, column=col_idx, value=val)
                cell.alignment = align
                cell.font = font_style
                cell.border = thin_border
                if default_row_fill:
                    cell.fill = default_row_fill
                if col_idx == 10:
                    if has_ungraded:
                        cell.font = font_partial
                        cell.fill = fill_partial
                    elif score_val is not None:
                        cell.font = font_correct if score_val >= 75 else font_bold

            for q_idx, q in enumerate(questions):
                col_pos = len(fixed_headers) + 1 + q_idx
                cell = ws.cell(row=current_row, column=col_pos)
                cell.border = thin_border
                cell.alignment = align_center

                if not is_submitted:
                    cell.value = "-"
                    cell.font = font_data
                    if default_row_fill:
                        cell.fill = default_row_fill
                    continue

                ans = answers.get(str(q.id)) or answers.get(f"q_{q.order_number}")
                status_item = "INCORRECT"
                earned_pts = 0
                q_pts_num = float(q.points) if q.points is not None else 10.0

                if q.question_type == Question.QuestionTypeChoices.MULTIPLE_CHOICE:
                    correct_opt = next((o for o in q.options.all() if o.is_correct), None)
                    if correct_opt and ans is not None:
                        raw_str = str(ans).strip()
                        if raw_str == str(correct_opt.id) or raw_str.upper() == correct_opt.option_label.strip().upper():
                            status_item = "CORRECT"
                            earned_pts = q_pts_num
                            sheet_q_correct_counts[q.id] += 1
                elif q.question_type == Question.QuestionTypeChoices.MULTIPLE_CHOICE_COMPLEX:
                    correct_labels = set(q.options.filter(is_correct=True).values_list('option_label', flat=True))
                    student_items = set(str(x).strip().upper() for x in ans) if isinstance(ans, list) else set()
                    if student_items and student_items == correct_labels:
                        status_item = "CORRECT"
                        earned_pts = q_pts_num
                        sheet_q_correct_counts[q.id] += 1
                    elif student_items.issubset(correct_labels) and len(student_items) > 0:
                        status_item = "PARTIAL"
                        earned_pts = round(q_pts_num * (len(student_items) / len(correct_labels)), 1)
                        sheet_q_correct_counts[q.id] += 1
                elif q.question_type == Question.QuestionTypeChoices.SHORT_ANSWER:
                    extra = q.extra_data or {}
                    accepted = extra.get('exact_keys') or extra.get('accepted_answers') or []
                    if isinstance(accepted, str):
                        accepted = [x.strip() for x in accepted.split('/') if x.strip()]
                    clean_ans = str(ans).strip().lower() if ans else ""
                    if clean_ans and any(clean_ans == str(acc).strip().lower() for acc in accepted):
                        status_item = "CORRECT"
                        earned_pts = q_pts_num
                        sheet_q_correct_counts[q.id] += 1
                elif q.question_type == Question.QuestionTypeChoices.TRUE_FALSE_MATRIX:
                    extra = q.extra_data or {}
                    rows_tf = extra.get('rows', [])
                    if isinstance(ans, dict) and rows_tf:
                        correct_sub = sum(1 for i, r in enumerate(rows_tf) if ans.get(str(i)) == bool(r.get('correct') or r.get('is_correct')))
                        if correct_sub == len(rows_tf):
                            status_item = "CORRECT"
                            earned_pts = q_pts_num
                            sheet_q_correct_counts[q.id] += 1
                        elif correct_sub > 0:
                            status_item = "PARTIAL"
                            earned_pts = round(q_pts_num * (correct_sub / len(rows_tf)), 1)
                            sheet_q_correct_counts[q.id] += 1
                elif q.question_type == Question.QuestionTypeChoices.MATCHING_PAIR:
                    extra = q.extra_data or {}
                    pairs = extra.get('pairs', [])
                    if isinstance(ans, dict) and pairs:
                        matched_sub = sum(1 for p in pairs if str(ans.get(p.get('left'), '')).strip().lower() == str(p.get('right', '')).strip().lower())
                        if matched_sub == len(pairs):
                            status_item = "CORRECT"
                            earned_pts = q_pts_num
                            sheet_q_correct_counts[q.id] += 1
                        elif matched_sub > 0:
                            status_item = "PARTIAL"
                            earned_pts = round(q_pts_num * (matched_sub / len(pairs)), 1)
                            sheet_q_correct_counts[q.id] += 1
                elif q.question_type == Question.QuestionTypeChoices.ESSAY:
                    e_info = essay_scores.get(str(q.id), {})
                    if e_info and e_info.get('score') is not None:
                        status_item = "ESSAY_GRADED"
                        earned_pts = float(e_info.get('score', 0))
                        if earned_pts > 0:
                            sheet_q_correct_counts[q.id] += 1
                    else:
                        status_item = "ESSAY_PENDING"

                if status_item == "CORRECT":
                    cell.value = f"✓ Benar (+{earned_pts})"
                    cell.font = font_correct
                    cell.fill = fill_correct
                elif status_item == "PARTIAL":
                    cell.value = f"⚡ Seb (+{earned_pts})"
                    cell.font = font_partial
                    cell.fill = fill_partial
                elif status_item == "ESSAY_GRADED":
                    cell.value = f"★ Esai (+{earned_pts})"
                    cell.font = font_essay
                    cell.fill = fill_essay
                elif status_item == "ESSAY_PENDING":
                    cell.value = "⏳ Esai (Pending)"
                    cell.font = font_partial
                    cell.fill = fill_partial
                else:
                    cell.value = "✕ Salah (0)"
                    cell.font = font_incorrect
                    cell.fill = fill_incorrect

            current_row += 1

        if attempt_num == 1:
            primary_question_correct_counts = sheet_q_correct_counts
            primary_total_submitted = sheet_submitted_count

        # Baris Rata-Rata / Summary
        summary_row = current_row
        ws.cell(row=summary_row, column=1, value="").fill = fill_summary
        ws.cell(row=summary_row, column=2, value="").fill = fill_summary
        cell_sum_label = ws.cell(row=summary_row, column=3, value="TINGKAT KETERCAPAIAN KELAS")
        cell_sum_label.font = font_bold
        cell_sum_label.fill = fill_summary

        for c in range(4, len(fixed_headers) + 1):
            cell_empty = ws.cell(row=summary_row, column=c)
            cell_empty.border = thin_border
            cell_empty.fill = fill_summary
            if c == 10:
                avg_score = round(sum(scores_list) / len(scores_list), 1) if scores_list else 0.0
                cell_empty.value = f"Rata: {avg_score}"
                cell_empty.font = font_bold
                cell_empty.alignment = align_center

        for q_idx, q in enumerate(questions):
            col_pos = len(fixed_headers) + 1 + q_idx
            cell_q_stat = ws.cell(row=summary_row, column=col_pos)
            cell_q_stat.border = thin_border
            cell_q_stat.fill = fill_summary
            cell_q_stat.alignment = align_center
            correct_num = sheet_q_correct_counts.get(q.id, 0)
            pct = round((correct_num / sheet_submitted_count) * 100) if sheet_submitted_count > 0 else 0
            cell_q_stat.value = f"{pct}% Benar"
            cell_q_stat.font = font_correct if pct >= 70 else (font_partial if pct >= 50 else font_incorrect)

        for col in ws.columns:
            max_len = 0
            col_letter = get_column_letter(col[0].column)
            for cell in col:
                if cell.row < start_row:
                    continue
                val_str = str(cell.value or '')
                for line in val_str.split('\n'):
                    if len(line) > max_len:
                        max_len = len(line)
            ws.column_dimensions[col_letter].width = max(max_len + 3, 11)

    # =============================================================
    # SHEET TERAKHIR: KUNCI JAWABAN & DAFTAR BUTIR SOAL
    # =============================================================
    ws_key = wb.create_sheet(title="Kunci Jawaban & Butir Soal")
    ws_key.views.sheetView[0].showGridLines = True

    ws_key["A1"] = "LEMBAR KUNCI JAWABAN RESMI & DISTRIBUSI BUTIR SOAL"
    ws_key["A1"].font = font_title
    ws_key["A2"] = f"Paket: {pkg_title} — Mata Pelajaran: {subj_name}"
    ws_key["A2"].font = font_subtitle

    headers2 = ["No", "Tipe Soal", "Bobot Poin", "Teks Butir Soal", "Kunci Jawaban Sistem", "Jml Siswa Benar (P1)", "Tingkat Keberhasilan (P1)"]
    start_row_2 = 5

    for c_idx, h in enumerate(headers2, start=1):
        cell = ws_key.cell(row=start_row_2, column=c_idx, value=h)
        cell.font = font_header
        cell.fill = fill_header_main
        cell.alignment = align_center
        cell.border = thin_border

    cur_r2 = start_row_2 + 1
    type_name_map = {
        "MULTIPLE_CHOICE": "Pilihan Ganda",
        "MULTIPLE_CHOICE_COMPLEX": "Pilgan Kompleks",
        "SHORT_ANSWER": "Isian Singkat",
        "TRUE_FALSE_MATRIX": "Tabel Benar/Salah",
        "MATCHING_PAIR": "Menjodohkan",
        "ESSAY": "Uraian / Esai"
    }

    for q in questions:
        key_display = "-"
        if q.question_type == Question.QuestionTypeChoices.MULTIPLE_CHOICE:
            opt = next((o for o in q.options.all() if o.is_correct), None)
            key_display = f"Opsi {opt.option_label}. {opt.option_text}" if opt else "-"
        elif q.question_type == Question.QuestionTypeChoices.MULTIPLE_CHOICE_COMPLEX:
            opts = [f"Opsi {o.option_label}" for o in q.options.filter(is_correct=True)]
            key_display = ", ".join(opts) if opts else "-"
        elif q.question_type == Question.QuestionTypeChoices.SHORT_ANSWER:
            extra = q.extra_data or {}
            acc = extra.get('exact_keys') or extra.get('accepted_answers') or []
            key_display = " / ".join(acc) if isinstance(acc, list) else str(acc)
        elif q.question_type == Question.QuestionTypeChoices.TRUE_FALSE_MATRIX:
            extra = q.extra_data or {}
            key_display = "; ".join([f"Brs {i+1}: {'Benar' if (r.get('correct') or r.get('is_correct')) else 'Salah'}" for i, r in enumerate(extra.get('rows', []))])
        elif q.question_type == Question.QuestionTypeChoices.MATCHING_PAIR:
            extra = q.extra_data or {}
            key_display = "; ".join([f"{p.get('left')} ➔ {p.get('right')}" for p in extra.get('pairs', [])])
        elif q.question_type == Question.QuestionTypeChoices.ESSAY:
            key_display = "(Rubrik Koreksi Manual Guru)"

        correct_count = primary_question_correct_counts.get(q.id, 0)
        success_pct = f"{round((correct_count / primary_total_submitted) * 100)}%" if primary_total_submitted > 0 else "-"

        row_vals = [
            (q.order_number, align_center),
            (type_name_map.get(q.question_type, q.question_type), align_center),
            (f"{q.points} Poin", align_center),
            (q.question_text, align_left),
            (key_display, align_left),
            (f"{correct_count} Siswa", align_center),
            (success_pct, align_center),
        ]

        for c_idx, (val, align) in enumerate(row_vals, start=1):
            cell = ws_key.cell(row=cur_r2, column=c_idx, value=val)
            cell.alignment = align
            cell.border = thin_border
            cell.font = font_data

        cur_r2 += 1

    for col in ws_key.columns:
        max_len = 0
        col_letter = get_column_letter(col[0].column)
        for cell in col:
            if cell.row < start_row_2:
                continue
            val_str = str(cell.value or '')
            if len(val_str) > max_len:
                max_len = len(val_str)
        ws_key.column_dimensions[col_letter].width = min(max(max_len + 3, 12), 60)

    # Hapus sheet bawaan awal
    if default_ws in wb.worksheets and len(wb.worksheets) > 1:
        wb.remove(default_ws)

    stream = io.BytesIO()
    wb.save(stream)
    return stream.getvalue()
