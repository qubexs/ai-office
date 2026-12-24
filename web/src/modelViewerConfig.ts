// model-viewer reads window.ModelViewerElement in its element constructor to choose
// where to load the Draco decoder from. Configure it before importing model-viewer so
// models compressed with Draco load from our own /draco/ assets (no external CDN).
const w = window as unknown as { ModelViewerElement?: Record<string, unknown> };
w.ModelViewerElement = { ...(w.ModelViewerElement ?? {}), dracoDecoderLocation: "/draco/" };
export {};
