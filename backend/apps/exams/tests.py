import time
from datetime import timedelta
from decimal import Decimal
from io import BytesIO
import openpyxl
from django.core.files.uploadedfile import SimpleUploadedFile
from django.contrib.auth import get_user_model
from django.urls import reverse
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from apps.accounts.models import ClassRoom
from apps.exams.models import ExamPackage, ExamSession, Question, QuestionOption
from apps.exams.parsers import parse_excel_questions, generate_question_excel_template
from apps.exams.services import calculate_auto_grading_score, rebalance_package_questions_to_100
from apps.exams.tokens import (
    ROTATION_INTERVAL_SECONDS,
    generate_dynamic_token,
    get_current_slot,
    get_session_tokens,
    is_valid_entry_token,
    is_valid_supervisor_pin,
)
from apps.proctoring.models import StudentAttempt, StudentAttemptHistory

User = get_user_model()


class FiveMinuteTokenAndPinTests(APITestCase):
    def setUp(self):
        self.classroom = ClassRoom.objects.create(name='IXE', academic_year='2026/2027')
        self.teacher = User.objects.create(
            username='198501012010011005',
            full_name='Guru Pengawas',
            role=User.RoleChoices.TEACHER,
            nip='198501012010011005',
            is_staff=True,
        )
        self.teacher.set_password('198501012010011005')
        self.teacher.save()

        self.student = User.objects.create(
            username='0117134623',
            full_name='SYAFIRA',
            role=User.RoleChoices.STUDENT,
            nisn='0117134623',
            classroom=self.classroom,
        )
        self.student.set_password('0117134623')
        self.student.save()

        self.pkg = ExamPackage.objects.create(
            teacher=self.teacher,
            title='PH LISTRIK DINAMIS',
            subject_name='IPA',
            exam_type=ExamPackage.ExamTypeChoices.NATIVE_QUESTIONS,
        )
        now = timezone.now()
        self.session = ExamSession.objects.create(
            package=self.pkg,
            classroom=self.classroom,
            allow_all_classes=True,
            start_time=now - timedelta(minutes=10),
            end_time=now + timedelta(hours=2),
            duration_minutes=60,
            entry_password='MSK-STATIC',
            supervisor_pin='PIN-9999',
            is_active=True,
        )

    def test_rotation_interval_is_5_minutes(self):
        self.assertEqual(ROTATION_INTERVAL_SECONDS, 300)
        tokens = get_session_tokens(self.session.id)
        self.assertEqual(tokens['rotation_interval'], 300)
        self.assertTrue(1 <= tokens['expires_in_seconds'] <= 300)
        self.assertTrue(tokens['entry_token'].startswith('MSK-'))
        self.assertTrue(tokens['pin_token'].startswith('PIN-'))

    def test_generated_entry_token_works_to_enter_exam(self):
        self.client.force_authenticate(user=self.student)
        tokens = get_session_tokens(self.session.id)
        verify_url = reverse('session_verify_entry', kwargs={'session_id': self.session.id})

        # Token dengan prefix MSK-XXXX
        res = self.client.post(verify_url, {'entry_password': tokens['entry_token']}, format='json')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertTrue(res.data.get('success'))

        # Token tanpa prefix (4 karakter saja) & spasi/huruf kecil
        short_code = tokens['entry_token'].replace('MSK-', '').lower()
        res2 = self.client.post(verify_url, {'entry_password': f"  {short_code}  "}, format='json')
        self.assertEqual(res2.status_code, status.HTTP_200_OK)

        # Token slot kedaluwarsa (3 slot lalu = 15 menit lalu) harus ditolak
        old_slot = get_current_slot() - 3
        expired_tok = generate_dynamic_token(self.session.id, old_slot, 'ENTRY')
        res3 = self.client.post(verify_url, {'entry_password': expired_tok}, format='json')
        self.assertEqual(res3.status_code, status.HTTP_400_BAD_REQUEST)

    def test_generated_supervisor_pin_works_to_unlock_student(self):
        attempt = StudentAttempt.objects.create(
            session=self.session,
            student=self.student,
            status=StudentAttempt.AttemptStatus.LOCKED_VIOLATION,
            violation_count=1,
        )
        self.client.force_authenticate(user=self.student)
        tokens = get_session_tokens(self.session.id)
        unlock_url = reverse('proctoring_unlock_student', kwargs={'attempt_id': attempt.id})

        # PIN kedaluwarsa (3 slot lalu) ditolak
        old_pin = generate_dynamic_token(self.session.id, get_current_slot() - 3, 'PIN')
        bad_res = self.client.post(unlock_url, {'supervisor_pin': old_pin}, format='json')
        self.assertEqual(bad_res.status_code, status.HTTP_400_BAD_REQUEST)

        # PIN aktif 5 menit berhasil membuka kunci siswa
        ok_res = self.client.post(unlock_url, {'supervisor_pin': tokens['pin_token']}, format='json')
        self.assertEqual(ok_res.status_code, status.HTTP_200_OK)
        attempt.refresh_from_db()
        self.assertEqual(attempt.status, StudentAttempt.AttemptStatus.WORKING)

    def test_slot_drift_tolerance_and_prefix_safety(self):
        now_ts = time.time()
        slot = get_current_slot(now_ts)
        prev_tok = generate_dynamic_token(self.session.id, slot - 1, 'ENTRY')
        next_pin = generate_dynamic_token(self.session.id, slot + 1, 'PIN')
        self.assertTrue(is_valid_entry_token(self.session.id, prev_tok, timestamp=now_ts))
        self.assertTrue(is_valid_supervisor_pin(self.session.id, next_pin, timestamp=now_ts))


class DecimalPointsAndDynamicRebalanceTests(APITestCase):
    def setUp(self):
        self.teacher = User.objects.create(
            username='198501012010011009',
            full_name='Guru IPA',
            role=User.RoleChoices.TEACHER,
            nip='198501012010011009',
            is_staff=True,
        )
        self.student = User.objects.create(
            username='0117134999',
            full_name='Siswa Uji',
            role=User.RoleChoices.STUDENT,
            nisn='0117134999',
        )
        self.classroom = ClassRoom.objects.create(name='IXA', academic_year='2026/2027')

    def _build_excel_file(self, rows):
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.append([
            "No", "Tipe Soal", "Pertanyaan", "Opsi A", "Opsi B", "Opsi C", "Opsi D", "Opsi E", "Kunci", "Bobot Poin"
        ])
        for r in rows:
            ws.append(r)
        buf = BytesIO()
        wb.save(buf)
        buf.seek(0)
        return SimpleUploadedFile(
            'soal_desimal.xlsx',
            buf.getvalue(),
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        )

    def test_excel_parser_and_import_decimal_points_comma_and_dot(self):
        # 40 soal masing-masing 2.5 (campuran string '2,5' dan float 2.5) = Total 100.00
        rows = [
            (i, "PILIHAN GANDA", f"Soal ke-{i}", "A", "B", "C", "D", "", "B", "2,5" if i % 2 == 0 else 2.5)
            for i in range(1, 41)
        ]
        f = self._build_excel_file(rows)
        self.client.force_authenticate(user=self.teacher)
        url = reverse('exam_package_import_excel')
        res = self.client.post(url, {'file': f, 'title': 'SUSULAN IPA', 'subject_name': 'IPA'}, format='multipart')
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)

        pkg = ExamPackage.objects.get(id=res.data['package']['id'])
        pts = [q.points for q in pkg.questions.all()]
        self.assertEqual(len(pts), 40)
        self.assertEqual(sum(pts), Decimal('100.00'))
        self.assertTrue(all(p == Decimal('2.50') for p in pts))

    def test_append_import_rebalances_existing_package_to_100(self):
        pkg = ExamPackage.objects.create(
            teacher=self.teacher,
            title='Paket Bertahap',
            subject_name='IPA',
            exam_type=ExamPackage.ExamTypeChoices.NATIVE_QUESTIONS,
        )
        for i in range(1, 21):
            Question.objects.create(package=pkg, question_text=f"Lama {i}", points=Decimal('5.00'), order_number=i)

        # +Import 20 soal tambahan -> total 40 soal, harus otomatis terhitung ulang menjadi @2.50 (total 100.00)
        rows = [(i, "PILIHAN GANDA", f"Baru {i}", "A", "B", "C", "D", "", "A", 10) for i in range(1, 21)]
        f = self._build_excel_file(rows)
        self.client.force_authenticate(user=self.teacher)
        url = reverse('exam_package_pk_import_excel', kwargs={'pk': pkg.id})
        res = self.client.post(url, {'file': f}, format='multipart')
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)

        all_pts = list(pkg.questions.values_list('points', flat=True))
        self.assertEqual(len(all_pts), 40)
        self.assertEqual(sum(all_pts), Decimal('100.00'))
        self.assertTrue(all(p == Decimal('2.50') for p in all_pts))

    def test_non_divisible_rebalance_and_auto_grading_decimal(self):
        pkg = ExamPackage.objects.create(
            teacher=self.teacher,
            title='Paket 30 Soal',
            subject_name='Matematika',
            exam_type=ExamPackage.ExamTypeChoices.NATIVE_QUESTIONS,
        )
        answers = {}
        for i in range(1, 31):
            q = Question.objects.create(package=pkg, question_text=f"Q{i}", points=Decimal('10.00'), order_number=i)
            QuestionOption.objects.create(question=q, option_label='A', option_text='Benar', is_correct=True)
            QuestionOption.objects.create(question=q, option_label='B', option_text='Salah', is_correct=False)
            answers[str(q.id)] = 'A'

        rebalance_package_questions_to_100(pkg, mode='equal')
        self.assertEqual(sum(pkg.questions.values_list('points', flat=True)), Decimal('100.00'))

        # Tes template excel standar tetap 10 kolom & total contoh 100
        wb = generate_question_excel_template()
        ws = wb.active
        self.assertEqual(ws.max_column, 10)
        buf = BytesIO()
        wb.save(buf)
        buf.seek(0)
        parsed = parse_excel_questions(buf)
        self.assertEqual(sum(p['points'] for p in parsed), Decimal('100.00'))

        # Uji auto-grading siswa dengan bobot desimal (menjawab semua benar pada 30 soal = 100.00)
        now = timezone.now()
        session = ExamSession.objects.create(
            package=pkg,
            classroom=self.classroom,
            allow_all_classes=True,
            start_time=now - timedelta(minutes=5),
            end_time=now + timedelta(hours=1),
            entry_password='MSK-TEST',
        )
        attempt = StudentAttempt.objects.create(session=session, student=self.student)
        score = calculate_auto_grading_score(attempt, answers)
        self.assertEqual(score, Decimal('100.00'))


class MultiAttemptRemedialAndResultsTests(APITestCase):
    def setUp(self):
        self.class_ixc = ClassRoom.objects.create(name='IXC', academic_year='2026/2027')
        self.class_ixd = ClassRoom.objects.create(name='IXD', academic_year='2026/2027')
        self.teacher = User.objects.create(
            username='198501012010011011',
            full_name='Supeni S.Pd',
            role=User.RoleChoices.TEACHER,
            nip='198501012010011011',
            is_staff=True,
        )
        self.s_finished = User.objects.create(
            username='0117000001',
            full_name='Rizal Selesai',
            role=User.RoleChoices.STUDENT,
            nisn='0117000001',
            classroom=self.class_ixc,
        )
        self.s_working = User.objects.create(
            username='0117000002',
            full_name='Budi Belum Selesai',
            role=User.RoleChoices.STUDENT,
            nisn='0117000002',
            classroom=self.class_ixc,
        )
        self.s_other_class = User.objects.create(
            username='0117000003',
            full_name='Siti Kelas Lain',
            role=User.RoleChoices.STUDENT,
            nisn='0117000003',
            classroom=self.class_ixd,
        )
        self.pkg = ExamPackage.objects.create(
            teacher=self.teacher,
            title='PH REMIDI MULTI',
            subject_name='IPA',
            exam_type=ExamPackage.ExamTypeChoices.NATIVE_QUESTIONS,
        )
        self.questions = []
        for i in range(1, 3):
            q = Question.objects.create(
                package=self.pkg,
                question_text=f"Soal {i}",
                points=Decimal('50.00'),
                order_number=i,
            )
            QuestionOption.objects.create(question=q, option_label='A', option_text='Benar', is_correct=True)
            QuestionOption.objects.create(question=q, option_label='B', option_text='Salah', is_correct=False)
            self.questions.append(q)

        now = timezone.now()
        self.session = ExamSession.objects.create(
            package=self.pkg,
            allow_all_classes=True,
            start_time=now - timedelta(minutes=10),
            end_time=now + timedelta(hours=1),
            entry_password='MSK-REMD',
            is_active=True,
        )

    def test_multi_attempt_history_no_max_override_and_excel_3_sheets(self):
        # 1. Siswa Rizal mengerjakan Pengerjaan 1 -> nilai 50.00 (1 benar, 1 salah)
        self.client.force_authenticate(user=self.s_finished)
        start_url = reverse('session_start_exam', kwargs={'session_id': self.session.id})
        finish_url = reverse('session_finish_exam', kwargs={'session_id': self.session.id})
        self.client.post(start_url, {'screen_orientation': 'PORTRAIT'}, format='json')
        self.client.post(finish_url, {
            'answers': {str(self.questions[0].id): 'A', str(self.questions[1].id): 'B'}
        }, format='json')

        att = StudentAttempt.objects.get(session=self.session, student=self.s_finished)
        self.assertEqual(att.total_score, Decimal('50.00'))

        # Siswa lain masih WORKING di IXC & siswa kelas IXD sudah SUBMITTED
        StudentAttempt.objects.create(
            session=self.session,
            student=self.s_working,
            status=StudentAttempt.AttemptStatus.WORKING,
        )
        StudentAttempt.objects.create(
            session=self.session,
            student=self.s_other_class,
            status=StudentAttempt.AttemptStatus.SUBMITTED,
            total_score=Decimal('100.00'),
            finished_at=timezone.now(),
        )

        # 2. Guru klik Buka Semua Remidi khusus kelas IXC -> hanya Rizal dibuka, Budi (WORKING) & Siti (IXD) tidak
        self.client.force_authenticate(user=self.teacher)
        bulk_url = reverse('session_open_remedial_bulk', kwargs={'session_id': self.session.id})
        bulk_res = self.client.post(bulk_url, {'classroom': self.class_ixc.id}, format='json')
        self.assertEqual(bulk_res.status_code, status.HTTP_200_OK)
        self.assertEqual(bulk_res.data['opened_count'], 1)
        self.assertEqual(bulk_res.data['skipped_unfinished_count'], 1)

        # Cek Rekap Nilai IXC saat menunggu siswa mengerjakan Pengerjaan 2 -> tampil 2 baris (50 & Menunggu Siswa)
        results_url = reverse('session_student_results', kwargs={'session_id': self.session.id})
        res_wait = self.client.get(results_url, {'classroom': self.class_ixc.id})
        rizal_wait = next(s for s in res_wait.data['students'] if s['student_id'] == str(self.s_finished.id))
        self.assertEqual(len(rizal_wait['attempts']), 2)
        self.assertEqual(rizal_wait['attempts'][0]['total_score'], 50.0)
        self.assertEqual(rizal_wait['attempts'][1]['status'], 'REMEDIAL_WAITING')

        # 3. Tes batal remidi sebelum siswa mulai -> Pengerjaan 1 tetap utuh
        rem_url = reverse('session_open_student_remedial', kwargs={'session_id': self.session.id, 'student_id': self.s_finished.id})
        self.client.post(rem_url, {'action': 'close'}, format='json')
        self.client.post(rem_url, {'action': 'open'}, format='json')

        # 4. Rizal mengerjakan Pengerjaan 2 -> nilai 100.00
        self.client.force_authenticate(user=self.s_finished)
        self.client.post(start_url, {'screen_orientation': 'PORTRAIT'}, format='json')
        self.client.post(finish_url, {
            'answers': {str(self.questions[0].id): 'A', str(self.questions[1].id): 'A'}
        }, format='json')

        # 5. Guru buka remidi lagi dan siswa dapat 0.00 pada Pengerjaan 3 (tidak ditimpa max=100!)
        self.client.force_authenticate(user=self.teacher)
        self.client.post(rem_url, {'action': 'open'}, format='json')
        self.client.force_authenticate(user=self.s_finished)
        self.client.post(start_url, {'screen_orientation': 'PORTRAIT'}, format='json')
        self.client.post(finish_url, {
            'answers': {str(self.questions[0].id): 'B', str(self.questions[1].id): 'B'}
        }, format='json')

        self.client.force_authenticate(user=self.teacher)
        res_final = self.client.get(results_url, {'classroom': self.class_ixc.id})
        rizal_final = next(s for s in res_final.data['students'] if s['student_id'] == str(self.s_finished.id))
        scores = [a['total_score'] for a in rizal_final['attempts']]
        self.assertEqual(scores, [50.0, 100.0, 0.0])
        # KPI rata-rata IXC menggunakan nilai pengerjaan terbaru (0.0)
        self.assertEqual(res_final.data['statistics']['average_score'], 0.0)

        # Breakdown Pengerjaan 1 vs 2 berbeda
        h1_id = rizal_final['attempts'][0]['history_id']
        bd_url = reverse('attempt_detail_breakdown', kwargs={'attempt_id': att.id})
        bd1 = self.client.get(bd_url, {'history_id': h1_id})
        self.assertEqual(bd1.data['attempt_number'], 1)
        self.assertEqual(bd1.data['total_score'], 50.0)

        # Download Excel menghasilkan sheet Pengerjaan 1, 2, 3 + Kunci Jawaban & catatan jumlah peserta remidi
        excel_url = reverse('session_export_results_excel', kwargs={'session_id': self.session.id})
        ex_res = self.client.get(excel_url, {'classroom': self.class_ixc.id, 'status': 'SUBMITTED'})
        self.assertEqual(ex_res.status_code, status.HTTP_200_OK)
        wb = openpyxl.load_workbook(BytesIO(ex_res.content))
        self.assertEqual(wb.sheetnames, ['Rekap Pengerjaan 1', 'Rekap Pengerjaan 2', 'Rekap Pengerjaan 3', 'Kunci Jawaban & Butir Soal'])
        self.assertIn('Jumlah Peserta yang Mengikuti Remidi = 1 Siswa', str(wb['Rekap Pengerjaan 2']['A8'].value))
