import type { CapacitorConfig } from "@capacitor/cli";
import app from "./student-app/app.config.json";

const config: CapacitorConfig = {
  appId: app.appId,
  appName: app.appName,
  webDir: "android-web",
  // Answers from the server can hold the key of a course video, so nothing is written to the phone's log and a cable cannot look inside the app.
  loggingBehavior: "none",
  android: { webContentsDebuggingEnabled: false },
  plugins: {
    SplashScreen: { launchAutoHide: true, launchShowDuration: 3000 },
  },
};
export default config;
