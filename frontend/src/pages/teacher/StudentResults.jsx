import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { 
  Award, 
  Search, 
  Filter, 
  BookOpen, 
  School, 
  Calendar, 
  Users, 
  CheckCircle, 
  CheckCircle2, 
  XCircle, 
  AlertTriangle, 
  FileSpreadsheet, 
  RefreshCw, 
  Eye, 
  ChevronRight, 
  X, 
  Sparkles, 
  HelpCircle, 
  FileText, 
  Check, 
  AlertCircle, 
  TrendingUp, 
  Clock, 
  ShieldAlert, 
  ShieldCheck, 
  ExternalLink,
  ChevronDown,
  RotateCcw
} from 'lucide-react';
import { 
  getSessionsApi, 
  getPackagesApi, 
  getSessionStudentResultsApi, 
  getStudentAttemptBreakdownApi,
  downloadSessionResultsExcelApi,
  openStudentRemedialApi,
  openBulkRemedialApi
} from '../../api/examApi';
import { getClassroomsApi } from '../../api/authApi';
import MathText from '../../components/common/MathText';
import { resolveImageUrl, handleImageErrorFallback } from '../../utils/imageUrlFormatter';

export default function StudentResults() {
  const [searchParams] = useSearchParams();

  // Master Filter Data
  const [sessions, setSessions] = useState([]);
  const [packages, setPackages] = useState([]);
  const [classrooms, setClassrooms] = useState([]);
  const [isLoadingFilters, setIsLoadingFilters] = useState(true);

  // Active Filter Selection
  const [selectedPackageId, setSelectedPackageId] = useState('ALL');
  const [selectedClassId, setSelectedClassId] = useState('ALL');
  const [selectedSessionId, setSelectedSessionId] = useState(searchParams.get('session') || '');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusTab, setStatusTab] = useState('SUBMITTED'); // SUBMITTED | IN_PROGRESS | ALL

  // Session Results Data
  const [sessionResults, setSessionResults] = useState(null);
  const [isLoadingResults, setIsLoadingResults] = useState(false);
  const [resultsError, setResultsError] = useState('');
  const [isExportingExcel, setIsExportingExcel] = useState(false);

  // Student Attempt Breakdown Modal State
  const [selectedAttempt, setSelectedAttempt] = useState(null);
  const [breakdownData, setBreakdownData] = useState(null);
  const [isLoadingBreakdown, setIsLoadingBreakdown] = useState(false);
  const [breakdownFilter, setBreakdownFilter] = useState('ALL'); // ALL | CORRECT | INCORRECT | ESSAY

  // Student Remedial Modal State
  const [remedialStudent, setRemedialStudent] = useState(null);
  const [remedialModalMode, setRemedialModalMode] = useState('open'); // 'open' | 'close'
  const [isOpeningRemedial, setIsOpeningRemedial] = useState(false);
  const [isBulkRemedialModalOpen, setIsBulkRemedialModalOpen] = useState(false);
  const [isOpeningBulkRemedial, setIsOpeningBulkRemedial] = useState(false);
  const [remedialFeedback, setRemedialFeedback] = useState(null);

  // 1. Inisialisasi Filter Data (Paket, Kelas, dan Sesi)
  useEffect(() => {
    const fetchFilterData = async () => {
      setIsLoadingFilters(true);
      try {
        const [sessRes, pkgRes, clsRes] = await Promise.allSettled([
          getSessionsApi(),
          getPackagesApi(),
          getClassroomsApi()
        ]);

        const sessList = sessRes.status === 'fulfilled' && Array.isArray(sessRes.value) ? sessRes.value : [];
        const pkgList = pkgRes.status === 'fulfilled' && Array.isArray(pkgRes.value) ? pkgRes.value : [];
        const clsList = clsRes.status === 'fulfilled' && Array.isArray(clsRes.value) ? clsRes.value : [];

        // Tampilkan seluruh paket ujian dan sesi (pilihan ganda, esai, campuran, dll) tanpa dibatasi
        setSessions(sessList);
        setPackages(pkgList);
        setClassrooms(clsList);

        // Jika belum ada session terpilih dari URL, pilih sesi pertama yang tersedia
        if (!selectedSessionId && sessList.length > 0) {
          setSelectedSessionId(sessList[0].id);
        }
      } catch (err) {
        console.error('Gagal mengambil master data filter:', err);
      } finally {
        setIsLoadingFilters(false);
      }
    };

    fetchFilterData();
  }, []);

  // 2. Filter Sesi Ujian Berdasarkan Paket Soal & Kelas Terpilih
  const filteredSessions = useMemo(() => {
    return sessions.filter((s) => {
      // Filter Paket Soal
      if (selectedPackageId !== 'ALL') {
        const sPkgId = s.package?.id || s.package_id || s.packageId;
        if (sPkgId && String(sPkgId) !== String(selectedPackageId)) return false;
      }

      // Filter Kelas
      if (selectedClassId !== 'ALL') {
        if (s.is_all_classrooms || s.allow_all_classes || s.allowAllClasses) return true; // Sesi untuk semua kelas tetap lolos
        const multiClassIds = Array.isArray(s.classrooms) ? s.classrooms.map((c) => String(c?.id || c || '')) : [];
        const singleClassId = s.classroom?.id ? String(s.classroom.id) : (s.classroom_id ? String(s.classroom_id) : null);
        const matchClass = multiClassIds.includes(String(selectedClassId)) || singleClassId === String(selectedClassId);
        if (!matchClass) return false;
      }

      return true;
    });
  }, [sessions, selectedPackageId, selectedClassId]);

  // Sinkronisasi Sesi Terpilih jika di luar filter
  useEffect(() => {
    if (filteredSessions.length > 0) {
      if (!filteredSessions.some((s) => String(s.id) === String(selectedSessionId))) {
        setSelectedSessionId(filteredSessions[0].id);
      }
    } else {
      setSelectedSessionId('');
    }
  }, [filteredSessions, selectedSessionId]);

  // Helper selectedClassObj
  const selectedClassObj = useMemo(() => {
    if (selectedClassId === 'ALL') return null;
    return classrooms.find((c) => String(c.id) === String(selectedClassId));
  }, [classrooms, selectedClassId]);

  // 3. Fetch Rekapitulasi Nilai Siswa untuk Sesi & Kelas Terpilih
  const fetchSessionResults = useCallback(async (sessionId, classId = selectedClassId) => {
    if (!sessionId) {
      setSessionResults(null);
      return;
    }

    setIsLoadingResults(true);
    setResultsError('');
    try {
      const clsParam = (classId && classId !== 'ALL') ? classId : null;
      const data = await getSessionStudentResultsApi(sessionId, clsParam);
      setSessionResults(data);
    } catch (err) {
      console.error('Gagal mengambil rekapitulasi nilai sesi:', err);
      setResultsError(err.response?.data?.error || 'Gagal memuat rekapitulasi nilai siswa.');
      setSessionResults(null);
    } finally {
      setIsLoadingResults(false);
    }
  }, [selectedClassId]);

  useEffect(() => {
    if (selectedSessionId) {
      fetchSessionResults(selectedSessionId, selectedClassId);
    }
  }, [selectedSessionId, selectedClassId, fetchSessionResults]);

  // 4. Fetch Rincian Lembar Jawaban Siswa (Breakdown Modal per Pengerjaan)
  const handleOpenBreakdownModal = async (student, attemptRow = null) => {
    const targetAttemptId = attemptRow?.attempt_id || student.attempt_id;
    if (!targetAttemptId) return;
    setSelectedAttempt({
      ...student,
      attempt_number: attemptRow?.attempt_number || 1,
    });
    setIsLoadingBreakdown(true);
    setBreakdownFilter('ALL');
    try {
      const data = await getStudentAttemptBreakdownApi(
        targetAttemptId,
        attemptRow?.history_id || null,
        attemptRow?.attempt_number || null
      );
      setBreakdownData(data);
    } catch (err) {
      console.error('Gagal memuat rincian lembar jawaban:', err);
      setBreakdownData(null);
    } finally {
      setIsLoadingBreakdown(false);
    }
  };

  const handleCloseBreakdownModal = () => {
    setSelectedAttempt(null);
    setBreakdownData(null);
  };

  // 4b. Handler Buka / Batal Akses Remidi Siswa (Satuan)
  const handleOpenRemedialModal = (student, mode = 'open') => {
    setRemedialStudent(student);
    setRemedialModalMode(mode);
  };

  const handleCloseRemedialModal = () => {
    setRemedialStudent(null);
  };

  const handleConfirmOpenRemedial = async () => {
    if (!remedialStudent || !selectedSessionId) return;
    setIsOpeningRemedial(true);
    try {
      const res = await openStudentRemedialApi(selectedSessionId, remedialStudent.student_id, remedialModalMode);
      setRemedialFeedback({
        type: 'success',
        message: res.message || `Status remidi untuk ${remedialStudent.student_name} berhasil diperbarui.`
      });
      handleCloseRemedialModal();
      await fetchSessionResults(selectedSessionId, selectedClassId);
    } catch (err) {
      console.error('Gagal memproses akses remidi:', err);
      alert(err.response?.data?.error || 'Gagal memproses akses remidi siswa. Silakan coba lagi.');
    } finally {
      setIsOpeningRemedial(false);
    }
  };

  // 4c. Handler Buka Semua Remidi Serentak (Hanya Siswa yang Sudah Selesai Pengerjaan 1 / Terakhir)
  const handleConfirmBulkRemedial = async () => {
    if (!selectedSessionId) return;
    setIsOpeningBulkRemedial(true);
    try {
      const classroomParam = selectedClassId !== 'ALL' ? (selectedClassObj?.id || selectedClassObj?.name || selectedClassId) : null;
      const res = await openBulkRemedialApi(selectedSessionId, classroomParam, 'open');
      setRemedialFeedback({
        type: 'success',
        message: res.message || 'Berhasil membuka remidi serentak bagi siswa yang sudah selesai.'
      });
      setIsBulkRemedialModalOpen(false);
      await fetchSessionResults(selectedSessionId, selectedClassId);
    } catch (err) {
      console.error('Gagal membuka remidi massal:', err);
      alert(err.response?.data?.error || 'Gagal membuka remidi massal. Silakan coba lagi.');
    } finally {
      setIsOpeningBulkRemedial(false);
    }
  };

  // 5. Isolasi Data Siswa Berdasarkan Kelas Terpilih
  const classStudents = useMemo(() => {
    if (!sessionResults?.students) return [];
    if (selectedClassId === 'ALL') return sessionResults.students;

    const targetName = selectedClassObj?.name?.trim().toLowerCase();
    const targetNameClean = targetName ? targetName.replace(/\s+/g, '') : '';
    const targetIdStr = String(selectedClassId);

    return sessionResults.students.filter((st) => {
      if (st.classroom_id && String(st.classroom_id) === targetIdStr) return true;
      if (targetName && st.classroom_name) {
        const cName = st.classroom_name.trim().toLowerCase();
        if (cName === targetName || cName.replace(/\s+/g, '') === targetNameClean) return true;
      }
      return false;
    });
  }, [sessionResults, selectedClassId, selectedClassObj]);

  // 6. Hitung Statistik Nilai Khusus Kelas Terpilih (berdasarkan pengerjaan terbaru per siswa)
  const classStats = useMemo(() => {
    const total = classStudents.length;
    const isStudentSubmitted = (s) => (
      s.has_submitted_any !== undefined
        ? Boolean(s.has_submitted_any)
        : (s.status === 'SUBMITTED' || s.is_remedial_allowed || Boolean(s.finished_at))
    );
    const isStudentWorking = (s) => (
      s.is_working_any !== undefined
        ? Boolean(s.is_working_any)
        : (!isStudentSubmitted(s) && s.status !== 'NOT_STARTED')
    );

    const submitted = classStudents.filter(isStudentSubmitted);
    const submittedCount = submitted.length;
    const inProgressCount = classStudents.filter(isStudentWorking).length;
    const eligibleBulkRemedialCount = classStudents.filter((s) => Boolean(s.can_open_remedial)).length;

    let average = '-';
    let highest = 0;
    let lowest = 0;

    if (submittedCount > 0) {
      const latestScores = [];
      for (const s of submitted) {
        if (Array.isArray(s.attempts) && s.attempts.length > 0) {
          const submittedAttempts = s.attempts.filter(
            (a) => a.status === 'SUBMITTED' && !a.has_ungraded_essay && a.total_score !== null && a.total_score !== undefined
          );
          if (submittedAttempts.length > 0) {
            const latest = submittedAttempts[submittedAttempts.length - 1];
            latestScores.push(Number(latest.total_score) || 0);
          }
        } else if (!s.has_ungraded_essay && s.total_score !== null && s.total_score !== undefined) {
          latestScores.push(Number(s.total_score) || 0);
        }
      }

      if (latestScores.length > 0) {
        const sum = latestScores.reduce((a, b) => a + b, 0);
        average = Math.round((sum / latestScores.length) * 10) / 10;
        highest = Math.max(...latestScores);
        lowest = Math.min(...latestScores);
      }
    }

    return {
      total,
      submittedCount,
      inProgressCount,
      eligibleBulkRemedialCount,
      average,
      highest,
      lowest,
    };
  }, [classStudents]);

  // 7. Filter Akhir Data Siswa (Tab Status + Search Query)
  const filteredStudents = useMemo(() => {
    if (!classStudents) return [];

    return classStudents.filter((st) => {
      const isStudentSubmitted = (
        st.has_submitted_any !== undefined
          ? Boolean(st.has_submitted_any)
          : (st.status === 'SUBMITTED' || st.is_remedial_allowed || Boolean(st.finished_at))
      );
      const isStudentWorking = (
        st.is_working_any !== undefined
          ? Boolean(st.is_working_any)
          : (!isStudentSubmitted && st.status !== 'NOT_STARTED')
      );

      if (statusTab === 'SUBMITTED' && !isStudentSubmitted) return false;
      if (statusTab === 'IN_PROGRESS' && !isStudentWorking) return false;

      // Filter Pencarian Teks
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = st.student_name?.toLowerCase().includes(q);
        const matchNisn = st.nisn?.toLowerCase().includes(q);
        const matchClass = st.classroom_name?.toLowerCase().includes(q);
        if (!matchName && !matchNisn && !matchClass) return false;
      }

      return true;
    });
  }, [classStudents, statusTab, searchQuery]);

  // Helper Durasi Pengerjaan
  const formatDuration = (started, finished) => {
    if (!started || !finished) return '-';
    try {
      const start = new Date(started).getTime();
      const end = new Date(finished).getTime();
      const diffMinutes = Math.round((end - start) / 60000);
      if (diffMinutes < 1) return '< 1 Menit';
      return `${diffMinutes} Menit`;
    } catch {
      return '-';
    }
  };

  // Current session object for quick info
  const currentSessionObj = useMemo(() => {
    return sessions.find((s) => String(s.id) === String(selectedSessionId)) || null;
  }, [sessions, selectedSessionId]);

  // Handler Download Rekapitulasi Nilai & Analisis Butir Soal ke Excel (.xlsx) Sesuai Filter
  const handleDownloadExcel = async () => {
    if (!selectedSessionId) {
      alert('Silakan pilih sesi ujian terlebih dahulu.');
      return;
    }
    setIsExportingExcel(true);
    try {
      const currentPkgTitle = currentSessionObj?.title || 'Rekap_Ujian';
      const classNameForFile = selectedClassObj?.name || (selectedClassId !== 'ALL' ? selectedClassId : (currentSessionObj?.classroom_display || currentSessionObj?.classroom_name || 'Semua_Kelas'));
      const statusSuffix = statusTab !== 'ALL' ? `_${statusTab}` : '';
      const cleanFilename = `Rekap_Nilai_${currentPkgTitle}_${classNameForFile}${statusSuffix}.xlsx`.replace(/[^\w.-]/g, '_');
      
      const classroomParam = selectedClassId !== 'ALL' ? (selectedClassObj?.name || selectedClassId) : null;
      const statusParam = statusTab !== 'ALL' ? statusTab : null;

      await downloadSessionResultsExcelApi(selectedSessionId, cleanFilename, classroomParam, statusParam);
    } catch (err) {
      console.error('Gagal mengunduh file excel rekapitulasi nilai:', err);
      alert('Gagal mengunduh rekap Excel: ' + (err.response?.data?.error || err.message || 'Terjadi kesalahan'));
    } finally {
      setIsExportingExcel(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6">
      {/* ======================================================== */}
      {/* 1. HEADER HALAMAN & INTEGRASI QUICK ACTIONS               */}
      {/* ======================================================== */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-600 shadow-2xs">
              <Award className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-zinc-900 tracking-tight">
                Rekap Nilai Siswa
              </h1>
              <p className="text-xs sm:text-sm text-zinc-500 mt-0.5 leading-relaxed">
                Hasil penilaian otomatis, analisis lembar jawaban per butir soal, dan integrasi dengan Berita Acara E-Jurnal.
              </p>
            </div>
          </div>
        </div>

        {/* Tombol Segarkan Data */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => fetchSessionResults(selectedSessionId)}
            disabled={isLoadingResults || !selectedSessionId}
            className="p-2.5 bg-white hover:bg-zinc-50 text-zinc-700 border border-zinc-200 rounded-lg text-xs font-medium transition disabled:opacity-50 shadow-2xs active:scale-[0.98] cursor-pointer"
            title="Segarkan Rekap Nilai"
          >
            <RefreshCw className={`w-4 h-4 ${isLoadingResults ? 'animate-spin text-emerald-600' : 'text-zinc-600'}`} />
          </button>
        </div>
      </div>

      {/* ======================================================== */}
      {/* 2. FILTER MULTI-LEVEL (PAKET SOAL, KELAS, & SESI UJIAN)  */}
      {/* ======================================================== */}
      <div className="bg-white rounded-xl p-5 border border-zinc-200/90 shadow-2xs space-y-4">
        <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-700">
            <Filter className="w-3.5 h-3.5 text-zinc-500" />
            <span>Pilih Paket Soal, Rombel Kelas, & Sesi Ujian</span>
          </div>
          <span className="text-[11px] text-zinc-400 font-mono">
            {filteredSessions.length} sesi tersedia
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* 1. Filter Paket Soal */}
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
              1. Filter Paket Soal:
            </label>
            <select
              value={selectedPackageId}
              onChange={(e) => setSelectedPackageId(e.target.value)}
              className="w-full text-xs bg-zinc-50 hover:bg-white focus:bg-white border border-zinc-300 rounded-lg p-2.5 text-zinc-800 focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 outline-none transition font-medium cursor-pointer"
            >
              <option value="ALL">-- Seluruh Paket Soal Mandiri ({packages.length}) --</option>
              {packages.map((pkg) => (
                <option key={pkg.id} value={pkg.id}>
                  {pkg.subject_name || pkg.subjectName} — {pkg.title}
                </option>
              ))}
            </select>
          </div>

          {/* 2. Filter Kelas / Rombel */}
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
              2. Filter Kelas / Rombel:
            </label>
            <select
              value={selectedClassId}
              onChange={(e) => setSelectedClassId(e.target.value)}
              className="w-full text-xs bg-zinc-50 hover:bg-white focus:bg-white border border-zinc-300 rounded-lg p-2.5 text-zinc-800 focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 outline-none transition font-medium cursor-pointer"
            >
              <option value="ALL">-- Seluruh Kelas ({classrooms.length}) --</option>
              {classrooms.map((cls) => (
                <option key={cls.id} value={cls.id}>
                  {cls.name}
                </option>
              ))}
            </select>
          </div>

          {/* 3. Pilih Sesi Ujian Terbuka */}
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
              3. Sesi Ujian Aktif:
            </label>
            <select
              value={selectedSessionId}
              onChange={(e) => setSelectedSessionId(e.target.value)}
              disabled={filteredSessions.length === 0}
              className="w-full text-xs bg-emerald-50/50 hover:bg-emerald-50 focus:bg-white border border-emerald-300/80 rounded-lg p-2.5 text-emerald-950 font-semibold focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 outline-none transition cursor-pointer disabled:opacity-50"
            >
              {filteredSessions.length === 0 ? (
                <option value="">Tidak ada sesi yang cocok</option>
              ) : (
                filteredSessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title} ({s.classroom_display || s.classroom_name || 'Semua Kelas'})
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        {/* Ringkasan Info Sesi Terpilih */}
        {currentSessionObj && (
          <div className="bg-zinc-50 border border-zinc-200/80 rounded-lg p-3 text-xs flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3 text-zinc-700">
              <span className="font-bold text-zinc-900">{currentSessionObj.title}</span>
              <span className="text-zinc-300">•</span>
              <span>Mapel: <strong>{currentSessionObj.subject_name || currentSessionObj.subjectName || '-'}</strong></span>
              <span className="text-zinc-300">•</span>
              <span>Kelas: <strong>{currentSessionObj.classroom_display || currentSessionObj.classroom_name || 'Semua Kelas'}</strong></span>
              <span className="text-zinc-300">•</span>
              <span>Durasi: <strong>{currentSessionObj.duration_minutes || currentSessionObj.durationMinutes} Menit</strong></span>
            </div>
            <div className="text-[11px] font-mono text-zinc-500">
              ID Sesi: {currentSessionObj.id?.slice(0, 8)}...
            </div>
          </div>
        )}
      </div>

      {/* ======================================================== */}
      {/* 3. 4 KPI STATISTIK KARTU NILAI KELAS                    */}
      {/* ======================================================== */}
      {sessionResults && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {/* Card 1: Total Peserta */}
          <div className="bg-white rounded-xl p-4 sm:p-5 border border-zinc-200/90 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">Total Peserta</span>
              <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600">
                <Users className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl sm:text-3xl font-extrabold font-mono text-zinc-900">
                {classStats.total}
              </span>
              <span className="text-xs text-zinc-500 font-medium">Siswa</span>
            </div>
            <div className="text-[11px] text-zinc-400 mt-1">
              {selectedClassObj ? `Terdaftar di kelas ${selectedClassObj.name}` : 'Terdaftar dalam sesi ini'}
            </div>
          </div>

          {/* Card 2: Sudah Selesai / Terkirim */}
          <div className="bg-white rounded-xl p-4 sm:p-5 border border-zinc-200/90 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">Selesai / Terkirim</span>
              <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600">
                <CheckCircle2 className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl sm:text-3xl font-extrabold font-mono text-emerald-600">
                {classStats.submittedCount}
              </span>
              <span className="text-xs text-zinc-500 font-medium">
                {classStats.total > 0
                  ? `(${Math.round((classStats.submittedCount / classStats.total) * 100)}%)`
                  : ''}
              </span>
            </div>
            <div className="text-[11px] text-zinc-400 mt-1">Lembar jawaban terarsip</div>
          </div>

          {/* Card 3: Rata-Rata Nilai */}
          <div className="bg-white rounded-xl p-4 sm:p-5 border border-zinc-200/90 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">Rata-Rata Kelas</span>
              <div className="w-8 h-8 rounded-lg bg-amber-50 border border-amber-100 flex items-center justify-center text-amber-600">
                <TrendingUp className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl sm:text-3xl font-extrabold font-mono text-amber-600">
                {classStats.average}
              </span>
              <span className="text-xs text-zinc-500 font-medium">/ 100</span>
            </div>
            <div className="text-[11px] text-zinc-400 mt-1">Skor rerata {selectedClassObj?.name || 'kelas'}</div>
          </div>

          {/* Card 4: Tertinggi & Terendah */}
          <div className="bg-white rounded-xl p-4 sm:p-5 border border-zinc-200/90 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">Tertinggi / Terendah</span>
              <div className="w-8 h-8 rounded-lg bg-violet-50 border border-violet-100 flex items-center justify-center text-violet-600">
                <Award className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-2 flex items-baseline gap-2 font-mono">
              <span className="text-xl sm:text-2xl font-black text-emerald-600">
                {classStats.highest}
              </span>
              <span className="text-zinc-400 font-light">/</span>
              <span className="text-xl sm:text-2xl font-black text-rose-500">
                {classStats.lowest}
              </span>
            </div>
            <div className="text-[11px] text-zinc-400 mt-1">Rentang nilai siswa</div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* 4. TABEL REKAPITULASI NILAI & ACTION LIHAT LEMBAR JAWABAN */}
      {/* ======================================================== */}
      <div className="bg-white rounded-xl border border-zinc-200/90 shadow-2xs overflow-hidden">
        {/* Toolbar Pencarian & Filter Tab */}
        <div className="p-4 border-b border-zinc-100 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 bg-zinc-50/50">
          {/* Status Tabs */}
          <div className="flex items-center gap-1 bg-zinc-200/70 p-1 rounded-lg overflow-x-auto">
            <button
              type="button"
              onClick={() => setStatusTab('SUBMITTED')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition whitespace-nowrap ${
                statusTab === 'SUBMITTED'
                  ? 'bg-white text-zinc-900 shadow-2xs font-semibold'
                  : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Selesai ({classStats.submittedCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusTab('IN_PROGRESS')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition whitespace-nowrap ${
                statusTab === 'IN_PROGRESS'
                  ? 'bg-white text-zinc-900 shadow-2xs font-semibold'
                  : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Sedang Mengerjakan ({classStats.inProgressCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusTab('ALL')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition whitespace-nowrap ${
                statusTab === 'ALL'
                  ? 'bg-white text-zinc-900 shadow-2xs font-semibold'
                  : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Semua Peserta ({classStats.total})
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Search Box */}
            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="Cari nama siswa atau NISN..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full text-xs pl-8 pr-3 py-1.5 bg-white border border-zinc-300 rounded-lg text-zinc-800 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition"
              />
            </div>

            {/* Tombol Unduh Rekap Excel di Atas Tabel */}
            <button
              type="button"
              onClick={handleDownloadExcel}
              disabled={isExportingExcel || !selectedSessionId}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-300 text-white text-xs font-semibold transition shadow-2xs active:scale-[0.98] shrink-0 cursor-pointer disabled:cursor-not-allowed"
              title="Unduh seluruh rekapitulasi nilai multi-sheet (Pengerjaan 1, 2, dst.) ke format Excel (.xlsx)"
            >
              <FileSpreadsheet className={`w-3.5 h-3.5 ${isExportingExcel ? 'animate-bounce' : ''}`} />
              <span className="hidden sm:inline">{isExportingExcel ? 'Menyiapkan...' : 'Download Excel'}</span>
              <span className="sm:hidden">Excel</span>
            </button>

            {/* Tombol Buka Semua Remidi Serentak Sesuai Filter */}
            <button
              type="button"
              onClick={() => setIsBulkRemedialModalOpen(true)}
              disabled={!selectedSessionId || classStats.eligibleBulkRemedialCount === 0 || isOpeningBulkRemedial}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 disabled:bg-amber-200 text-white text-xs font-semibold transition shadow-2xs active:scale-[0.98] shrink-0 cursor-pointer disabled:cursor-not-allowed"
              title="Buka akses remidi serentak bagi seluruh siswa yang sudah selesai sesuai filter kelas & sesi aktif"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${isOpeningBulkRemedial ? 'animate-spin' : ''}`} />
              <span>Buka Semua Remidi</span>
              {classStats.eligibleBulkRemedialCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-white/25 text-[10px] font-mono font-bold">
                  {classStats.eligibleBulkRemedialCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Remedial Feedback Banner */}
        {remedialFeedback && (
          <div className="mx-4 mt-3 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between shadow-2xs">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-amber-600 shrink-0" />
              <span className="font-medium">{remedialFeedback.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setRemedialFeedback(null)}
              className="p-1 hover:bg-amber-100 rounded text-amber-700 hover:text-amber-900 transition font-bold"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Tabel Data Siswa */}
        <div className="overflow-x-auto border-t-2 border-slate-300">
          {isLoadingResults ? (
            <div className="py-16 text-center space-y-3">
              <RefreshCw className="w-8 h-8 text-emerald-600 animate-spin mx-auto" />
              <div className="text-xs text-zinc-500 font-medium">Memuat rekap nilai siswa...</div>
            </div>
          ) : resultsError ? (
            <div className="py-14 text-center space-y-3 px-4">
              <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
                <AlertCircle className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-semibold text-zinc-800">
                  {resultsError.includes('500') || resultsError.includes('Gagal memuat')
                    ? 'Belum Ada Aktivitas Pengerjaan Sesi Ini'
                    : resultsError}
                </div>
                <p className="text-xs text-zinc-500 max-w-md mx-auto leading-relaxed">
                  Belum ada siswa yang mulai atau mengirimkan lembar jawaban pada sesi ujian ini. Nilai dan analisis butir soal akan otomatis terdata secara real-time saat siswa mulai mengerjakan.
                </p>
              </div>
              <button
                type="button"
                onClick={() => fetchSessionResults(selectedSessionId)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white border border-zinc-300 text-zinc-700 hover:bg-zinc-50 text-xs font-semibold shadow-2xs transition cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-zinc-500" />
                <span>Segarkan Data</span>
              </button>
            </div>
          ) : !selectedSessionId ? (
            <div className="py-16 text-center space-y-2 text-zinc-400">
              <Filter className="w-8 h-8 mx-auto text-zinc-300" />
              <div className="text-xs font-medium">Silakan pilih sesi ujian pada filter di atas untuk melihat nilai.</div>
            </div>
          ) : filteredStudents.length === 0 ? (
            <div className="py-14 text-center space-y-3 px-4">
              <div className="w-12 h-12 rounded-xl bg-zinc-100 border border-zinc-200 text-zinc-400 flex items-center justify-center mx-auto">
                <Users className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-semibold text-zinc-700">Belum Ada Siswa yang Terdata</div>
                <p className="text-xs text-zinc-400 max-w-sm mx-auto">
                  {searchQuery 
                    ? `Tidak ditemukan siswa dengan kata kunci "${searchQuery}". Coba kata kunci lain.`
                    : statusTab === 'SUBMITTED'
                      ? `Belum ada siswa ${selectedClassObj ? `kelas ${selectedClassObj.name}` : ''} yang berstatus Selesai pada sesi ini.`
                      : `Belum ada siswa ${selectedClassObj ? `kelas ${selectedClassObj.name}` : ''} yang terdaftar atau mengerjakan sesi ini.`}
                </p>
              </div>
            </div>
          ) : (
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-200/80 border-b-2 border-b-slate-400 text-slate-800 font-bold uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="py-3 px-2.5 text-center w-11 border-r border-r-slate-300">No</th>
                  <th className="py-3 px-2.5 border-r border-r-slate-300">NISN</th>
                  <th className="py-3 px-3 min-w-[180px] border-r border-r-slate-300">Nama Siswa</th>
                  <th className="py-3 px-2.5 text-center border-r-2 border-r-slate-400">Kelas</th>
                  <th className="py-3 px-2.5 text-center border-r border-r-slate-300">Pengerjaan</th>
                  <th className="py-3 px-2.5 text-center border-r border-r-slate-300">Waktu Selesai</th>
                  <th className="py-3 px-2.5 text-center border-r border-r-slate-300">Durasi</th>
                  <th className="py-3 px-2.5 text-center border-r border-r-slate-300">Jawaban Benar</th>
                  <th className="py-3 px-2.5 text-center border-r border-r-slate-300">Sensor Anti-Cheat</th>
                  <th className="py-3 px-2.5 text-center border-r border-r-slate-300">Status</th>
                  <th className="py-3 px-2.5 text-center border-r border-r-slate-300">Nilai Akhir</th>
                  <th className="py-3 px-3 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {filteredStudents.map((st, idx) => {
                  const attemptsList = Array.isArray(st.attempts) && st.attempts.length > 0
                    ? st.attempts
                    : [
                        {
                          attempt_number: 1,
                          attempt_id: st.attempt_id,
                          history_id: null,
                          status: st.status,
                          status_label: st.status_label,
                          total_score: st.total_score,
                          correct_count: st.correct_count,
                          total_questions: st.total_questions,
                          has_ungraded_essay: st.has_ungraded_essay,
                          essay_graded_count: st.essay_graded_count,
                          total_essay_questions: st.total_essay_questions,
                          violation_count: st.violation_count,
                          is_remedial_allowed: st.is_remedial_allowed,
                          started_at: st.started_at,
                          finished_at: st.finished_at,
                          finished_date: st.finished_date,
                          finished_time: st.finished_time,
                        },
                      ];

                  const hasMultipleAttempts = attemptsList.length > 1;
                  const baseStudentBg = idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white';

                  return attemptsList.map((attRow, aIdx) => {
                    const isFirstRow = aIdx === 0;
                    const isLastRow = aIdx === attemptsList.length - 1;
                    const attNum = attRow.attempt_number || aIdx + 1;
                    const rowStatus = attRow.status;
                    const canInspectRow = Boolean(
                      (attRow.attempt_id || attRow.history_id) &&
                      rowStatus !== 'NOT_STARTED' &&
                      rowStatus !== 'REMEDIAL_WAITING'
                    );

                    // Pemisah antar siswa: garis horizontal solid gelap 2px (border-b-slate-400)
                    // Pemisah antar Pengerjaan 1 & 2 (siswa yg sama): garis solid amber 2px (border-b-amber-400) agar sangat mencolok
                    const detailBottomBorder = isLastRow
                      ? 'border-b-2 border-b-slate-400'
                      : 'border-b-2 border-b-amber-400';
                    const detailCellClass = `border-r border-r-slate-300 ${detailBottomBorder}`;
                    const mergedCellBg = hasMultipleAttempts ? 'bg-amber-50/70' : '';
                    const mergedCellBase = `border-b-2 border-b-slate-400 border-r border-r-slate-300 ${mergedCellBg}`;
                    const rowAttemptBg = hasMultipleAttempts
                      ? (aIdx % 2 === 1 ? 'bg-amber-50/50' : 'bg-white')
                      : baseStudentBg;

                    return (
                      <tr
                        key={`${st.student_id || idx}-att-${attNum}`}
                        className={`${rowAttemptBg} hover:bg-emerald-50/40 transition`}
                      >
                        {isFirstRow && (
                          <>
                            <td
                              rowSpan={attemptsList.length}
                              className={`py-3 px-2.5 text-center font-mono font-bold text-slate-600 align-middle ${mergedCellBase} ${
                                hasMultipleAttempts ? 'border-l-4 border-l-amber-500' : ''
                              }`}
                            >
                              {idx + 1}
                            </td>
                            <td
                              rowSpan={attemptsList.length}
                              className={`py-3 px-2.5 font-mono text-slate-700 align-middle whitespace-nowrap ${mergedCellBase}`}
                            >
                              {st.nisn || '-'}
                            </td>
                            <td
                              rowSpan={attemptsList.length}
                              className={`py-3 px-3 align-middle ${mergedCellBase}`}
                            >
                              <div className="flex items-center gap-2">
                                <div className={`w-7 h-7 rounded-full border-2 flex items-center justify-center font-bold text-[11px] shrink-0 ${
                                  hasMultipleAttempts
                                    ? 'bg-amber-100 border-amber-400 text-amber-900'
                                    : 'bg-slate-100 border-slate-300 text-slate-700'
                                }`}>
                                  {st.student_name ? st.student_name.charAt(0).toUpperCase() : 'S'}
                                </div>
                                <div className="min-w-0">
                                  <div className="font-bold text-slate-900 leading-snug">
                                    {st.student_name}
                                  </div>
                                  {hasMultipleAttempts && (
                                    <span className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded bg-amber-500 text-white text-[10px] font-bold tracking-wide whitespace-nowrap shadow-2xs">
                                      <span>{attemptsList.length}x Pengerjaan</span>
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td
                              rowSpan={attemptsList.length}
                              className={`py-3 px-2.5 text-center text-slate-800 font-bold align-middle whitespace-nowrap border-b-2 border-b-slate-400 ${
                                hasMultipleAttempts
                                  ? 'bg-amber-50/70 border-r-2 border-r-amber-500'
                                  : 'border-r-2 border-r-slate-400'
                              }`}
                            >
                              {st.classroom_name || '-'}
                            </td>
                          </>
                        )}

                        {/* Kolom Pengerjaan Ke- */}
                        <td className={`py-3 px-2.5 text-center ${detailCellClass}`}>
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[10px] font-bold font-mono border whitespace-nowrap ${
                              attNum >= 2
                                ? 'bg-amber-500 text-white border-amber-600 shadow-2xs'
                                : 'bg-slate-100 text-slate-800 border-slate-300'
                            }`}
                          >
                            Pengerjaan {attNum}
                          </span>
                        </td>

                        {/* Waktu Selesai */}
                        <td className={`py-3 px-2.5 text-center ${detailCellClass}`}>
                          {attRow.finished_at ? (
                            <div className="flex flex-col items-center leading-tight">
                              <span className="font-mono text-slate-800 text-[11px] font-semibold whitespace-nowrap">
                                {attRow.finished_date && attRow.finished_date !== '-'
                                  ? attRow.finished_date
                                  : new Date(attRow.finished_at).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}
                              </span>
                              <span className="font-mono text-slate-500 text-[10px] whitespace-nowrap">
                                {attRow.finished_time && attRow.finished_time !== '-'
                                  ? `${attRow.finished_time} WIB`
                                  : `${new Date(attRow.finished_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })} WIB`}
                              </span>
                            </div>
                          ) : (
                            <span className="text-slate-400 font-mono text-xs">-</span>
                          )}
                        </td>

                        {/* Durasi */}
                        <td className={`py-3 px-2.5 text-center text-slate-700 font-mono text-[11px] whitespace-nowrap ${detailCellClass}`}>
                          {formatDuration(attRow.started_at, attRow.finished_at)}
                        </td>

                        {/* Jawaban Benar */}
                        <td className={`py-3 px-2.5 text-center whitespace-nowrap ${detailCellClass}`}>
                          {rowStatus === 'SUBMITTED' ? (
                            <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-700">
                              <span className="text-emerald-600 font-bold">{attRow.correct_count ?? 0}</span>
                              <span className="text-slate-400">/</span>
                              <span>{attRow.total_questions ?? sessionResults.total_questions ?? 0}</span>
                            </span>
                          ) : (
                            <span className="text-slate-400 font-mono">-</span>
                          )}
                        </td>

                        {/* Sensor Anti-Cheat */}
                        <td className={`py-3 px-2.5 text-center ${detailCellClass}`}>
                          {rowStatus === 'NOT_STARTED' || rowStatus === 'REMEDIAL_WAITING' ? (
                            <span className="text-slate-400 font-mono">-</span>
                          ) : attRow.violation_count > 0 ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-600 border border-rose-300 whitespace-nowrap">
                              <ShieldAlert className="w-3 h-3" />
                              <span>{attRow.violation_count} Pelanggaran</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-300 whitespace-nowrap">
                              <ShieldCheck className="w-3 h-3" />
                              <span>0 Bersih</span>
                            </span>
                          )}
                        </td>

                        {/* Status */}
                        <td className={`py-3 px-2.5 text-center ${detailCellClass}`}>
                          {rowStatus === 'REMEDIAL_WAITING' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-900 border border-amber-400 shadow-2xs whitespace-nowrap">
                              <Clock className="w-3 h-3 text-amber-700" />
                              <span>Menunggu Siswa</span>
                            </span>
                          ) : rowStatus === 'SUBMITTED' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-300 whitespace-nowrap">
                              <CheckCircle className="w-3 h-3 text-emerald-600" />
                              <span>Selesai</span>
                            </span>
                          ) : rowStatus === 'LOCKED_VIOLATION' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-300 whitespace-nowrap">
                              <AlertTriangle className="w-3 h-3 text-rose-500" />
                              <span>Terkunci</span>
                            </span>
                          ) : rowStatus === 'NOT_STARTED' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-600 border border-slate-300 whitespace-nowrap">
                              <Clock className="w-3 h-3 text-slate-400" />
                              <span>Belum Masuk</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-300 whitespace-nowrap">
                              <Clock className="w-3 h-3 text-blue-500" />
                              <span>Mengerjakan</span>
                            </span>
                          )}
                        </td>

                        {/* Nilai Akhir */}
                        <td className={`py-3 px-2.5 text-center ${detailCellClass}`}>
                          {attRow.has_ungraded_essay ? (
                            <div className="flex flex-col items-center gap-1">
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-300 font-semibold text-xs shadow-2xs whitespace-nowrap">
                                <Clock className="w-3.5 h-3.5 text-amber-600" />
                                <span>Belum Dinilai</span>
                              </span>
                              <span className="text-[10px] text-slate-400 font-medium whitespace-nowrap">
                                {attRow.essay_graded_count !== undefined ? `${attRow.essay_graded_count}/${attRow.total_essay_questions || 0} Esai Dinilai` : 'Menunggu Koreksi'}
                              </span>
                            </div>
                          ) : attRow.total_score !== null && attRow.total_score !== undefined && rowStatus === 'SUBMITTED' ? (
                            <div className="inline-flex items-baseline gap-1 px-2.5 py-1 rounded-lg bg-zinc-900 text-white font-mono font-bold text-xs shadow-2xs whitespace-nowrap">
                              <span className="text-sm font-black text-emerald-400">{attRow.total_score}</span>
                              <span className="text-[10px] text-zinc-400">/ 100</span>
                            </div>
                          ) : (
                            <span className="text-slate-400 font-mono">-</span>
                          )}
                        </td>

                        {/* Aksi */}
                        <td className={`py-3 px-3 text-center ${detailBottomBorder}`}>
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenBreakdownModal(st, attRow)}
                              disabled={!canInspectRow}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-emerald-50 border border-slate-300 hover:border-emerald-400 text-slate-700 hover:text-emerald-700 font-semibold text-xs transition shadow-2xs active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                              title={
                                canInspectRow
                                  ? `Lihat Rincian Lembar Jawaban Pengerjaan ${attNum}`
                                  : rowStatus === 'REMEDIAL_WAITING'
                                    ? 'Menunggu siswa mengerjakan remidi'
                                    : 'Siswa belum memulai ujian'
                              }
                            >
                              <Eye className="w-3.5 h-3.5 text-emerald-600" />
                              <span>Lihat Jawaban</span>
                            </button>

                            {isLastRow && st.has_submitted_any && (
                              st.is_remedial_allowed ? (
                                <button
                                  type="button"
                                  onClick={() => handleOpenRemedialModal(st, 'close')}
                                  disabled={isOpeningRemedial}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-semibold text-xs transition shadow-2xs active:scale-[0.98] cursor-pointer bg-amber-500 hover:bg-rose-600 text-white border border-amber-600 hover:border-rose-600 whitespace-nowrap"
                                  title="Klik untuk membatalkan akses remidi (data pengerjaan sebelumnya tetap tersimpan aman)"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  <span>Batal Remidi</span>
                                </button>
                              ) : st.can_open_remedial ? (
                                <button
                                  type="button"
                                  onClick={() => handleOpenRemedialModal(st, 'open')}
                                  disabled={isOpeningRemedial}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-semibold text-xs transition shadow-2xs active:scale-[0.98] cursor-pointer bg-white hover:bg-amber-50 border border-amber-300 hover:border-amber-400 text-amber-800 whitespace-nowrap"
                                  title="Buka akses pengerjaan remidi berikutnya untuk siswa ini"
                                >
                                  <RotateCcw className="w-3.5 h-3.5 text-amber-600" />
                                  <span>Buka Remidi</span>
                                </button>
                              ) : null
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  });
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* ======================================================== */}
      {/* 5. MODAL DETAIL LEMBAR JAWABAN SISWA                     */}
      {/* ======================================================== */}
      {selectedAttempt && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 animate-fade-in">
          <div className="bg-white rounded-2xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-zinc-200 overflow-hidden">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-zinc-200 bg-zinc-50 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-600 font-bold shrink-0">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-bold text-zinc-900 flex items-center gap-2 flex-wrap">
                    <span>Lembar Jawaban: {selectedAttempt.student_name}</span>
                    <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[11px] font-mono font-bold border border-amber-200">
                      Pengerjaan {breakdownData?.attempt_number || selectedAttempt.attempt_number || 1}
                    </span>
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 mt-0.5 font-medium">
                    <span>NISN: <strong>{selectedAttempt.nisn}</strong></span>
                    <span>•</span>
                    <span>Kelas: <strong>{selectedAttempt.classroom_name}</strong></span>
                    <span>•</span>
                    <span>{sessionResults?.subject_name}</span>
                  </div>
                </div>
              </div>

              {/* Close Button */}
              <button
                type="button"
                onClick={handleCloseBreakdownModal}
                className="p-2 rounded-lg bg-white hover:bg-zinc-100 text-zinc-500 hover:text-zinc-800 border border-zinc-200 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body (Scrollable) */}
            <div className="p-6 overflow-y-auto space-y-6 flex-1 bg-zinc-50/30">
              {isLoadingBreakdown ? (
                <div className="py-20 text-center space-y-3">
                  <RefreshCw className="w-8 h-8 text-emerald-600 animate-spin mx-auto" />
                  <div className="text-xs text-zinc-500 font-medium">Mengambil analisis lembar jawaban siswa...</div>
                </div>
              ) : !breakdownData ? (
                <div className="py-16 text-center space-y-2 text-zinc-400">
                  <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
                  <div className="text-xs font-semibold text-zinc-700">Rincian jawaban tidak dapat ditemukan.</div>
                </div>
              ) : (
                <>
                  {/* Score KPI Header Inside Modal */}
                  <div className="bg-white border border-zinc-200/90 rounded-xl p-4 shadow-2xs flex flex-col sm:flex-row items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <div className="w-16 h-16 rounded-xl bg-zinc-950 flex flex-col items-center justify-center text-white shrink-0 shadow-xs">
                        <span className="text-2xl font-black font-mono text-emerald-400">
                          {breakdownData.total_score}
                        </span>
                        <span className="text-[9px] uppercase tracking-wider text-zinc-400">Skor Akhir</span>
                      </div>
                      <div>
                        <div className="text-xs text-zinc-400 uppercase font-semibold tracking-wider">Capaian Nilai</div>
                        <div className="text-sm font-bold text-zinc-900 mt-0.5">
                          {breakdownData.total_score} dari {breakdownData.total_max_points || 100} Poin Maksimal
                        </div>
                        <div className="text-xs text-zinc-500 mt-0.5">
                          Persentase: <strong>{breakdownData.total_max_points ? Math.round((breakdownData.total_score / breakdownData.total_max_points) * 100) : 0}%</strong>
                        </div>
                      </div>
                    </div>

                    {/* Breakdown Badges */}
                    <div className="flex items-center gap-2">
                      <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-center">
                        <div className="text-base font-bold font-mono text-emerald-700">{breakdownData.total_correct ?? 0}</div>
                        <div className="text-[10px] text-emerald-600 font-medium">Benar</div>
                      </div>
                      <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-center">
                        <div className="text-base font-bold font-mono text-rose-700">{breakdownData.total_incorrect ?? 0}</div>
                        <div className="text-[10px] text-rose-600 font-medium">Salah / Belum</div>
                      </div>
                      <div className="px-3 py-2 rounded-lg bg-zinc-100 border border-zinc-200 text-center">
                        <div className="text-base font-bold font-mono text-zinc-800">{breakdownData.total_questions ?? 0}</div>
                        <div className="text-[10px] text-zinc-600 font-medium">Total Soal</div>
                      </div>
                    </div>
                  </div>

                  {/* Filter Tabs Inside Modal */}
                  <div className="flex items-center gap-1 border-b border-zinc-200 pb-2">
                    <button
                      type="button"
                      onClick={() => setBreakdownFilter('ALL')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                        breakdownFilter === 'ALL'
                          ? 'bg-zinc-900 text-white'
                          : 'bg-white hover:bg-zinc-100 text-zinc-600 border border-zinc-200'
                      }`}
                    >
                      Semua Soal ({breakdownData.items?.length || 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setBreakdownFilter('CORRECT')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                        breakdownFilter === 'CORRECT'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-200'
                      }`}
                    >
                      Benar ({breakdownData.items?.filter((i) => i.status === 'CORRECT' || i.status === 'PARTIAL').length || 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setBreakdownFilter('INCORRECT')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                        breakdownFilter === 'INCORRECT'
                          ? 'bg-rose-600 text-white'
                          : 'bg-white hover:bg-rose-50 text-rose-700 border border-rose-200'
                      }`}
                    >
                      Salah ({breakdownData.items?.filter((i) => i.status === 'INCORRECT' || i.status === 'UNANSWERED').length || 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setBreakdownFilter('ESSAY')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                        breakdownFilter === 'ESSAY'
                          ? 'bg-blue-600 text-white'
                          : 'bg-white hover:bg-blue-50 text-blue-700 border border-blue-200'
                      }`}
                    >
                      Esai ({breakdownData.items?.filter((i) => i.question_type === 'ESSAY').length || 0})
                    </button>
                  </div>

                  {/* Question Breakdown List */}
                  <div className="space-y-4">
                    {breakdownData.items
                      ?.filter((item) => {
                        if (breakdownFilter === 'CORRECT') return item.status === 'CORRECT' || item.status === 'PARTIAL';
                        if (breakdownFilter === 'INCORRECT') return item.status === 'INCORRECT' || item.status === 'UNANSWERED';
                        if (breakdownFilter === 'ESSAY') return item.question_type === 'ESSAY';
                        return true;
                      })
                      .map((item, idx) => (
                        <div
                          key={item.question_id || idx}
                          className="bg-white rounded-xl border border-zinc-200/90 p-4 sm:p-5 shadow-2xs space-y-3"
                        >
                          {/* Item Header */}
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-2.5">
                            <div className="flex items-center gap-2">
                              <span className="w-7 h-7 rounded-lg bg-zinc-900 text-white font-mono font-bold text-xs flex items-center justify-center">
                                {item.order_number}
                              </span>
                              <span className="text-xs font-semibold text-zinc-600 uppercase tracking-wider">
                                {item.question_type === 'MULTIPLE_CHOICE' && 'Pilihan Ganda'}
                                {item.question_type === 'MULTIPLE_CHOICE_COMPLEX' && 'Pilihan Ganda Kompleks'}
                                {item.question_type === 'SHORT_ANSWER' && 'Isian Singkat'}
                                {item.question_type === 'TRUE_FALSE_MATRIX' && 'Matriks Benar / Salah'}
                                {item.question_type === 'MATCHING_PAIR' && 'Menjodohkan'}
                                {item.question_type === 'ESSAY' && 'Esai / Uraian'}
                              </span>
                            </div>

                            {/* Status Badge */}
                            <div>
                              {item.status === 'CORRECT' && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Benar (+{item.earned_points} Poin)</span>
                                </span>
                              )}
                              {item.status === 'PARTIAL' && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                  <Sparkles className="w-3.5 h-3.5" />
                                  <span>Sebagian (+{item.earned_points} Poin)</span>
                                </span>
                              )}
                              {item.status === 'INCORRECT' && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                  <X className="w-3.5 h-3.5" />
                                  <span>Salah (0 Poin)</span>
                                </span>
                              )}
                              {item.status === 'UNANSWERED' && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-zinc-100 text-zinc-600 border border-zinc-200">
                                  <span>Tidak Dijawab (0 Poin)</span>
                                </span>
                              )}
                              {item.status === 'ESSAY_GRADED' && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
                                  <Award className="w-3.5 h-3.5" />
                                  <span>Esai Dinilai (+{item.earned_points} / {item.points} Poin)</span>
                                </span>
                              )}
                              {item.status === 'ESSAY_PENDING' && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-violet-50 text-violet-700 border border-violet-200">
                                  <Clock className="w-3.5 h-3.5" />
                                  <span>Esai Menunggu Koreksi Guru</span>
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Teks Butir Soal (KaTeX Ready) */}
                          <div className="text-xs sm:text-sm font-medium text-zinc-800 leading-relaxed pt-1">
                            <MathText text={item.question_text} />
                          </div>

                          {/* Lampiran Gambar Soal (Jika Ada) */}
                          {(item.image_url || item.imageUrl) && (
                            <div className="pt-2">
                              <div className="inline-block p-2 rounded-xl bg-white border border-zinc-200 shadow-2xs max-w-full">
                                <img
                                  src={resolveImageUrl(item.image_url || item.imageUrl)}
                                  alt={`Gambar Soal Nomor ${item.number || idx + 1}`}
                                  className="max-h-64 sm:max-h-80 w-auto rounded-lg object-contain bg-white block"
                                  loading="lazy"
                                  onError={handleImageErrorFallback}
                                />
                              </div>
                            </div>
                          )}

                          {/* Opsi Pilihan Ganda Visualizer (Jika Pilihan Ganda) */}
                          {item.options && item.options.length > 0 && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
                              {item.options.map((opt) => {
                                const isCorrect = opt.is_correct;
                                const isChosen = opt.is_chosen;

                                let borderClass = 'border-zinc-200 bg-zinc-50/50 text-zinc-700';
                                if (isCorrect && isChosen) {
                                  borderClass = 'border-emerald-500 bg-emerald-50 text-emerald-900 font-semibold ring-1 ring-emerald-500/30';
                                } else if (isCorrect && !isChosen) {
                                  borderClass = 'border-emerald-300 bg-emerald-50/60 text-emerald-800';
                                } else if (!isCorrect && isChosen) {
                                  borderClass = 'border-rose-400 bg-rose-50 text-rose-900 line-through';
                                }

                                return (
                                  <div
                                    key={opt.id}
                                    className={`p-2.5 rounded-lg border text-xs flex flex-col gap-2 ${borderClass}`}
                                  >
                                    <div className="flex items-start gap-2 w-full">
                                      <span className="font-bold shrink-0">{opt.label}.</span>
                                      <div className="flex-1">
                                        <MathText text={opt.text} />
                                      </div>
                                      {isChosen && (
                                        <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-zinc-900 text-white shrink-0">
                                          Pilihan Siswa
                                        </span>
                                      )}
                                      {isCorrect && !isChosen && (
                                        <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-emerald-600 text-white shrink-0">
                                          Kunci
                                        </span>
                                      )}
                                    </div>
                                    {(opt.image_url || opt.imageUrl) && (
                                      <div className="mt-1 pl-5">
                                        <div className="inline-block p-1.5 rounded-lg bg-white border border-zinc-200 shadow-2xs max-w-full">
                                          <img
                                            src={resolveImageUrl(opt.image_url || opt.imageUrl)}
                                            alt={`Gambar Opsi ${opt.label}`}
                                            className="max-h-40 w-auto rounded object-contain bg-white block"
                                            loading="lazy"
                                            onError={handleImageErrorFallback}
                                          />
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {/* Lembar Perbandingan Jawaban Siswa vs Kunci Sistem */}
                          <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-3 text-xs space-y-2 mt-2">
                            <div className="flex items-start gap-2">
                              <span className="font-bold text-zinc-500 min-w-28 shrink-0">Jawaban Siswa:</span>
                              <span className={`font-semibold ${
                                item.status === 'CORRECT' 
                                  ? 'text-emerald-700' 
                                  : item.status === 'INCORRECT' 
                                    ? 'text-rose-600' 
                                    : 'text-zinc-800'
                              }`}>
                                {item.student_answer_display}
                              </span>
                            </div>
                            <div className="flex items-start gap-2">
                              <span className="font-bold text-zinc-500 min-w-28 shrink-0">Kunci Jawaban:</span>
                              <span className="font-semibold text-emerald-800">
                                {item.correct_answer_display}
                              </span>
                            </div>
                            {item.feedback && (
                              <div className="flex items-start gap-2 pt-1 border-t border-zinc-200/80">
                                <span className="font-bold text-blue-600 min-w-28 shrink-0">Catatan Guru:</span>
                                <span className="text-zinc-700 italic">{item.feedback}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                </>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-3.5 border-t border-zinc-200 bg-zinc-50 flex items-center justify-between">
              <span className="text-xs text-zinc-500">
                Tekan tombol di kanan untuk menutup lembar analisis.
              </span>
              <button
                type="button"
                onClick={handleCloseBreakdownModal}
                className="px-5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold transition active:scale-[0.98]"
              >
                Tutup Lembar Jawaban
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* 6. MODAL KONFIRMASI BUKA / BATAL REMIDI SISWA (SATUAN)   */}
      {/* ======================================================== */}
      {remedialStudent && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-zinc-200 overflow-hidden">
            {/* Header */}
            <div className={`px-6 py-4 border-b border-zinc-100 flex items-center justify-between ${
              remedialModalMode === 'close' ? 'bg-rose-50/50' : 'bg-amber-50/50'
            }`}>
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-xl border flex items-center justify-center font-bold shrink-0 ${
                  remedialModalMode === 'close'
                    ? 'bg-rose-500/10 border-rose-500/20 text-rose-600'
                    : 'bg-amber-500/10 border-amber-500/20 text-amber-600'
                }`}>
                  <RotateCcw className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-zinc-900">
                    {remedialModalMode === 'close' ? 'Batalkan Akses Remidi Siswa' : 'Buka Akses Remidi Siswa'}
                  </h3>
                  <p className="text-xs text-zinc-500">
                    {remedialModalMode === 'close'
                      ? 'Cabut izin remidi sebelum siswa mengerjakan ulang'
                      : 'Konfirmasi pembukaan pengerjaan remidi siswa'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCloseRemedialModal}
                disabled={isOpeningRemedial}
                className="w-8 h-8 rounded-lg hover:bg-zinc-100 text-zinc-400 hover:text-zinc-700 flex items-center justify-center transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-6 space-y-4 text-xs">
              <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200/80 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-zinc-900 text-sm">{remedialStudent.student_name}</span>
                  <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800">
                    Nilai Terakhir: {remedialStudent.total_score ?? 0}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-zinc-500 font-mono text-[11px]">
                  <span>NISN: <strong>{remedialStudent.nisn}</strong></span>
                  <span>•</span>
                  <span>Kelas: <strong>{remedialStudent.classroom_name}</strong></span>
                </div>
              </div>

              {remedialModalMode === 'close' ? (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 leading-relaxed text-[11px]">
                  Izin remidi akan ditutup kembali. <b>Data nilai dan lembar jawaban Pengerjaan 1 tetap tersimpan utuh dan aman di sistem.</b>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="font-semibold text-zinc-800 flex items-center gap-1.5 text-xs">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Ketentuan Sistem Remidi Multi-Pengerjaan:</span>
                  </div>
                  <ul className="space-y-2 text-zinc-600 pl-5 list-disc leading-relaxed text-[11px]">
                    <li>
                      Siswa diizinkan masuk kembali untuk mengerjakan <strong>Pengerjaan ke-{(remedialStudent.attempt_count || 1) + 1}</strong>. Sebelum siswa mulai, status baris barunya akan tampil sebagai <strong>Menunggu Siswa</strong>.
                    </li>
                    <li>
                      <strong className="text-emerald-700">Riwayat Nilai Transparan:</strong> Data dan nilai pengerjaan sebelumnya (<strong>{remedialStudent.total_score ?? 0}</strong>) tetap diarsipkan utuh pada barisnya sendiri.
                    </li>
                    <li>
                      <strong className="text-amber-700">Mencatat Seluruh Nilai:</strong> Setiap pengerjaan mencatat nilai murninya masing-masing (tidak ditimpa nilai tertinggi) sehingga guru bebas menentukan nilai mana yang dipakai.
                    </li>
                  </ul>
                </div>
              )}
            </div>

            {/* Footer Buttons */}
            <div className="px-6 py-4 bg-zinc-50 border-t border-zinc-100 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={handleCloseRemedialModal}
                disabled={isOpeningRemedial}
                className="px-4 py-2 rounded-xl border border-zinc-300 text-zinc-700 font-semibold text-xs hover:bg-white transition cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={handleConfirmOpenRemedial}
                disabled={isOpeningRemedial}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-white font-semibold text-xs shadow-2xs transition cursor-pointer disabled:opacity-60 ${
                  remedialModalMode === 'close' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                {isOpeningRemedial ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Memproses...</span>
                  </>
                ) : (
                  <>
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{remedialModalMode === 'close' ? 'Ya, Batalkan Remidi' : 'Ya, Buka Remidi'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* 7. MODAL KONFIRMASI BUKA SEMUA REMIDI SERENTAK (BULK)    */}
      {/* ======================================================== */}
      {isBulkRemedialModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-zinc-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-zinc-100 bg-amber-50/60 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/25 flex items-center justify-center text-amber-600 shrink-0">
                  <RotateCcw className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-zinc-900">
                    Buka Semua Remidi Serentak
                  </h3>
                  <p className="text-xs text-zinc-500">
                    Pembukaan remidi massal sesuai filter aktif
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsBulkRemedialModalOpen(false)}
                disabled={isOpeningBulkRemedial}
                className="w-8 h-8 rounded-lg hover:bg-zinc-100 text-zinc-400 hover:text-zinc-700 flex items-center justify-center transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-500 font-medium">Sesi Ujian:</span>
                  <span className="font-bold text-zinc-900">{currentSessionObj?.title || '-'}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-500 font-medium">Filter Kelas / Rombel:</span>
                  <span className="font-bold text-zinc-900">{selectedClassObj?.name || 'Semua Kelas'}</span>
                </div>
                <div className="flex items-center justify-between pt-1.5 border-t border-zinc-200">
                  <span className="text-zinc-700 font-semibold">Siswa Memenuhi Syarat (Selesai):</span>
                  <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 font-mono font-bold">
                    {classStats.eligibleBulkRemedialCount} Siswa
                  </span>
                </div>
              </div>

              <ul className="space-y-2 text-zinc-600 pl-5 list-disc leading-relaxed text-[11px]">
                <li>
                  Hanya siswa yang berstatus <strong>Selesai</strong> pada filter kelas & sesi ini yang akan dibukakan akses remidi secara serentak.
                </li>
                <li>
                  Siswa yang <strong>Belum Selesai</strong> atau <strong>Belum Masuk</strong> tidak ikut dibuka — harus menyelesaikan Pengerjaan 1 terlebih dahulu.
                </li>
                <li>
                  Seluruh data dan nilai Pengerjaan 1 tetap diarsipkan aman dan tampil terpisah dengan Pengerjaan 2 di tabel & Excel multi-sheet.
                </li>
              </ul>
            </div>

            <div className="px-6 py-4 bg-zinc-50 border-t border-zinc-100 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setIsBulkRemedialModalOpen(false)}
                disabled={isOpeningBulkRemedial}
                className="px-4 py-2 rounded-xl border border-zinc-300 text-zinc-700 font-semibold text-xs hover:bg-white transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmBulkRemedial}
                disabled={isOpeningBulkRemedial || classStats.eligibleBulkRemedialCount === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs shadow-2xs transition cursor-pointer disabled:opacity-60"
              >
                {isOpeningBulkRemedial ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Membuka Remidi Massal...</span>
                  </>
                ) : (
                  <>
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Ya, Buka Semua Remidi ({classStats.eligibleBulkRemedialCount})</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
