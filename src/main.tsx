import { createRoot } from "react-dom/client";
import { Analytics } from "@vercel/analytics/react";
import "./index.css";
import App from "./App.tsx";
import { requestPersistentStorage } from "./services/utils/persistentStorage";

// Best-effort: ask the browser to persist IndexedDB across storage pressure.
// Denial or errors are non-fatal and do not affect rendering.
void requestPersistentStorage();

createRoot(document.getElementById("root")!).render(
  <>
    <Analytics />
    <App />
  </>,
);
