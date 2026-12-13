# Changelog — pitwall_f1_fe

Bug fixes only: security vulnerabilities, production incidents, logic errors,
crashes, wrong values/config, race conditions, silent failures. Feature work,
refactors, and performance-only changes are not listed here.
Reverse-chronological, headings `## FE X.Y.Z (YYYY-MM-DD)`.

## FE 0.0.7 (2026-12-13)
- **Security (review F3): Data `localStorage` rusak atau dimodifikasi dapat memicu nilai `NaN` / ekstrem di simulasi.** Akar masalah: `RaceSimulation.deserialize()` langsung menyalin objek JSON tanpa validasi batas. Perbaikan: menambahkan sanitasi `Number.isFinite` + `clamp` pada `tyreLife`, `fuelKg`, `ersBattery`, `tyreTemp`, dan enum `tyreCompound`. Tes regresi: `test/simulation.test.ts` (lama: nilai tidak ter-clamp, baru: 4/4 test lulus).
