# Tavla · Sesli Online

Arkadaşınla sesli sohbet ederek online tavla. Üyelik ve uygulama indirme gerekmez; telefonda ve bilgisayarda tarayıcıdan çalışır, ana ekrana eklenebilir.

- **Bilgisayara karşı**, **aynı cihazda 2 kişi** ve **online masa** (davet bağlantısı, `?masa=KOD`)
- Sesli sohbet: iki oyuncu arasında doğrudan WebRTC; sinyalleşme Firebase Realtime Database üzerinden
- Kurallar: büyük zarı atan başlar, kırık pul önce girer, zarların ikisi oynanabiliyorsa ikisi oynanır, mars 2 sayı, maç 5 sayı

## Ayar

`config.js` içine Firebase web ayarları girilir. Realtime Database kuralları:

```json
{
  "rules": {
    "tables": {
      ".read": "auth != null",
      ".indexOn": ["status"],
      "$code": { ".write": "auth != null" }
    }
  }
}
```

Test: `?test` ile açılınca aynı tarayıcıdaki sekmeler arasında sahte veritabanı kullanılır.
