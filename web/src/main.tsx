import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { SIGN_IN_EVENT } from "./api.ts";
import { Builder } from "./components/Builder.tsx";
import { ModelsPage } from "./components/ModelsPage.tsx";
import { Admin, Pair, SignedOut } from "./components/Remote.tsx";
import "./styles.css";
import { applyTextSize, storedTextSize } from "./textSize.ts";
import { applyTheme, followSystem, storedTheme } from "./theme.ts";

applyTheme(storedTheme());
applyTextSize(storedTextSize());
followSystem();

/** /pair signs a remote device in, /admin (or #/admin) manages remote access, /build is the adventure builder, /models lists every model, and anything else is the story. */
function Root() {
  const [signedOut, setSignedOut] = useState(false);
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const out = () => setSignedOut(true);
    const moved = () => setHash(window.location.hash);
    window.addEventListener(SIGN_IN_EVENT, out);
    window.addEventListener("hashchange", moved);
    return () => {
      window.removeEventListener(SIGN_IN_EVENT, out);
      window.removeEventListener("hashchange", moved);
    };
  }, []);
  const path = window.location.pathname.replace(/\/+$/, "");
  if (path === "/pair") return <Pair />;
  if (signedOut) return <SignedOut />;
  if (path === "/admin" || hash === "#/admin") return <Admin />;
  if (path === "/build") return <Builder />;
  if (path === "/models") return <ModelsPage />;
  return <App />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
