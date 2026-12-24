# Changelog — pitwall_f1_fe

Bug fixes only: security vulnerabilities, production incidents, logic errors,
crashes, wrong values/config, race conditions, silent failures. Feature work,
refactors, and performance-only changes are not listed here.
Reverse-chronological, headings `## FE X.Y.Z (YYYY-MM-DD)`.

## FE 0.0.12 (2026-12-24)
- **Tombol PIT membuat mobil diam dan Manual tetap On.** Akar masalah: tombol hanya menandai permintaan pit. Perbaikan: kemudi otomatis menyala sejak pit diminta sampai servis selesai, lalu Manual kembali On; menekan Manual membatalkan pit sukarela.
- **Badge lap melompat ke 5/5.** Akar masalah: badge menampilkan lap pemimpin, dan melewati garis start pertama kali dihitung satu lap. Perbaikan: badge memakai lap pemain sendiri dan garis start pertama tidak dihitung.
- **Panel Lainnya tidak terlihat.** Akar masalah: panel terpotong oleh bar atas. Perbaikan: panel memakai popover.
- **Semua tim diservis di satu titik di tengah jalan pit.** Perbaikan: tiap tim punya gedung, teluk servis, dan kru sendiri di kanan jalan pit (`PitBays.ts`, `PitCrew.ts`); rekan setim antre.
- **Dua pemain online bisa memakai tim yang sama.** Perbaikan: setiap peer mendapat tim berbeda.
- **Mobil yang sedikit keluar kerb di sirkuit datar dianggap jatuh.** Perbaikan: jatuh hanya berlaku di bagian trek yang ditinggikan minimal 1 m.
- **Memuat simpanan mengubah jumlah lap balapan.** Perbaikan: `deserialize` memulihkan `totalLaps` dan membatasi lap.
- **Jumlah lap host terbawa ke balapan lokal, dan memuat simpanan saat online mengganti jumlah lap room.** Perbaikan: keluar room memulihkan pilihan pemain; Load ditolak saat balapan online.
- **Link undangan untuk sirkuit lain membuka Monza.** Akar masalah: `open()` menimpa sirkuit dari link. Perbaikan: sirkuit link dipasang setelah `open()`.
- **Security: nama pemain lain masuk ke `innerHTML` tanpa filter di FE.** Tidak bisa dieksploitasi karena BE sudah menyaring nama. Perbaikan: `cleanPlayerName` di titik masuk nama. Tes regresi: `test/simulation.test.ts`.

## FE 0.0.11 (2026-12-22)
- **Mobil menembus gedung pit.** Akar masalah: garasi, pit wall, menara kontrol, dan podium diletakkan di koordinat tetap yang menimpa jalur pit lane dan aspal trek. Perbaikan: bangunan dipindah ke belakang pit lane; pit wall diletakkan di antara tepi trek dan pit lane, dan tidak ikut disembunyikan filter bangunan di atas trek.
- **Keluar pit mulai dari tengah jalan dengan arah berubah.** Akar masalah: `pit_out` selesai dengan `laneOffset = 0` di titik terdekat trek, sementara ujung pit lane menyerong. Perbaikan: ujung pit lane menyatu sejajar di lajur sisi pit, posisi/arah/kecepatan dibawa apa adanya (`exitPitLane`), mobil pemain menunggu gas di pintu keluar pit (kemudi manual kembali saat `pit_out`). Finish dari pit exit kini memicu bendera finis. Tes regresi: `test/simulation.test.ts`.
- **Posisi live antar pemain online tidak sinkron.** Akar masalah: tabrakan lokal mengubah kecepatan/kerusakan mobil peer, jeda/percepat waktu tetap aktif saat online, frame lambat memotong waktu simulasi, request sync menumpuk tanpa batas waktu, jam lokal dipakai sebelum tersinkron. Perbaikan: efek tabrakan hanya ke mobil lokal, online selalu 1x, sub-langkah per 50 ms, satu request sekaligus dengan timeout 4 dtk, posisi dikirim maju RTT/2, dead reckoning hanya setelah jam server tersampel, pit peer diekstrapolasi. Tes regresi: `test/simulation.test.ts`.
- **Layar putih saat Single Player di Galaxy M20.** Akar masalah: `taperBox` memberi t≈-1e-17 sehingga `Math.sqrt` negatif menghasilkan NaN di 20 sasis mobil; GPU Mali gagal merender. Perbaikan: t di-clamp 0..1.
- **Livery peer digambar ulang tiap 250 ms.** Perbaikan: `updateCarColor` berhenti bila warna tidak berubah.

## FE 0.0.7 (2026-12-13)
- **Security (review F3): Data `localStorage` rusak atau dimodifikasi dapat memicu nilai `NaN` / ekstrem di simulasi.** Akar masalah: `RaceSimulation.deserialize()` langsung menyalin objek JSON tanpa validasi batas. Perbaikan: menambahkan sanitasi `Number.isFinite` + `clamp` pada `tyreLife`, `fuelKg`, `ersBattery`, `tyreTemp`, dan enum `tyreCompound`. Tes regresi: `test/simulation.test.ts` (lama: nilai tidak ter-clamp, baru: 4/4 test lulus).
