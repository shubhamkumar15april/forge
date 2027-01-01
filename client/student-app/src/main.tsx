import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./fonts.css";
import "./styles.css";
import { App } from "./app";
import { startPreview } from "./lib/preview";
import { start } from "./lib/store";
import { savedStill } from "./lib/theme";

document.documentElement.dataset.still = String(savedStill());

// The App designer page in the staff portal shows this same app inside a frame.
if (new URLSearchParams(location.search).has("preview") && window.parent !== window) startPreview();
else void start();

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
