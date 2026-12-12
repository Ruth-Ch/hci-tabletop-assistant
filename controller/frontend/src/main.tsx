import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { PreferencesProvider } from "./hooks/usePreferences";
import { AnnouncerProvider } from "./hooks/useAnnouncer";
import { StationProvider } from "./hooks/useStation";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-mono/600.css";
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
