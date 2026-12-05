import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { PreferencesProvider } from "./hooks/usePreferences";
import { AnnouncerProvider } from "./hooks/useAnnouncer";
import { StationProvider } from "./hooks/useStation";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./styles/app.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PreferencesProvider>
      <AnnouncerProvider>
        <StationProvider>
          <App />
        </StationProvider>
      </AnnouncerProvider>
    </PreferencesProvider>
  </StrictMode>,
);
