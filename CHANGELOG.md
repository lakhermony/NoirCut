# Changelog

NoirCut Studio projesindeki tüm önemli değişiklikler bu dosyada belgelenir.

---

## [v1.0.11] — 2026-12-10

### Yeni Özellikler
- **Power Window & Nesne Takibi (Motion Tracking):**
  - `ClipMaskKeyframe` ve `evaluateClipMaskAt` ile Power Window sansür/blur konumunun zaman içinde keyframe interpolasyonu (`Monitor.tsx` 60 FPS canlı takip).
  - Çevrimdışı 2B luma SAD blok eşleştirme (`motion-track.ts`, `motion-tracker.ts`) ile **`Oto Takip (Track)`** ve **`Pos X/Y Keyframe Üret`** (`maskKeyframesToTransformKeyframes`).
- **NoirLauncher Proje Şablonları (Tam Kanal, LUT & Ses Ayarı):**
  - `Reels / Shorts (9:16)`, `Sinema Scope (2.39:1)` ve `YouTube Kurgu (16:9)` şablonları hazır `V1/V2/FX1/A1/A2` kanalları, temel LUT/renk, çözünürlük/FPS, Hormozi altyazı ve Auto-Ducking ayarlarıyla tek tıkla başlar.

---

## [v1.0.10] — 2026-12-10

### Yeni Özellikler
- **Beat Sync (Ritim Kesici & BPM Tahmini):** `Ses Transient` sonrasında otomatik BPM tahmini ve tek tıkla **`Beat Kes`** butonuyla seçili klipleri / `FX1` bloklarını ritim vuruşlarından bölme (`beat-sync.ts`).
- **Motion Titles (`Glass Lower Third` & `Social Callout`):** Koyu cam / NoirCut Lime alt bant ve sosyal medya bilgi kartı şablonları + `Fade` / `Soldan Kay` / `Alttan Kay` / `Zoom` giriş-çıkış hareketi (önizleme + FFmpeg PNG export eşliği).
- **AUDIO Stüdyo Yükseltmesi:** Master Bus altında canlı 24 bantlı **FFT Frekans Spektrum Analizörü** (`readMasterSpectrum`) ve tek tıkla **Podcast Vokal**, **Sinematik Ses**, **Yumuşak De-Ess** DSP profilleri.
- **NoirLauncher Hazır Proje Şablonları:** `Reels / Shorts (9:16 · 30 FPS)`, `Sinema Scope (2.39:1 · 24 FPS)` ve `YouTube Kurgu (16:9 · 60 FPS)` tek tıkla başlangıç şablonları.

---

## [v1.0.9] — 2026-12-10

### Yeni Özellikler
- **NoirFilm Optik & Analog Modülleri (`Bleach Bypass`, `Anamorphic Streak`, `Vintage Lens Edge Softness`):**
  - `Bleach Bypass (Silver Retention)`: Rec.709 parlaklığından kontrastlı gümüş katmanı + Overlay harmanlama (`BleachBypassPanel.tsx`).
  - `Anamorphic Horizontal Streak`: Eşik üstü parlak alanlarda yatay yönlü anamorfik lens parlaması (`cyan` / `amber` / `neutral` / özel hex, `AnamorphicStreakPanel.tsx`).
  - `Vintage Lens Edge Softness`: Merkez keskinliğini koruyup köşelere doğru radyal odak düşüşü + ince kromatik dağılım (`LensOpticsPanel.tsx`); 35mm Film Grain bu pas sonrasında uygulanır.
  - FFmpeg export eşleşmesi (`buildNoirBleachBypassFilters`, `buildNoirAnamorphicLensFilters`) ve **22/22** regresyon testi doğrulaması.

---

## [v1.0.8] — 2026-12-07

### Düzeltmeler
- **WebGL2 Önizleme & Timeline Efekt Senkronizasyonu (`Monitor.tsx`, `webgl-grade.ts`, `effects.ts`):**
  - Oynatma (`subscribeTime`) ile duraklatma/imleç sürükleme (`seek`/`pause`) işlemlerinin tek birleşik `renderFrame(forceUpload, overrideTime)` hattını kullanması sağlandı; playback sırasındaki stale `time` okuması giderildi.
  - Efektlerin `[startTime, startTime + duration)` zaman sınırı dışına taşması engellendi; aktif efekt kalmadığında WebGL2 `fxProg` uniformları nötr `0` değerine sıfırlanıp ham video karesi temiz çizildi.

---

## [v1.0.7] — 2026-12-06

### Yeni Özellikler
- **`EFFECTS` Çalışma Alanı & WebGL2 + FFmpeg Efekt Motoru:**
  - `EDIT | EFFECTS | COLOR | AUDIO | SUBTITLES | EXPORT` üst navigasyon düzeni, 5 kategorili WebGL2 FBO shader paketi (*Glitch & Distortion*, *Blur & Focus*, *Light Effects*, *Film & Texture*, *Stylize & Motion*), `Effect Stack` sürükle-bırak sıralama, `fx` bypass anahtarı, keyframe animasyonu ve FFmpeg export eşliği.
  - Timeline Geçiş (Transition) sistemi: `Cross Dissolve`, `Whip Pan`, `Zoom Transition`, `Glitch Transition`, `Film Burn` vb.
- **Timeline `FX1` Kanalı, `EffectClip` Blokları & Klip Üzeri Rozetler:**
  - `+FX` butonu ile bağımsız sürüklenebilir/kırpılabilir `EffectClip` blokları ve doğrudan klibe uygulanan efektler için zoom uyumlu klip rozetleri (`fx Glow`, `fx 3`, hover tooltip, tıklayarak Inspector odaklama).
- **Bağlı Kliplerde `Grubu Çöz` / `Grupla` (`Ctrl+Shift+G`):**
  - "Sesi Ayır" ile ayrılan video/ses çiftlerini `groupId` ile bağlama ve çözme, bağımsız kanal taşıma ve J-Cut / L-Cut senkron farkı rozeti (`+0.4s`).
- **Çevrimdışı Otomatik Altyazı (`whisper.cpp` ASR):**
  - Python gerektirmeyen `whisper-cli` sidecar mimarisi, `userData/models` üzerinden isteğe bağlı `ggml-base` / `ggml-small` / `ggml-large-v3-turbo-q5_0` model indirme, timeline ses mixdown (`16 kHz mono PCM WAV`), kelime zaman damgalı altyazı üretimi ve `NOTICE` lisans bildirimi.

---

## [v1.0.6] — 2026-11-26

### Kararlılık, Paketleme ve Otomatik Güncelleyici
- Electron otomatik güncelleyici (`autoUpdater`) durum makinesi, Chromium sandbox bayrakları (`deb`/`rpm`/`AppImage`), donanım kodlayıcı çözünürlüğü (`NVENC` / `VAAPI` / CPU) ve `v1.0.6` çapraz platform paketleme iyileştirmeleri.

---

## [v1.0.5] — 2026-11-22

### Yeni Özellikler
- **NoirAudio Engine (`src/renderer/src/lib/noir-audio-engine.ts`):**
  - Web Audio API tabanlı, tekil `48 kHz` `AudioContext` ve `WeakMap<HTMLMediaElement, ChannelStripNodes>` kaynak yöneticisi (`InvalidStateError` korumalı).
  - Canlı önizlemede `+0 dB .. +12 dB` baş mesafesi (headroom), `StereoPannerNode` (`-100..+100` Sol/Sağ Pan), 3-Bant Parametrik EQ (`100 Hz`, `1 kHz`, `8 kHz`), Compressor (`DynamicsCompressorNode`), Brickwall Limiter (`20:1`), çift kademeli Reverb (`60 ms` / `110 ms` + `3.8 kHz` sönümleme) ve Noise Reduction (`85 Hz HPF` + `11.5 kHz LPF` + `4.5 kHz Hiss Dip`) desteği.
  - Kanal bazlı ve Master Bus bazlı gerçek zamanlı `AnalyserNode` tepe (dBFS) ölçümü (`AudioWorkspace.tsx`).
  - `AUDIO`, `SUBTITLES` ve `EXPORT` sekmelerine geçildiğinde gömülü video sesinin kesintisiz devam etmesi için arka plan A/B ses/video tampon koruması.
- **Otomatik Regresyon Test Paketi (`tests/regression.test.mjs`, `npm test`):**
  - Dinamik kanal (`V1..Vn`, `A1..An`) Undo/Redo koruması, derin kopyalama ve döngüsel referans koruması, Linked A/V Razor kesim eşleşmesi, çok katmanlı `flattenNestedClips` önizleme/export eşliği, `1/2` / `1/4` / `1/8` proxy ölçek doğrulaması ve atomik `.part` dışa aktarma testleri.

---

## [v1.0.4] — 2026-11-22

### Veri Bütünlüğü ve Kararlılık Düzeltmeleri
- **Dinamik Kanal Undo/Redo Koruması:** `cloneLaneMap` fonksiyonu `V3+` ve `A3+` dahil tüm dinamik kanalları ve özelliklerini (`locked`, `hidden`, `muted`, `solo`, `order`) koruyacak şekilde güncellendi.
- **Derin Kopyalama & Döngüsel Referans Koruması:** `cloneClipItem` içine `audioEffects` ve `nestedClips` derin kopyalaması ile döngüsel referans (`seen: Set`) koruması eklendi.
- **Linked A/V Razor Kesimi:** Bağlı video ve ses klipleri (`cut` ve `cutClipAt`) kesildiğinde sağda oluşan yeni video ve ses parçalarının `linkedClipId` ile çift yönlü bağlı kalması sağlandı.
- **Nested Sequence Canlı Önizleme & Export Eşliği:** `flattenNestedClips` hem `usePlayer.ts` hem `export-service.ts` içine entegre edilerek çok katmanlı iç içe sekansların gerçek alt kliplerine açılması sağlandı.
- **Monoton Proxy Ölçek Matematiği:** `1/2`, `1/4` ve `1/8` proxy genişlikleri kaynak çözünürlükten çift sayı olarak hesaplandı; küçük kaynaklarda büyütme (upscale) engellendi.
- **Atomik `.part` Dışa Aktarma:** FFmpeg çıktısı geçici `.part` dosyasına yönlendirildi; iptal veya hata durumunda hedef klasördeki mevcut geçerli dosyanın silinmesi önlendi.

---

## [v1.0.3] — 2026-11-21

### Yeni Özellikler ve İyileştirmeler
- **5 Entegre Çalışma Alanı:** `EDIT`, `COLOR`, `AUDIO`, `SUBTITLES` ve `EXPORT` çalışma alanları.
- **3 Katmanlı Timeline Klip Kartları & Dinamik Tema:** `Header + FilmstripCanvas + WaveformCanvas` yapısı, `Ctrl+A`, `Esc`, Marquee (Rubber-Band) çoklu seçim ve 5 karanlık oda temasıyla dinamik sınır renkleri.
- **Kesintisiz Oynatma & Smart Proxy:** Çift tamponlu (`Slot A/B`) gapless pre-roll, `requestVideoFrameCallback`, sıfır React re-render (`subscribeTime`) ve `-g 1` All-Intra arka plan proxy üretimi.
- **NoirFilm Studio & Chroma Key:** `17/33/65` 3D LUT, Film Stock emülasyonu (`Kodak 2383`, `Fujifilm 3513`, `Kodak 5219`, `Ilford HP5`, `Silver Noir`), Halation/Bloom/Mist ve Chroma Key (`V1` arka plan + `V2` şeffaf PiP).
- **Altyazı Burn-In & Render Kuyruğu:** `.srt`/`.vtt` içe-dışa aktarma, PNG katmanlı garantili altyazı gömme (Burn-In), `H.264`/`H.265` donanım kodlayıcı algılama ve `SIGSTOP`/`SIGCONT` destekli Render Queue.
