const detectedVideos = new Map();
let lastClearedAt = 0;

// Harici video URL pattern'leri (hariç tutulacak)
const EXCLUDE_PATTERNS = [
  /chunk/i,
  /segment/i,
  /thumb/i,
  /poster/i,
  /preview/i,
  /clip/i,
  /sprite/i,
  /\.ts(\?|$)/i,
  /\.m4s(\?|$)/i,
  /\.mpd(\?|$)/i,
  /\.m3u8(\?|$)/i,
];

// Geçerli video uzantıları
const VIDEO_EXTENSIONS = /\.(mp4|webm|mkv|flv|avi|mov)(\?[^/]*)?$/i;

// Ağ isteklerini filtrele
browser.webRequest.onHeadersReceived.addListener(
  (details) => {
    // Ayırca istekleri atla
    if (details.type === "xmlhttprequest" || details.type === "fetch") {
      // XHR/Fetch sadece çok net video linklerini kabul et
      const contentTypeHeader = details.responseHeaders?.find(
        (h) => h.name.toLowerCase() === "content-type",
      );
      const contentType = contentTypeHeader ? contentTypeHeader.value : "";

      if (!contentType.includes("video/")) return;
      if (contentType.includes("application/")) return; // application/octet-stream vb.
    }

    const url = details.url;

    // Hariç tutulan pattern'leri kontrol et
    if (EXCLUDE_PATTERNS.some((pattern) => pattern.test(url))) return;

    const contentTypeHeader = details.responseHeaders?.find(
      (h) => h.name.toLowerCase() === "content-type",
    );
    const contentType = contentTypeHeader ? contentTypeHeader.value : "";

    // video/ MIME tipi varsa kabul et
    const hasVideoMime = contentType.includes("video/");

    // Dosya uzantısı video ile bitiyor mu (uzun query string olmayan)
    const hasVideoExt = VIDEO_EXTENSIONS.test(url) && url.length < 500;

    if (hasVideoMime || hasVideoExt) {
      if (!detectedVideos.has(url)) {
        detectedVideos.set(url, Date.now());
      }
    }
  },
  { urls: ["<all_urls>"] },
  ["responseHeaders"],
);

// Popup açıldığında listeyi gönder
browser.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "getVideos") {
    const videos = Array.from(detectedVideos.entries())
      .filter(([url, timestamp]) => timestamp > lastClearedAt)
      .map(([url, timestamp]) => ({ url, timestamp }));
    sendResponse({ videos });
  }
  if (request.action === "clearVideos") {
    detectedVideos.clear();
    lastClearedAt = Date.now();
    sendResponse({ success: true });
  }
});