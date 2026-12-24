import { createRoot } from "react-dom/client";
import "./modelViewerConfig";
import "@google/model-viewer";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import { App } from "./App";
import "./style.css";

createRoot(document.getElementById("root")!).render(<App />);
