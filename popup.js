document.addEventListener("DOMContentLoaded", () => {
  const videoList = document.getElementById("videoList");
  const emptyState = document.getElementById("emptyState");
  const videoCount = document.getElementById("videoCount");
  const openInTab = document.getElementById("openInTab");
  const clearList = document.getElementById("clearList");
  const sortToggle = document.getElementById("sortToggle");
  const sortLabel = document.getElementById("sortLabel");
  const sortBar = document.getElementById("sortBar");

  // Sıralama durumu (true = en yeni önce)
  let sortNewestFirst = true;
  // Tüm videoları sakla
  let allVideos = [];

  // Yeni sekmede / pencerede aç butonu
  if (openInTab) {
    openInTab.addEventListener("click", () => {
      browser.windows.create({
        url: browser.runtime.getURL("popup.html"),
        type: "popup",
        width: 380,
        height: 520,
      });
    });
  }

  // Sıralama toggle
  if (sortToggle) {
    sortToggle.addEventListener("click", () => {
      sortNewestFirst = !sortNewestFirst;
      if (sortLabel) {
        sortLabel.textContent = sortNewestFirst
          ? "Önce en yeni"
          : "Önce en eski";
      }
      sortToggle.classList.toggle("asc", !sortNewestFirst);
      renderVideos();
    });
  }

  // Listeyi temizle butonu (onay mekanizması)
  let clearConfirm = false;
  if (clearList) {
    clearList.addEventListener("click", () => {
      if (!clearConfirm) {
        clearConfirm = true;
        clearList.classList.add("confirm");
        clearList.title = "Tekrar basınca silinecek";
        setTimeout(() => {
          clearConfirm = false;
          clearList.classList.remove("confirm");
          clearList.title = "Listeyi Temizle";
        }, 3000);
        return;
      }
      browser.runtime.sendMessage({ action: "clearVideos" }).then(() => {
        allVideos = [];
        videoList.innerHTML = "";
        videoCount.textContent = "0";
        emptyState.style.display = "flex";
        videoList.style.display = "none";
        if (sortBar) sortBar.style.display = "none";
        clearConfirm = false;
        clearList.classList.remove("confirm");
        clearList.title = "Listeyi Temizle";
      });
    });
  }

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
      let filename = pathname.substring(pathname.lastIndexOf("/") + 1);

      if (filename.match(/\.(php|aspx|jsp|cgi)$/i) || !filename) {
        const params = urlObj.searchParams;
        const videoKeys = [
          "file",
          "video",
          "src",
          "url",
          "path",
          "id",
          "name",
          "v",
          "clip",
        ];
        for (const key of videoKeys) {
          const val = params.get(key);
          if (val) {
            try {
              const innerUrl = new URL(val, rawUrl);
              const innerPath = innerUrl.pathname;
              filename = innerPath.substring(innerPath.lastIndexOf("/") + 1);
              if (filename) break;
            } catch {
              filename = val.split("/").pop();
              if (filename) break;
            }
          }
        }
        if (!filename) filename = "video";
      }

      const extMatch = filename.match(/\.([a-z0-9]+)$/i);
      return { filename, ext: extMatch ? extMatch[1].toUpperCase() : "MP4" };
    } catch {
      return { filename: "video", ext: "MP4" };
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

  // Dosya boyutunu HEAD isteği ile alma
  async function getFileSize(videoUrl) {
    try {
      const res = await fetch(videoUrl, { method: "HEAD" });
      const contentLength = res.headers.get("Content-Length");
      if (contentLength) {
        return parseInt(contentLength, 10);
      }
    } catch (err) {
      console.warn("Dosya boyutu alınamadı:", err);
    }
    return null;
  }

  // Hem Çözünürlük Hem Süre Hem Boyut Dönen Fonksiyon
  async function getVideoMetadata(videoUrl) {
    const sizePromise = getFileSize(videoUrl);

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

        const size = await sizePromise;
        return { resolution, duration: durationStr, size };
      } catch (err) {
        console.warn("HLS metadata hatası:", err);
      }
    }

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
        sizePromise.then((size) =>
          resolve({ resolution, duration: durationStr, size }),
        );
      };

      tempVideo.onerror = () => {
        tempVideo.src = "";
        tempVideo.remove();
        sizePromise.then((size) =>
          resolve({ resolution: null, duration: null, size }),
        );
      };

      setTimeout(() => {
        tempVideo.src = "";
        tempVideo.remove();
        sizePromise.then((size) =>
          resolve({ resolution: null, duration: null, size }),
        );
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

  // Zamanı formatla
  function formatTime(timestamp) {
    if (!timestamp) return "";
    const date = new Date(timestamp);
    const hrs = String(date.getHours()).padStart(2, "0");
    const mins = String(date.getMinutes()).padStart(2, "0");
    return `${hrs}:${mins}`;
  }

  // Video kartını güvenli DOM metodlarıyla render eden fonksiyon
  function createVideoCard(url, timestamp) {
    const { filename, ext } = parseMediaInfo(url);
    const li = document.createElement("li");
    li.className = "video-card";

    // Header
    const cardHeader = document.createElement("div");
    cardHeader.className = "video-card-header";

    // Info
    const infoDiv = document.createElement("div");
    infoDiv.className = "video-info";

    const metaTags = document.createElement("div");
    metaTags.className = "video-meta-tags";

    const formatSpan = document.createElement("span");
    formatSpan.className = "video-format";
    formatSpan.textContent = ext;
    metaTags.appendChild(formatSpan);

    // Skeleton Pills
    const p1 = document.createElement("span");
    p1.className = "meta-chip skeleton-pill";
    p1.style.width = "36px";
    const p2 = document.createElement("span");
    p2.className = "meta-chip skeleton-pill";
    p2.style.width = "42px";
    const p3 = document.createElement("span");
    p3.className = "meta-chip skeleton-pill";
    p3.style.width = "48px";
    metaTags.appendChild(p1);
    metaTags.appendChild(p2);
    metaTags.appendChild(p3);

    const nameSpan = document.createElement("span");
    nameSpan.className = "video-name";
    nameSpan.title = url;
    nameSpan.textContent = filename;

    const timeSpan = document.createElement("span");
    timeSpan.className = "video-detected-time";
    timeSpan.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg> ';
    const timeText = document.createTextNode(formatTime(timestamp));
    timeSpan.appendChild(timeText);

    infoDiv.appendChild(metaTags);
    infoDiv.appendChild(nameSpan);
    infoDiv.appendChild(timeSpan);

    // Actions
    const actionsDiv = document.createElement("div");
    actionsDiv.className = "card-actions";

    const btnPreview = document.createElement("button");
    btnPreview.className = "btn-preview";
    btnPreview.title = "Önizle";
    btnPreview.innerHTML =
      '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>';

    const btnCopy = document.createElement("button");
    btnCopy.className = "btn-copy";
    btnCopy.title = "URL Kopyala";
    btnCopy.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';

    const btnDownload = document.createElement("button");
    btnDownload.className = "btn-download";
    btnDownload.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg> İndir';

    actionsDiv.appendChild(btnPreview);
    actionsDiv.appendChild(btnCopy);
    actionsDiv.appendChild(btnDownload);

    cardHeader.appendChild(infoDiv);
    cardHeader.appendChild(actionsDiv);

    // Mini Player
    const previewContainer = document.createElement("div");
    previewContainer.className = "preview-container";
    const previewVideo = document.createElement("video");
    previewVideo.className = "preview-video";
    previewVideo.muted = true;
    previewVideo.playsInline = true;

    const previewBadge = document.createElement("div");
    previewBadge.className = "preview-badge";
    previewBadge.textContent = "Önizleme: 10s";

    previewContainer.appendChild(previewVideo);
    previewContainer.appendChild(previewBadge);

    // Progress
    const progressContainer = document.createElement("div");
    progressContainer.className = "progress-container";

    const progressBg = document.createElement("div");
    progressBg.className = "progress-bar-bg";
    const fillElement = document.createElement("div");
    fillElement.className = "progress-bar-fill";
    progressBg.appendChild(fillElement);

    const progressLabels = document.createElement("div");
    progressLabels.className = "progress-labels";
    const sizeElement = document.createElement("span");
    sizeElement.className = "progress-size";
    sizeElement.textContent = "0 B";
    const percentElement = document.createElement("span");
    percentElement.className = "progress-percent";
    percentElement.textContent = "%0";
    progressLabels.appendChild(sizeElement);
    progressLabels.appendChild(percentElement);

    progressContainer.appendChild(progressBg);
    progressContainer.appendChild(progressLabels);

    li.appendChild(cardHeader);
    li.appendChild(previewContainer);
    li.appendChild(progressContainer);

    videoList.appendChild(li);

    // Metadata Çekimi (Çözünürlük, Süre ve Boyut)
    getVideoMetadata(url).then(({ resolution, duration, size }) => {
      metaTags.querySelectorAll(".skeleton-pill").forEach((el) => el.remove());

      if (resolution) {
        const resChip = document.createElement("span");
        resChip.className = "meta-chip";
        resChip.textContent = resolution;
        resChip.title = "Çözünürlük: " + resolution;
        metaTags.appendChild(resChip);
      }
      if (duration) {
        const durChip = document.createElement("span");
        durChip.className = "meta-chip";
        durChip.title = "Süre: " + duration;
        durChip.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg> ';
        const spanText = document.createElement("span");
        spanText.textContent = duration;
        durChip.appendChild(spanText);
        metaTags.appendChild(durChip);
      }
      if (size) {
        const sizeChip = document.createElement("span");
        sizeChip.className = "meta-chip";
        sizeChip.textContent = formatBytes(size);
        sizeChip.title = "Boyut: " + formatBytes(size);
        metaTags.appendChild(sizeChip);
      }
    });

    const PREVIEW_LIMIT = 10;

    previewVideo.ontimeupdate = () => {
      if (previewVideo.currentTime >= PREVIEW_LIMIT) {
        previewVideo.pause();
        previewVideo.currentTime = 0;
        previewVideo.play().catch(() => {});
      }
    };

    // Önizleme Butonuna Tıklanınca
    btnPreview.addEventListener("click", () => {
      const isCurrentlyOpen = previewContainer.style.display === "block";

      if (currentlyPlayingPreview && currentlyPlayingPreview !== previewVideo) {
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
        previewVideo.pause();
        previewVideo.currentTime = 0;
        previewVideo.src = "";
        previewContainer.style.display = "none";
        btnPreview.classList.remove("active");
        currentlyPlayingPreview = null;
      } else {
        previewVideo.src = url;
        previewVideo.muted = true;
        previewContainer.style.display = "block";
        btnPreview.classList.add("active");
        previewVideo.currentTime = 0;
        previewVideo
          .play()
          .catch((e) => console.warn("Önizleme oynatılamadı:", e));
        currentlyPlayingPreview = previewVideo;
      }
    });

    // URL Kopyala Butonuna Tıklanınca
    btnCopy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(url);
        btnCopy.classList.add("copied");
        btnCopy.title = "Kopyalandı!";
        setTimeout(() => {
          btnCopy.classList.remove("copied");
          btnCopy.title = "URL Kopyala";
        }, 2000);
      } catch (err) {
        console.warn("Kopyalama hatası:", err);
      }
    });

    // İndir Butonuna Tıklanınca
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
  }

  // Videoları sıralayıp render eden fonksiyon
  function renderVideos() {
    videoList.innerHTML = "";

    const sorted = [...allVideos].sort((a, b) => {
      return sortNewestFirst
        ? b.timestamp - a.timestamp
        : a.timestamp - b.timestamp;
    });

    sorted.forEach(({ url, timestamp }) => createVideoCard(url, timestamp));
  }

  // Arka plandaki videoları çek ve arayüze bas
  browser.runtime.sendMessage({ action: "getVideos" }).then((response) => {
    allVideos = response?.videos || [];
    videoCount.textContent = allVideos.length;

    if (allVideos.length === 0) {
      emptyState.style.display = "flex";
      videoList.style.display = "none";
      if (sortBar) sortBar.style.display = "none";
      return;
    }

    emptyState.style.display = "none";
    videoList.style.display = "flex";
    if (sortBar) sortBar.style.display = "flex";

    renderVideos();
  });
});
