import { useEffect, useRef, useState } from "react";
import { api, errorText, setUnlockToken, type ShelfStatus } from "../api.ts";

/** A small dialog frame, like Settings'. */
function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLInputElement>("input")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog dialog-small" role="dialog" aria-modal="true" aria-labelledby="shelf-title" ref={box}>
        <header className="dialog-head">
          <h2 id="shelf-title">{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            &times;
          </button>
        </header>
        <div className="dialog-body">{children}</div>
      </div>
    </div>
  );
}

/** Asks for the password, or the recovery key, and keeps the unlock for this tab. */
export function UnlockDialog({ onClose, onUnlocked }: { onClose: () => void; onUnlocked: () => void }) {
  const [secret, setSecret] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // A remote device never takes the password: the computer shares its unlock with it instead.
  const [remote, setRemote] = useState(false);
  useEffect(() => {
    void api.shelf().then((s) => setRemote(!!s.remote), () => undefined);
  }, []);
  const checkShared = async () => {
    setBusy(true);
    setError("");
    try {
      if ((await api.shelf()).unlocked) onUnlocked();
      else setError("Not shared with this device yet.");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  if (remote) {
    return (
      <Dialog title="Private worlds" onClose={onClose}>
        <div className="shelf-form">
          {error && <p className="banner-inline">{error}</p>}
          <p>
            Private worlds are unlocked on the computer running Loom Scribe, never here: the password does not travel. On
            that computer, unlock them, open <strong>Remote access</strong> (the page /admin), and switch on{" "}
            <strong>Share private worlds</strong> beside this device.
          </p>
          <p className="field-hint">The share ends when the computer locks them, or after a while with no use here or there.</p>
          <div className="row-actions">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void checkShared()}>
              {busy ? "Looking…" : "Check again"}
            </button>
          </div>
        </div>
      </Dialog>
    );
  }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { token } = await api.shelfUnlock(recovery ? { recoveryKey: secret } : { password: secret });
      setUnlockToken(token);
      onUnlocked();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title="Unlock private worlds" onClose={onClose}>
      <form className="shelf-form" onSubmit={(e) => void submit(e)}>
        {error && <p className="banner-inline">{error}</p>}
        <label className="field">
          <span>{recovery ? "Recovery key" : "Password"}</span>
          <input type={recovery ? "text" : "password"} autoComplete={recovery ? "off" : "current-password"} value={secret} onChange={(e) => setSecret(e.target.value)} spellCheck={false} />
        </label>
        <p className="field-hint">They stay open in this tab until you lock them, close the tab, or leave them for a while.</p>
        <div className="row-actions">
          <button type="button" className="btn btn-quiet" onClick={() => (setRecovery((r) => !r), setSecret(""), setError(""))}>
            {recovery ? "Use the password" : "Forgot it? Use the recovery key"}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !secret}>
            {busy ? "Opening…" : "Unlock"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Sets the password for private worlds, then hands over the recovery key and asks for part of it back. */
export function SetUpDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [recoveryKey, setRecoveryKey] = useState("");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lastGroup = recoveryKey.split("-").at(-1) ?? "";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== again) return setError("The two passwords are not the same.");
    setBusy(true);
    setError("");
    try {
      const r = await api.shelfSetUp(password);
      setUnlockToken(r.token);
      setRecoveryKey(r.recoveryKey);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    const text = `Loom Scribe recovery key for private worlds\n\n${recoveryKey}\n\nKeep this somewhere safe, away from this computer. It opens your private worlds if the password is forgotten.\n`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    a.download = "loom-scribe-recovery-key.txt";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  if (recoveryKey)
    return (
      <Dialog title="Your recovery key" onClose={() => undefined}>
        <p>If the password is ever forgotten, this key is the only other way in. Nobody can make a new one for you, and without either, private worlds cannot be opened.</p>
        <p className="recovery-key" aria-label="Recovery key">
          {recoveryKey}
        </p>
        <div className="row-actions">
          <button type="button" className="btn" onClick={save}>
            Save as a file
          </button>
          <button type="button" className="btn" onClick={() => window.print()}>
            Print
          </button>
        </div>
        <p className="field-hint">Keep it away from this computer: on paper, or in a password manager.</p>
        <label className="field">
          <span>To show it is kept, type its last four characters</span>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={9} spellCheck={false} autoComplete="off" />
        </label>
        <div className="row-actions">
          <button type="button" className="btn btn-primary" disabled={typed.trim().toUpperCase() !== lastGroup} onClick={onDone}>
            I have kept it
          </button>
        </div>
      </Dialog>
    );

  return (
    <Dialog title="A password for private worlds" onClose={onClose}>
      <form className="shelf-form" onSubmit={(e) => void submit(e)}>
        {error && <p className="banner-inline">{error}</p>}
        <p className="field-hint">
          A private world is kept in its own locked file, and opens only with this password. One password opens all of them. A few words in a row make a good one: long is
          what counts.
        </p>
        <label className="field">
          <span>Password</span>
          <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <label className="field">
          <span>The same again</span>
          <input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
        </label>
        <div className="row-actions">
          <button type="submit" className="btn btn-primary" disabled={busy || !password || !again}>
            {busy ? "Setting it…" : "Set the password"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** A world's privacy, on its Manage page: make it private or not, and what it is called while locked. */
export function PrivacyPanel({ worldId, isPrivate, onChanged }: { worldId: string; isPrivate: boolean; onChanged: () => void }) {
  const [shelf, setShelf] = useState<ShelfStatus | null>(null);
  const [label, setLabel] = useState("Private world");
  const [hidden, setHidden] = useState(false);
  const [dialog, setDialog] = useState<"setup" | "unlock" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [oldBackups, setOldBackups] = useState<string[]>([]);
  const load = () => {
    void api.shelf().then(setShelf, (err) => setError(errorText(err)));
    if (isPrivate) void api.oldBackups(worldId).then((r) => setOldBackups(r.backups), () => setOldBackups([]));
  };
  useEffect(load, [worldId, isPrivate]);
  const mine = shelf?.worlds.find((w) => w.id === worldId);
  useEffect(() => {
    if (mine) setLabel(mine.label), setHidden(mine.hidden);
  }, [mine?.label, mine?.hidden]);

  const act = async (done: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
      setNotice(done);
      load();
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (!shelf) return null;
  return (
    <section className="privacy-panel" aria-labelledby="privacy-panel-title">
      <h3 id="privacy-panel-title">{isPrivate ? "Private" : "Make it private"}</h3>
      {error && <p className="banner-inline">{error}</p>}
      {notice && <p className="notice-inline">{notice}</p>}
      {!isPrivate && (
        <p className="field-hint">
          A private world is moved into its own locked file, and opens only with the password, for this tab, until it is locked again. The model server still sees what is
          played: see Where your stories may be kept on the Models page.
        </p>
      )}
      {!shelf.setUp ? (
        <button type="button" className="btn" onClick={() => setDialog("setup")}>
          Set a password for private worlds
        </button>
      ) : !shelf.unlocked ? (
        <button type="button" className="btn" onClick={() => setDialog("unlock")}>
          Unlock private worlds
        </button>
      ) : (
        <>
          <label className="field">
            <span>While locked, call it</span>
            <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} />
          </label>
          <label className="check">
            <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> Leave it out of the list while locked
          </label>
          <div className="row-actions">
            {isPrivate ? (
              <>
                <button type="button" className="btn" disabled={busy} onClick={() => void act("Saved.", () => api.setCover(worldId, { label, hidden }))}>
                  Save
                </button>
                <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void act("It is no longer private.", () => api.makePlain(worldId))}>
                  Make it not private
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void act("It is private now.", () => api.makePrivate(worldId, { label, hidden }))}>
                Make it private
              </button>
            )}
          </div>
          {isPrivate && oldBackups.length > 0 && (
            <p className="field-hint">
              {oldBackups.length === 1 ? "One backup made before it was private still holds" : `${oldBackups.length} backups made before it was private still hold`} it in plain
              form.{" "}
              <button
                type="button"
                className="link-btn"
                disabled={busy}
                onClick={() => {
                  if (window.confirm("Delete the backups that hold this world in plain form? They hold your other worlds as they were then too, and cannot be brought back.")) void act("Those backups are deleted.", () => api.deleteOldBackups(worldId));
                }}
              >
                Delete those backups
              </button>
            </p>
          )}
          <details className="field-hint">
            <summary>What making it private cannot reach</summary>
            <ul>
              <li>Copies made before: backups older than this, files you exported, and earlier versions kept by OneDrive, Dropbox or Windows' own file history and shadow copies.</li>
              <li>What the model server kept: LM Studio's logs, if it was logging prompts (the Models page shows them).</li>
              <li>Screenshots you imported a chat from, wherever you keep them, and pictures your browser stored while the world was not private.</li>
              <li>Deleted data on the disk itself: an SSD may keep old blocks until it reuses them. Full-disk encryption (BitLocker, FileVault) covers this.</li>
            </ul>
          </details>
        </>
      )}
      {dialog === "setup" && <SetUpDialog onClose={() => setDialog(null)} onDone={() => (setDialog(null), load())} />}
      {dialog === "unlock" && <UnlockDialog onClose={() => setDialog(null)} onUnlocked={() => (setDialog(null), load(), onChanged())} />}
    </section>
  );
}

/** The gate held a private world's turn: says why, and offers to let it through until the next lock. */
export function GateDialog({ reason, onClose, onAllowed }: { reason: string; onClose: () => void; onAllowed: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const allow = async () => {
    setBusy(true);
    setError("");
    try {
      await api.privacyAllow();
      onAllowed();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title="Held back: this world is private" onClose={onClose}>
      {error && <p className="banner-inline">{error}</p>}
      <p>{reason}</p>
      <p className="field-hint">
        A turn sends the world and the story so far to the model server. The Models page, under Where your stories may be kept, says how to stop it keeping them. Letting
        it through lasts until you lock your private worlds, and says so on screen meanwhile.
      </p>
      <div className="row-actions">
        <a className="btn btn-quiet" href="/models" onClick={onClose}>
          Open the Models page
        </a>
        <button type="button" className="btn" disabled={busy} onClick={() => void allow()}>
          Send anyway until I lock
        </button>
      </div>
    </Dialog>
  );
}

/** Asks for a password for a sealed file: to make one, or to open one. */
export function FilePasswordDialog({ mode, onClose, onPassword }: { mode: "export" | "import"; onClose: () => void; onPassword: (password: string) => Promise<void> }) {
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "export" && password !== again) return setError("The two passwords are not the same.");
    setBusy(true);
    setError("");
    try {
      await onPassword(password);
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title={mode === "export" ? "Export it sealed" : "Open a sealed world"} onClose={onClose}>
      <form className="shelf-form" onSubmit={(e) => void submit(e)}>
        {error && <p className="banner-inline">{error}</p>}
        <p className="field-hint">
          {mode === "export"
            ? "The file opens only with the password you choose here, on any computer with Loom Scribe. Its name says nothing about the world."
            : "It comes in as a private world."}
        </p>
        <label className="field">
          <span>The file's password</span>
          <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {mode === "export" && (
          <label className="field">
            <span>The same again</span>
            <input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
          </label>
        )}
        <div className="row-actions">
          <button type="submit" className="btn btn-primary" disabled={busy || !password}>
            {busy ? "Working…" : mode === "export" ? "Export" : "Open"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
