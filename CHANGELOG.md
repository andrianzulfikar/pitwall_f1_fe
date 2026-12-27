# Changelog — pitwall_f1_fe

Bug fixes only: security vulnerabilities, production incidents, logic errors,
crashes, wrong values/config, race conditions, silent failures. Feature work,
refactors, and performance-only changes are not listed here.
Reverse-chronological, headings `## FE X.Y.Z (YYYY-MM-DD)`.

## FE 0.0.18 (2026-12-27)
- **Balapan berjalan di balik layar "putar HP" saat dimulai dengan HP tegak.** Perbaikan: balapan lokal ditahan sampai HP mendatar.
- **HP yang memori grafisnya pernah habis bisa kehabisan lagi di setiap sesi.** Akar masalah: batas kualitas setelah kejadian itu tidak disimpan. Tes regresi: `test/autoQuality.test.ts`.
- **Mode hemat baterai 30 FPS menurunkan gambar sampai terendah tanpa hasil.** Akar masalah: FPS yang dibatasi perangkat dianggap beban berat. Tes regresi: `test/autoQuality.test.ts`.
- **Angka speedometer tiga digit menyentuh KM/H.** Perbaikan: lebar angka dibuat tetap untuk tiga digit.

## FE 0.0.17 (2026-12-27)
- **Waktu kualifikasi pemain online yang finis terakhir bisa hilang.** Akar masalah: selesai tidaknya pemain lain dibaca dari posisi yang diproyeksikan ke depan, jadi kualifikasi ditutup sebelum waktunya tiba. Perbaikan: memakai laporan pemain itu sendiri. Tes regresi: `test/onlineSync.test.ts`.
- **Lap terakhir balapan tidak masuk waktu lap terbaik.** Akar masalah: jam lap berhenti di langkah yang sama dengan garis finis. Tes regresi: `test/homeRaceUi.test.ts`.
- **Simpanan yang dibuat saat kualifikasi memuat balapan rusak.** Akar masalah: posisi mobil di pit ikut disimpan. Perbaikan: menyimpan baru bisa setelah lap pemanasan. Tes regresi: `test/homeRaceUi.test.ts`.
- **Ban yang dipilih di garasi menu awal hilang setelah membuka lobi.** Akar masalah: garasi masih memakai cuaca room. Tes regresi: `test/homeRaceUi.test.ts`.
- **Jarak ke mobil yang sudah finis terus bertambah di papan posisi.** Tes regresi: `test/homeRaceUi.test.ts`.
- **Menu jeda tetap menutupi lobi dan hasil balapan online.**
- **Kualifikasi ditutup sebelum pembalap yang pelan mencatat waktu.** Akar masalah: batas waktunya memakai laju rata-rata yang sama untuk semua sirkuit, padahal Monaco, Singapore, dan Hungaroring jauh lebih lambat. Perbaikan: batas waktu dihitung dari lap ideal tiap sirkuit. Tes regresi: `test/qualifying.test.ts`.
- **Pemain tampil P1 saat kualifikasi padahal belum punya waktu lap.** Akar masalah: pembalap tanpa waktu diurutkan menurut nomor mobil, dan Live Timing serta chip pemain room memakai jarak tempuh. Perbaikan: satu urutan untuk semua papan (`liveStandings`), dan posisi ditulis `-` sampai ada waktu lap. Tes regresi: `test/homeRaceUi.test.ts`.
- **Mobil AI bisa menabrak mobil yang baru keluar pit.** Akar masalah: AI tidak memperhitungkan mobil yang sedang bergabung dari jalan pit saat pindah lajur. Tes regresi: `test/pitLane.test.ts`.
- **Mobil saling tembus saat diantar ke grid.** Akar masalah: semua mobil diarahkan ke satu jalur tengah tanpa memeriksa mobil di sampingnya, dan yang datang kencang terlambat mengerem. Perbaikan: tiap mobil lewat sisi kotaknya sendiri, menunggu bila sampingnya terisi, dan mengerem lebih awal. Tes regresi: `test/qualifying.test.ts`.
- **Teks chip status tidak di tengah.** Perbaikan: isi chip dirata-tengahkan.
- **Pembalap yang ditabrak bisa kena penalti 5 detik.** Akar masalah: mobil yang terpental tidak dianggap hilang kendali, jadi pantulannya ke mobil lain dinilai sebagai tabrakan keras. Perbaikan: 3 detik setelah senggolan kedua mobil tidak dinilai, dan lawan yang memotong jalur atau menabrak dari belakang dianggap bersalah. Tes regresi: `test/penalty.test.ts`.

## FE 0.0.16 (2026-12-26)
- **Suara mesin dan hujan mati di balapan online setelah tombol jeda ditekan.** Akar masalah: jeda diperiksa tanpa melihat bahwa balapan online berjalan terus.
- **Garis hitam menyapu layar saat menikung.** Akar masalah: gantry iklan berdiri di tikungan, balok gelapnya dan bayangannya melintang di layar. Perbaikan: gantry hanya di jalan lurus dan tanpa bayangan. Tes regresi: `test/penalty.test.ts`.
- **Kedipan hitam sekali saat kualitas gambar diturunkan otomatis.** Akar masalah: kanvas dikosongkan setelah digambar. Perbaikan: digambar ulang di bingkai yang sama.
- **Penghitung FPS melaporkan terlalu tinggi di bawah 20 FPS.** Akar masalah: waktu bingkai dibatasi 50 ms sebelum dihitung.
- **Tinggi widget LAP berbeda dari widget lain.** Perbaikan: 44 px.
- **Tinggi chip status berbeda dari tombol DRV di sampingnya.** Perbaikan: keduanya 44 px.
- **Balapan ulang mewarisi cuaca akhir balapan sebelumnya.** Perbaikan: cuaca awal dipasang lagi. Tes regresi: `test/raceWeather.test.ts`.
- **Radio tim menyebut kehilangan posisi dan hal lain saat mobil diantar ke pit.** Perbaikan: selama itu hanya pesan soal pit yang keluar. Tes regresi: `test/teamRadio.test.ts`.
- **Tombol Mulai balapan terpotong di layar pendek.** Perbaikan: kartu menu mengikuti tinggi layar.
- **Mobil sulit keluar dari kerikil dan rumput.** Akar masalah: tenaga dorong dibatasi grip tanah yang sangat rendah, dan mundur baru bisa setelah rem dilepas. Tes regresi: `test/gravel.test.ts`.
- **Dua mobil satu tim mengantre di teluk pit yang sama.** Perbaikan: tiap pembalap punya teluk sendiri. Tes regresi: `test/simulation.test.ts`, `test/pitLane.test.ts`.

## FE 0.0.15 (2026-12-25)
- **Host yang memuat ulang halaman setelah membuat room keluar dari room.** Akar masalah: kode room tidak ada di alamat halaman. Perbaikan: kode room dicatat di alamat saat masuk room. Tes regresi: `test/onlineSync.test.ts`.
- **Setelah membuka link room yang sudah bubar, muat ulang tidak kembali ke menu awal.** Tes regresi: `test/onlineSync.test.ts`.

## FE 0.0.14 (2026-12-25)
- **Dua pemain keluar pit bersamaan saling menunggu lebih dari 5 detik.** Akar masalah: tiap layar menaruh lawan di teluk pit yang lebih depan, jadi keduanya melihat mobil di depannya. Perbaikan: pembalap pilihan dikirim ke semua layar, mobil keluar pit sendiri, dan tunggu dibatasi. Tes regresi: `test/pitLane.test.ts`, `test/onlineSync.test.ts`.
- **Layar putih saat balapan.** Dugaan akar masalah: HP mencabut konteks WebGL karena memori grafis habis. Perbaikan: konteks dipulihkan, kualitas diturunkan, dan pemain mendapat pesan.
- **Mobil tidak bisa belok saat direm.** Akar masalah: porsi rem depan lebih dari 70% dengan tekanan penuh, jadi ban depan terkunci. Tes regresi: `test/unassisted.test.ts`.
- **Mobil terlalu cepat rusak.** Tes regresi: `test/simulation.test.ts`.
- **Nama host berbeda di layar tamu.** Akar masalah: nama dikirim sebelum diacak dengan kode room.
- **Ban Wet mudah melintir di hujan deras, dan ban kering lebih menggigit daripada ban Wet.** Akar masalah: grip tidak bergantung pada banyaknya air, dan tombol gas selalu menginjak penuh. Perbaikan: grip mengikuti genangan air, dan gas ditahan sebatas grip ban belakang. Tes regresi: `test/unassisted.test.ts`.
- **Panduan gas/rem menyuruh masuk tikungan terlalu cepat saat hujan.** Akar masalah: hitungannya tidak pernah turun di bawah grip 0,7.
- **Tombol setir menutupi peta di HP landscape.**
- **Tombol gigi di HP tidak bekerja selama gas ditahan.** Akar masalah: browser tidak mengirim `click` untuk jari kedua. Perbaikan: gigi berpindah saat tombol disentuh.
- **Pit otomatis memasang ban yang tidak cocok dengan cuaca.** Tes regresi: `test/simulation.test.ts`.
- **Lampu merah di pintu keluar pit mengabaikan pemain lain yang sedang lewat.** Tes regresi: `test/pitLane.test.ts`.
- **Host yang memuat ulang halaman kehilangan status host.** Tes regresi: `test/onlineSync.test.ts`.
- **Penonton tidak bisa ikut balapan berikutnya, dan pemain baru bisa menggeser pemilik kursi.** Tes regresi: `test/onlineSync.test.ts`.
- **Memuat simpanan tim lain memilih mobil yang salah.**
- **Keluar dari balapan online mengganti pilihan ban.**

## FE 0.0.13 (2026-12-24)
- **Masuk room yang balapannya sudah selesai langsung ke layar finis, dan tamu tidak ikut balapan ulang host.** Akar masalah: room tetap bertanda "sudah mulai" setelah balapan selesai. Perbaikan: host membuka lagi room saat balapan selesai, dan tamu masuk saat host memulai lagi. Tes regresi: `test/onlineSync.test.ts`.
- **Pemain yang tidak sempat finis muncul di balapan berikutnya dengan lap lama.** Perbaikan: posisinya tidak lagi dikirim sebagai peserta setelah balapan ditutup. Tes regresi: `test/onlineSync.test.ts`.
- **Menutup lobi tidak membatalkan link undangan yang masih menghubungkan.** Tes regresi: `test/onlineSync.test.ts`.
- **Penonton mendapat kemudi manual bila sebelumnya sedang di pit.** Perbaikan: status pit otomatis dihapus saat masuk room.
- **Race Again di room online menumpuk pemain di kotak start yang sama.** Perbaikan: slot grid dipasang ulang.
- **Balapan ulang online langsung selesai saat lampu start padam.** Akar masalah: tamu yang masih di layar finis tetap mengirim waktu finis balapan lama, dan batas tunggu 60 detik dihitung dari waktu itu. Perbaikan: finis yang lebih tua dari awal balapan ini (`raceStartedAt`) diabaikan. Tes regresi: `test/onlineSync.test.ts`.
- **Hitung mundur dilewati saat balapan ulang.** Akar masalah: `startedAt` balapan lama masih tersimpan di daftar room. Perbaikan: nilai lama diabaikan sampai server mengirim yang baru. Tes regresi: `test/onlineSync.test.ts`.
- **Mobil yang mundur melompat maju di layar pemain lain.** Akar masalah: posisi selalu diproyeksikan ke depan. Perbaikan: mundur dikirim sebagai laju 0. Tes regresi: `test/onlineSync.test.ts`.
- **Link undangan bilang room tidak ditemukan padahal ada.** Akar masalah: polling lobi pertama yang gagal dianggap daftar kosong. Perbaikan: menunggu daftar room pertama dari server. Tes regresi: `test/onlineSync.test.ts`.
- **Tamu lewat link undangan tercatat sebagai host dan menimpa data room.** Perbaikan: tamu menunggu host seperti Join, dan hanya host yang menulis data room.
- **Mobil pemain online bertumpuk di jalan pit, lalu tabrakan di pintu keluar.** Perbaikan: mobil menjaga jarak di jalan pit dan menunggu lampu keluar. Tes regresi: `test/pitLane.test.ts`.
- **Label room tertinggal setelah keluar.** Akar masalah: balasan sinkron yang terlambat masih dipakai. Perbaikan: balasan dari room yang sudah ditinggalkan dibuang.
- **Banner tunggu finis menutupi peringatan pit.** Perbaikan: banner turun ke bawah peringatan pit.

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
