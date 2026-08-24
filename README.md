# Streamra

Streamra is a lightweight Firefox browser extension that intercepts media requests at the network level, extracts stream metadata, provides in-popup previews, and manages media downloads.

Built entirely with standard WebExtensions APIs and vanilla JavaScript, it operates without external runtime dependencies, third-party libraries, or build steps.

---

## Features

- **Network Stream Interception:** Automatically monitors network traffic to capture direct media URLs (`.mp4`, `.webm`, `.ogg`) and HLS playlist manifests (`.m3u8`).
- **Metadata Extraction:** Inspects and displays stream resolution (`p`), total duration, and estimated file size before initiating a download.
- **In-Popup Video Preview:** Allows users to preview the first 10 seconds of any detected media stream directly within the extension popup.
- **Context-Aware File Naming:** Automatically names downloaded files based on the active browser tab title to replace arbitrary server-generated CDN strings.
- **Download Tracking:** Integrates with the browser download manager to report real-time byte progress, transfer speeds, and completion states.
- **Stream Sorting & Management:** Supports chronological stream sorting (newest/oldest) and one-click session clearing.
- **Privacy-Focused:** Operates entirely client-side with zero remote script execution, analytics tracking, or user data collection.

---

## Project Structure

```text
streamra/
├── background.js     # Background script for monitoring webRequest activity
├── popup.html        # Extension popup user interface
├── popup.js          # Popup logic, metadata parsing, and download handling
├── popup.css         # User interface styling
├── manifest.json     # Extension manifest and permissions configuration
└── icons/            # Extension branding and raster assets
    ├── icon-48.png
    └── icon-128.png
```
