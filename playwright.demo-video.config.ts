import base from "./playwright.demo.config";
import { defineConfig } from "@playwright/test";
/** Solo para grabar el video del recorrido integral (Entrega 5 §16). */
export default defineConfig({ ...base, outputDir: "evidence-e5/video-raw", use: { ...base.use, video: { mode: "on", size: { width: 1280, height: 720 } }, viewport: { width: 1280, height: 720 } }, projects: [{ name: "desktop", use: { ...base.use, channel: "chrome", viewport: { width: 1280, height: 720 } } }] });
