// Browser-Native Video Recording, Screenshot & Fixed-Timestep PNG Export (Section 23)
// Uses Canvas captureStream, MediaRecorder, dynamic MIME detection, and AudioContext destination.

export class SceneRecorder {
  constructor(webglCanvas, camera, audio) {
    this.webglCanvas = webglCanvas;
    this.camera = camera;
    this.audio = audio;

    this.recording = false;
    this.includeOverlay = true;
    this.targetWidth = 1920;
    this.targetHeight = 1080;
    this.targetFps = 30;

    this._compCanvas = document.createElement('canvas');
    this._compCtx = this._compCanvas.getContext('2d');
    this._recorder = null;
    this._chunks = [];
    this._lastBlobUrl = null;
    this._lastExt = 'webm';
    this._mimeType = this.detectBestMimeType();
    this._overlayState = { title: '銀座夜雨  GINZA AFTER DARK', subtitle: '', timeSec: 0 };
  }

  detectBestMimeType() {
    if (typeof MediaRecorder === 'undefined') return null;
    const candidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
      'video/mp4',
    ];
    for (const mime of candidates) {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    }
    return '';
  }

  isSupported() {
    return typeof MediaRecorder !== 'undefined' && typeof this._compCanvas.captureStream === 'function';
  }

  setOverlayState(title, subtitle, timeSec) {
    this._overlayState.title = title;
    this._overlayState.subtitle = subtitle;
    this._overlayState.timeSec = timeSec;
  }

  drawCompositeFrame() {
    const w = this._compCanvas.width;
    const h = this._compCanvas.height;
    const ctx = this._compCtx;
    ctx.drawImage(this.webglCanvas, 0, 0, w, h);

    // Render CCTV simulated timestamp or optional title overlay into captured stream
    // (HTML UI elements are not automatically included in Canvas.captureStream)
    if (this.camera.mode === 'cctv' && this.camera.cctvTimestampEnabled) {
      const ts = this.camera.getSimulatedCCTVTimestamp(this._overlayState.timeSec);
      ctx.save();
      ctx.font = `${Math.round(h * 0.022)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(w * 0.024, h * 0.032, ctx.measureText(ts).width + 20, h * 0.042);
      ctx.fillStyle = 'rgba(236, 240, 244, 0.88)';
      ctx.fillText(ts, w * 0.024 + 10, h * 0.060);
      ctx.restore();
    } else if (this.includeOverlay) {
      ctx.save();
      ctx.fillStyle = 'rgba(245, 240, 232, 0.82)';
      ctx.font = `500 ${Math.round(h * 0.022)}px -apple-system, "Hiragino Sans", sans-serif`;
      ctx.fillText(this._overlayState.title, w * 0.028, h * 0.056);
      if (this._overlayState.subtitle) {
        ctx.fillStyle = 'rgba(220, 178, 120, 0.82)';
        ctx.font = `400 ${Math.round(h * 0.015)}px ui-monospace, monospace`;
        ctx.fillText(this._overlayState.subtitle, w * 0.028, h * 0.084);
      }
      ctx.restore();
    }
  }

  start({ width = 1920, height = 1080, fps = 30, includeOverlay = true } = {}) {
    if (!this.isSupported()) {
      throw new Error('MediaRecorder / captureStream is not supported in this browser.');
    }
    this.targetWidth = width;
    this.targetHeight = height;
    this.targetFps = fps;
    this.includeOverlay = includeOverlay;

    this._compCanvas.width = width;
    this._compCanvas.height = height;
    this.drawCompositeFrame();

    const videoStream = this._compCanvas.captureStream(fps);
    const tracks = [...videoStream.getVideoTracks()];
    const audioStream = this.audio?.getAudioStream();
    if (audioStream && this.audio.enabled) {
      tracks.push(...audioStream.getAudioTracks());
    }
    const combined = new MediaStream(tracks);

    const opts = { videoBitsPerSecond: width >= 3840 ? 22_000_000 : 10_000_000 };
    if (this._mimeType) opts.mimeType = this._mimeType;

    this._chunks = [];
    this._lastExt = this._mimeType && this._mimeType.includes('mp4') ? 'mp4' : 'webm';
    this._recorder = new MediaRecorder(combined, opts);
    this._recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) this._chunks.push(ev.data);
    };
    this._recorder.start(250);
    this.recording = true;
    return this._mimeType || 'default';
  }

  async stop() {
    if (!this.recording || !this._recorder) return null;
    this.recording = false;
    const blob = await new Promise((resolve) => {
      this._recorder.onstop = () => {
        resolve(new Blob(this._chunks, { type: this._mimeType || 'video/webm' }));
      };
      this._recorder.stop();
    });
    if (this._lastBlobUrl) URL.revokeObjectURL(this._lastBlobUrl);
    this._lastBlobUrl = URL.createObjectURL(blob);
    return { blob, url: this._lastBlobUrl, ext: this._lastExt };
  }

  downloadLastVideo(filenamePrefix = 'ginza-after-dark') {
    if (!this._lastBlobUrl) return false;
    const a = document.createElement('a');
    a.href = this._lastBlobUrl;
    a.download = `${filenamePrefix}-${Date.now()}.${this._lastExt}`;
    a.click();
    return true;
  }

  captureScreenshot(filenamePrefix = 'ginza-after-dark') {
    this._compCanvas.width = this.webglCanvas.width;
    this._compCanvas.height = this.webglCanvas.height;
    this.drawCompositeFrame();
    const url = this._compCanvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${filenamePrefix}-${Date.now()}.png`;
    a.click();
    return url;
  }
}
