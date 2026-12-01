# Panduan Build Native Android & iOS (Family Finance Mobile)

Aplikasi **Family Finance Mobile** sudah mendukung instalasi langsung di **Android (Chrome/Edge)** dan **iPhone / iPad (Safari Add to Home Screen)** sebagai PWA *offline-first*. Jika Anda juga ingin mengemasnya menjadi file installer native (`.apk` / `.aab` untuk Play Store atau `.ipa` untuk App Store / Xcode), Anda dapat membungkus folder `dist/` yang sama menggunakan **Capacitor**.

## 1. Persiapan Build Web Produksi

```bash
npm install
npm run build
```

## 2. Membungkus ke Android & iOS via Capacitor (Opsional Native)

Jalankan perintah berikut di terminal lokal (Windows/macOS/Linux):

```bash
npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor/ios
npx cap add android
npx cap add ios
npx cap sync
```

### Buka di Android Studio (APK / AAB)
```bash
npx cap open android
```
- Arahkan `VITE_API_BASE_URL` saat build ke URL server Family Finance online Anda (misalnya `https://domain-anda.com/api/v1`) agar sinkronisasi online berjalan dari perangkat fisik.

### Buka di Xcode (iPhone / iPad)
```bash
npx cap open ios
```
- Pilih Signing & Capabilities Team Apple Developer Anda, lalu jalankan di Simulator atau perangkat iPhone.
