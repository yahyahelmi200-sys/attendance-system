# AttendanceHub

Sistem informasi kehadiran karyawan berbasis web. Dibuat untuk mempermudah proses pencatatan absensi, pengajuan cuti, dan pemantauan kehadiran tim — tanpa perlu spreadsheet atau buku absen manual.

Tiga jenis pengguna: **HR Admin**, **Manager**, dan **Karyawan**. Masing-masing punya tampilan dan akses yang berbeda setelah login.

---

## Cara Menjalankan

Pastikan sudah ada **Node.js v18+** di komputer.

```bash
cd attendance-system
npm install
npm start
```

Buka `http://localhost:3001` di browser, lalu klik **"Load Sample Data"** di halaman dashboard untuk mengisi data awal.

---

## Login Demo

| Role | Email | Password |
|------|-------|----------|
| HR Admin | admin@company.com | admin123 |
| Manager (IT) | sarah@company.com | pass123 |
| Employee | ahmad@company.com | pass123 |

Semua akun karyawan lain menggunakan password yang sama: `pass123`.

---

## Yang Bisa Dilakukan

### HR Admin
Punya akses paling luas. Dari dashboard bisa langsung lihat siapa yang sudah masuk, siapa yang terlambat, dan berapa yang absen hari ini. Ada feed clock-in real-time di bawah statistiknya.

Di halaman **Employees**, bisa tambah karyawan baru, edit data yang sudah ada, atau nonaktifkan akun yang sudah tidak aktif. Ada fitur pencarian dan filter per departemen.

**Attendance Log** menampilkan semua catatan kehadiran dengan filter tanggal dan departemen. **Leave Requests** menampilkan semua pengajuan cuti yang masuk — bisa langsung approve atau reject dari sana.

### Manager
Fokus ke tim sendiri. Dashboard menampilkan statistik departemen hari ini. Bisa lihat detail kehadiran tim di halaman **Team Attendance**, dan tangani pengajuan cuti dari anggota tim di **Leave Requests**.

### Karyawan
Halaman utama adalah tombol clock in/out yang besar. Setelah clock in, tombol berubah jadi clock out, dan statusnya langsung keliatan — tepat waktu atau terlambat. Kalau hari sudah selesai (sudah clock out), halaman menampilkan total jam kerja hari itu.

Di **My Attendance** bisa lihat riwayat kehadiran per bulan. Di **Leave Request** bisa ajukan cuti dan pantau statusnya.

---

## Struktur Proyek

```
attendance-system/
├── server.js        — backend Express, semua route, dan seed data
├── package.json
├── static/
│   ├── index.html   — seluruh UI (satu file, semua role)
│   └── favicon.svg
└── README.md
```

Database SQLite (`attendance.db`) dibuat otomatis saat server pertama kali dijalankan.

---

## API

Base URL: `http://localhost:3001`

Semua endpoint kecuali `/api/login` membutuhkan header `Authorization: Bearer <token>`.

### Auth
```
POST /api/login     — login, dapat token
POST /api/logout    — logout
GET  /api/me        — data pengguna yang sedang login
```

### Dashboard
```
GET /api/dashboard  — data ringkasan, berbeda untuk tiap role
```

### Karyawan
```
GET    /api/employees        — daftar karyawan (HR & Manager)
POST   /api/employees        — tambah karyawan baru (HR)
PUT    /api/employees/:id    — update data karyawan (HR)
DELETE /api/employees/:id    — nonaktifkan karyawan (HR)
```

### Kehadiran
```
GET  /api/attendance              — catatan kehadiran (filter: date, month, year, department)
POST /api/attendance/clockin      — clock in
POST /api/attendance/clockout     — clock out
```

### Cuti
```
GET  /api/leave        — daftar pengajuan cuti
POST /api/leave        — ajukan cuti baru
PUT  /api/leave/:id    — setujui atau tolak (HR & Manager)
```

Body untuk mengajukan cuti:
```json
{
  "type": "annual",
  "start_date": "2026-04-20",
  "end_date": "2026-04-22",
  "reason": "Liburan keluarga"
}
```

Jenis cuti: `annual`, `sick`, `emergency`, `other`.

### Seed
```
POST /api/seed   — reset dan isi ulang dengan data contoh
```

---

## Aturan Sistem

**Keterlambatan** dihitung dari jam 09:15 — siapapun yang clock in setelah jam itu statusnya `late`.

**Jatah cuti tahunan** tiap karyawan 14 hari per tahun. Sisa dihitung otomatis berdasarkan cuti tahunan yang sudah disetujui.

**Hak akses** dibatasi per role — karyawan hanya bisa lihat catatan milik sendiri, manager hanya bisa lihat dan kelola tim departemennya, HR bisa akses semua data.

---

## Data Contoh

Setelah load sample data, tersedia 11 user dari 4 departemen:

- **IT** — Sarah (Manager), Ahmad, Nurul, Wei Ming
- **Operations** — Budi (Manager), Rajesh, Fatimah
- **Finance** — Lim Siew Ling, Abdul Hakim
- **HR** — Admin HR, Diana

Catatan kehadiran tersedia untuk 12 hari kerja terakhir dengan campuran status tepat waktu dan terlambat. Ada 8 pengajuan cuti dengan status bervariasi (pending, approved).
