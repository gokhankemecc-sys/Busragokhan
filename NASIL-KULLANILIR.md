# Anılarımız — nasıl kullanılır

## İnternetteki site (Cloudflare)
GitHub'a her gönderimde Cloudflare siteyi otomatik günceller. Fotoğraflar, müzikler ve yazılar Cloudflare KV deposunda (`ANILAR`) tutulur; GitHub'a gitmez.
- Yönetim paneli: `<site adresi>/admin`
- İlk girişte panel senden bir şifre belirlemeni ister (en az 6 karakter).
- Tek dosya en fazla 25 MB olabilir (Cloudflare KV sınırı).

## Bu bilgisayarda çalıştırmak (isteğe bağlı)

Bilgisayardaki sürüm internetteki siteden ayrıdır, verileri kendi `data/` ve `uploads/` klasörlerinde tutar.

1. `baslat.bat` dosyasına çift tıkla (Node.js gerekli, başka kurulum yok).
2. Site: http://localhost:3131  ·  Yönetim paneli: http://localhost:3131/admin
3. İlk şifre: `anilarimiz` — panelin en altındaki "Şifre değiştir" bölümünden değiştir.
4. Aynı Wi-Fi'daki telefondan açmak için siyah pencerede yazan `http://192.168...:3131` adresini kullan.

## Panelde neler var
- **Fotoğraf ekle:** Instax Mini / Square / Wide seç, fotoğrafı çerçevede sürükle ve yakınlaştır, alt yazını ve tarihi yaz. Birden fazla fotoğraf seçersen sırayla eklenir.
- **Müzik:** mp3, m4a, ogg, wav… Sitede sağ altta çalar; birden fazla şarkı sırayla çalar.
- **Albümdeki fotoğraflar:** yazıyı/tarihi düzenle, sırasını değiştir, sil.
- **Sayfa ayarları:** başlık, alt başlık ve birlikteliğin başladığı tarih (kaç gündür birlikte olduğunuzu gösterir).

## Ölçüler
Fotoğraflar gerçek Instax görüntü alanı oranında kırpılır ve 20 piksel/mm olarak kaydedilir:
Mini 46×62 mm → 920×1240 px · Square 62×62 mm → 1240×1240 px · Wide 99×62 mm → 1980×1240 px.

## Yedekleme
Tüm anılar `data/` (yazılar, ayarlar, şifre) ve `uploads/` (fotoğraf ve müzik dosyaları) klasörlerindedir. Bu ikisini yedeklemen yeterli.
