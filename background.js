const detectedVideos = new Set();

// Ağ isteklerini filtrele
browser.webRequest.onHeadersReceived.addListener(
  (details) => {
    const contentTypeHeader = details.responseHeaders?.find(
      (h) => h.name.toLowerCase() === "content-type",
    );
    const contentType = contentTypeHeader ? contentTypeHeader.value : "";

    // Doğrudan video linki veya MIME tipi video olan istekleri yakala
    if (
      contentType.includes("video/") ||
      details.url.match(/\.(mp4|webm|mkv|flv)(\?.*)?$/i)
    ) {
      detectedVideos.add(details.url);
    }
  },
  { urls: ["<all_urls>"] },
  ["responseHeaders"],
);

// Popup açıldığında listeyi gönder
browser.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "getVideos") {
    sendResponse({ videos: Array.from(detectedVideos) });
  }
});