document.addEventListener("DOMContentLoaded", () => {
  const videoList = document.getElementById("videoList");
  const emptyState = document.getElementById("emptyState");
  const videoCount = document.getElementById("videoCount");

  // Aktif indirmeleri takip etmek için Map
  const activeDownloads = new Map();
  // Aynı anda sadece tek bir önizlemenin açık kalmasını sağlar
  let currentlyPlayingPreview = null;

  // Bayt boyutunu formatlama (MB, KB vb.)
  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "0 B";
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${sizes[i]}`;
  }

  // URL'den varsayılan dosya adı ve uzantı çıkarma
  function parseMediaInfo(rawUrl) {
    try {
      const urlObj = new URL(rawUrl);
      const pathname = urlObj.pathname;
      const filename =
        pathname.substring(pathname.lastIndexOf("/") + 1) || "video_akisi";
      const extMatch = filename.match(/\.([a-z0-9]+)$/i);
      return { filename, ext: extMatch ? extMatch[1].toUpperCase() : "MP4" };
    } catch {
      return { filename: "video_akisi", ext: "MP4" };
    }
  }

  // Saniyeyi "SS:DD:ss" veya "DD:ss" formatına dönüştürme
  function formatDuration(seconds) {
    if (!seconds || isNaN(seconds) || !isFinite(seconds)) return null;

    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);

    const pad = (n) => String(n).padStart(2, "0");

    if (hrs > 0) {
      return `${hrs}:${pad(mins)}:${pad(secs)}`;
    }
    return `${pad(mins)}:${pad(secs)}`;
  }

  // Dosya adındaki geçersiz karakterleri temizleme
  function sanitizeFilename(name) {
    return name
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .substring(0, 100);
  }

  // Aktif sekmenin başlığını çekme
  async function getActiveTabTitle() {
    try {
      const tabs = await browser.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (tabs[0] && tabs[0].title) {
        return sanitizeFilename(tabs[0].title);
      }
    } catch (err) {
      console.warn("Sekme başlığı alınamadı:", err);
    }
    return "video";
  }

  // Hem Çözünürlük Hem Süre Dönen Fonksiyon
  async function getVideoMetadata(videoUrl) {
    // 1. HLS (.m3u8) Akışları
    if (videoUrl.includes(".m3u8")) {
      try {
        const res = await fetch(videoUrl);
        const text = await res.text();

        const matches = [...text.matchAll(/RESOLUTION=(\d+)x(\d+)/gi)];
        let resolution = null;
        if (matches.length > 0) {
          const heights = matches.map((m) => parseInt(m[2], 10));
          resolution = `${Math.max(...heights)}p`;
        }

        const durationMatches = [...text.matchAll(/#EXTINF:([\d.]+)/gi)];
        let durationStr = null;
        if (durationMatches.length > 0) {
          const totalSecs = durationMatches.reduce(
            (acc, curr) => acc + parseFloat(curr[1]),
            0,
          );
          durationStr = formatDuration(totalSecs);
        }

        return { resolution, duration: durationStr };
      } catch (err) {
        console.warn("HLS metadata hatası:", err);
      }
    }

    // 2. Doğrudan Medya Dosyaları (.mp4, .webm vb.)
    return new Promise((resolve) => {
      const tempVideo = document.createElement("video");
      tempVideo.crossOrigin = "anonymous";
      tempVideo.preload = "metadata";
      tempVideo.muted = true;
      tempVideo.playsInline = true;

      tempVideo.onloadedmetadata = () => {
        const height = tempVideo.videoHeight;
        const width = tempVideo.videoWidth;
        const duration = tempVideo.duration;

        let resolution = null;
        if (height && height > 0) {
          resolution = `${height}p`;
        } else if (width && height) {
          resolve(`${width}x${height}`);
        }

        const durationStr = formatDuration(duration);

        tempVideo.src = "";
        tempVideo.remove();
        resolve({ resolution, duration: durationStr });
      };

      tempVideo.onerror = () => {
        tempVideo.src = "";
        tempVideo.remove();
        resolve({ resolution: null, duration: null });
      };

      setTimeout(() => {
        tempVideo.src = "";
        tempVideo.remove();
        resolve({ resolution: null, duration: null });
      }, 3000);

      tempVideo.src = videoUrl;
    });
  }

  // İndirme durum değişikliklerini (Progress) dinleme
  browser.downloads.onChanged.addListener((delta) => {
    if (!activeDownloads.has(delta.id)) return;

    const tracker = activeDownloads.get(delta.id);

    browser.downloads.search({ id: delta.id }).then(([item]) => {
      if (!item) return;

      if (item.totalBytes > 0) {
        const percent = Math.round(
          (item.bytesReceived / item.totalBytes) * 100,
        );
        tracker.fillElement.style.width = `${percent}%`;
        tracker.percentElement.textContent = `%${percent}`;
        tracker.sizeElement.textContent = `${formatBytes(item.bytesReceived)} / ${formatBytes(item.totalBytes)}`;
      } else {
        tracker.fillElement.style.width = "100%";
        tracker.percentElement.textContent = "İndiriliyor...";
        tracker.sizeElement.textContent = formatBytes(item.bytesReceived);
      }

      if (delta.state && delta.state.current === "complete") {
        tracker.btn.textContent = "Tamamlandı";
        tracker.btn.style.backgroundColor = "#10b981";
        tracker.percentElement.textContent = "%100";
        activeDownloads.delete(delta.id);
      }

      if (delta.error) {
        tracker.btn.textContent = "Hata";
        tracker.btn.style.backgroundColor = "#ef4444";
        tracker.percentElement.textContent = delta.error.current;
        activeDownloads.delete(delta.id);
      }
    });
  });

  // Arka plandaki videoları çek ve arayüze bas
  browser.runtime.sendMessage({ action: "getVideos" }).then((response) => {
    const videos = response?.videos || [];
    videoCount.textContent = videos.length;

    if (videos.length === 0) {
      emptyState.style.display = "flex";
      videoList.style.display = "none";
      return;
    }

    emptyState.style.display = "none";
    videoList.style.display = "flex";

    videos.forEach((url) => {
      const { filename, ext } = parseMediaInfo(url);
      const li = document.createElement("li");
      li.className = "video-card";

      li.innerHTML = `
        <div style="width: 100%;">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
            <div class="video-info">
              <div class="video-meta-tags">
                <span class="video-format">${ext}</span>
                <span class="meta-loading" style="font-size: 10px; color: var(--text-muted);">Bilgiler alınıyor...</span>
              </div>
              <span class="video-name" title="${url}">${filename}</span>
            </div>

            <div class="card-actions">
              <!-- Önizle Butonu -->
              <button class="btn-preview" title="Önizle">
                <svg viewBox="0 0 24 24" fill="currentColor">
                  <polygon points="5 3 19 12 5 21 5 3"></polygon>
                </svg>
              </button>

              <!-- İndir Butonu -->
              <button class="btn-download">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                  <polyline points="7 10 12 15 17 10"></polyline>
                  <line x1="12" y1="15" x2="12" y2="3"></line>
                </svg>
                İndir
              </button>
            </div>
          </div>

          <!-- Mini Video Player -->
            <div class="preview-container">
            <video class="preview-video" muted playsinline></video>
            <div class="preview-badge">Önizleme: 10s</div>
            </div>

          <!-- İlerleme Çubuğu -->
          <div class="progress-container">
            <div class="progress-bar-bg">
              <div class="progress-bar-fill"></div>
            </div>
            <div class="progress-labels">
              <span class="progress-size">0 B</span>
              <span class="progress-percent">%0</span>
            </div>
          </div>
        </div>
      `;

      videoList.appendChild(li);

      // DOM Referansları
      const btnPreview = li.querySelector(".btn-preview");
      const previewContainer = li.querySelector(".preview-container");
      const previewVideo = li.querySelector(".preview-video");
      const btnDownload = li.querySelector(".btn-download");
      const progressContainer = li.querySelector(".progress-container");
      const fillElement = li.querySelector(".progress-bar-fill");
      const percentElement = li.querySelector(".progress-percent");
      const sizeElement = li.querySelector(".progress-size");
      const metaContainer = li.querySelector(".video-meta-tags");
      const loadingText = li.querySelector(".meta-loading");

      // Metadata Çekimi (Çözünürlük ve Süre)
      getVideoMetadata(url).then(({ resolution, duration }) => {
        loadingText?.remove();
        if (resolution) {
          const resChip = document.createElement("span");
          resChip.className = "meta-chip";
          resChip.textContent = resolution;
          metaContainer.appendChild(resChip);
        }
        if (duration) {
          const durChip = document.createElement("span");
          durChip.className = "meta-chip";
          durChip.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10"></circle>
              <polyline points="12 6 12 12 16 14"></polyline>
            </svg>
            <span>${duration}</span>
          `;
          metaContainer.appendChild(durChip);
        }
      });

      const PREVIEW_LIMIT = 10; // İsterseniz 5 veya 15 yapabilirsiniz

      // Önizleme süresini takip eden fonksiyon
      previewVideo.ontimeupdate = () => {
        if (previewVideo.currentTime >= PREVIEW_LIMIT) {
          previewVideo.pause();
          previewVideo.currentTime = 0; // Başa sar
          // İsterseniz otomatik tekrar oynatabilir (loop) ya da durdurabilirsiniz
          previewVideo.play().catch(() => {});
        }
      };

      // Önizleme Butonuna Tıklanınca
      btnPreview.addEventListener("click", () => {
        const isCurrentlyOpen = previewContainer.style.display === "block";

        // Başka açık önizleme varsa durdur ve kapat
        if (
          currentlyPlayingPreview &&
          currentlyPlayingPreview !== previewVideo
        ) {
          currentlyPlayingPreview.pause();
          currentlyPlayingPreview.currentTime = 0;
          currentlyPlayingPreview.src = "";
          currentlyPlayingPreview.parentElement.style.display = "none";
          currentlyPlayingPreview
            .closest(".video-card")
            .querySelector(".btn-preview")
            .classList.remove("active");
        }

        if (isCurrentlyOpen) {
          // Kapat
          previewVideo.pause();
          previewVideo.currentTime = 0;
          previewVideo.src = "";
          previewContainer.style.display = "none";
          btnPreview.classList.remove("active");
          currentlyPlayingPreview = null;
        } else {
          // Aç ve sınırlandırılmış oynat
          previewVideo.src = url;
          previewVideo.muted = true; // Otomatik oynatma engeline takılmamak için
          previewContainer.style.display = "block";
          btnPreview.classList.add("active");
          previewVideo.currentTime = 0;
          previewVideo
            .play()
            .catch((e) => console.warn("Önizleme oynatılamadı:", e));
          currentlyPlayingPreview = previewVideo;
        }
      });

      // İndir Butonuna Tıklanınca (Akıllı İsimlendirme + Progress Takibi)
      btnDownload.addEventListener("click", async () => {
        btnDownload.disabled = true;
        btnDownload.textContent = "Başlatılıyor...";
        progressContainer.style.display = "flex";

        const pageTitle = await getActiveTabTitle();
        const safeFilename = `${pageTitle}.${ext.toLowerCase()}`;

        browser.downloads
          .download({
            url: url,
            filename: safeFilename,
            saveAs: false,
          })
          .then((downloadId) => {
            activeDownloads.set(downloadId, {
              btn: btnDownload,
              fillElement,
              percentElement,
              sizeElement,
            });
          })
          .catch((err) => {
            console.error("İndirme hatası:", err);
            btnDownload.disabled = false;
            btnDownload.textContent = "Tekrar Dene";
            progressContainer.style.display = "none";
          });
      });
    });
  });
});
