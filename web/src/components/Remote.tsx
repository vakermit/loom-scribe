import { useCallback, useEffect, useState } from "react";
import { api, type RemoteDevice, type RemoteView } from "../api.ts";
import { UnlockDialog } from "./Shelf.tsx";

const Brand = () => (
  <span className="brand remote-brand">
    <svg viewBox="0 0 32 32" width="18" height="18" aria-hidden="true">
      <path d="M21 4a12 12 0 1 0 7 21A10 10 0 0 1 21 4z" fill="currentColor" />
    </svg>
    <span className="brand-name">Loom Scribe</span>
  </span>
);

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Where the link from the computer lands: /pair#<token>. The token is read from after the "#", sent once to sign this
 * device in, and taken out of the address bar and history before anything else happens.
 */
export function Pair() {
  const [state, setState] = useState<"working" | "failed">("working");
  const [message, setMessage] = useState("");
  useEffect(() => {
    const token = window.location.hash.slice(1);
    history.replaceState(null, "", "/pair");
    if (!token) {
      setState("failed");
      setMessage("This link has no key in it. Open the whole link, or scan the code again.");
      return;
    }
    api
      .pair(token)
      .then(() => window.location.replace("/"))
      .catch((err) => {
        setState("failed");
        setMessage(errorText(err));
      });
  }, []);
  return (
    <main className="remote-plain">
      <Brand />
      {state === "working" ? <p>Signing this device in…</p> : <p className="banner-inline">{message}</p>}
    </main>
  );
}

/** What a remote device sees when it is not signed in, or its link has been replaced. */
export function SignedOut() {
  return (
    <main className="remote-plain">
      <Brand />
      <h2>This device is not signed in</h2>
      <p>
        Loom Scribe is running on another computer. To play from here, open the link it shows, or scan its code with
        this device's camera. On that computer, the link is on the page <strong>/admin</strong> of Loom Scribe, or in a
        terminal, <code>loom-scribe admin</code>.
      </p>
      <p className="muted">If this device was signed in before, a new link has been made since, which signs every device out.</p>
    </main>
  );
}

/**
 * One signed-in device, and the switch that shares this computer's private worlds with it. Over plain Wi-Fi the story
 * can be read by others on the network, so sharing there asks for a tick first, every time.
 */
function DeviceRow({ d, canShare, onView }: { d: RemoteDevice; canShare: boolean; onView: (v: RemoteView) => void }) {
  const [asking, setAsking] = useState(false);
  const [accept, setAccept] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const share = async (on: boolean) => {
    setBusy(true);
    setError("");
    try {
      onView(await api.shareWithDevice(d.id, on, on && !d.encrypted ? accept : undefined));
      setAsking(false);
      setAccept(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="remote-device">
      <span>
        <strong>{d.label}</strong> at {d.ip}, last at {new Date(d.lastSeen).toLocaleTimeString()} · {d.encrypted ? "encrypted" : "plain Wi-Fi"}
      </span>
      {d.shared ? (
        <span className="remote-device-actions">
          <span className="remote-shared">Private worlds shared</span>
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void share(false)}>
            Stop sharing
          </button>
        </span>
      ) : (
        canShare &&
        !asking && (
          <span className="remote-device-actions">
            <button type="button" className="btn" disabled={busy} onClick={() => (d.encrypted ? void share(true) : setAsking(true))}>
              Share private worlds
            </button>
          </span>
        )
      )}
      {asking && !d.shared && (
        <div className="remote-warning" role="alert">
          <p>
            This device reaches this computer over plain Wi-Fi, which is not encrypted. Anyone else on this network who
            watches its traffic could read the story of every private world you open on it.
          </p>
          <label className="inline-check">
            <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} /> I accept that, on this network, for this time
          </label>
          <div className="row-actions">
            <button type="button" className="btn btn-quiet" onClick={() => (setAsking(false), setAccept(false))}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" disabled={!accept || busy} onClick={() => void share(true)}>
              Share
            </button>
          </div>
        </div>
      )}
      {error && <p className="banner-inline">{error}</p>}
    </li>
  );
}

/** The /admin page: turning remote access on and off, the link and its code. Only answers on this computer. */
export function Admin() {
  const [view, setView] = useState<RemoteView | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState("");
  const [port, setPort] = useState("");
  const [custom, setCustom] = useState("");
  const [typing, setTyping] = useState(false);
  // Changes with every new view, so that the picture of the code is fetched again.
  const [n, setN] = useState(0);
  /** Whether private worlds are set up, and unlocked in this tab: sharing them is asked for from an unlocked tab. */
  const [shelf, setShelf] = useState<{ setUp: boolean; mine: boolean } | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const loadShelf = useCallback(() => {
    void api.shelf().then((s) => setShelf({ setUp: s.setUp, mine: s.unlocked }), () => setShelf(null));
  }, []);
  useEffect(loadShelf, [loadShelf]);

  const show = useCallback((next: RemoteView) => {
    setView(next);
    setPort(String(next.port));
    setCustom(next.customBase);
    setN((x) => x + 1);
  }, []);

  useEffect(() => {
    api
      .remote()
      .then(show)
      .catch((err) => setRefused(errorText(err)));
  }, [show]);

  const act = async (work: () => Promise<RemoteView>, done?: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      show(await work());
      if (done) setNotice(done);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const crumbs = (
    <nav className="crumbs" aria-label="Where you are">
      <a href="/">Story</a>
      <span aria-hidden="true">/</span>
      <span>Remote access</span>
    </nav>
  );

  if (refused) {
    return (
      <main className="manage-page">
        <section className="manage remote-admin">
          {crumbs}
          <h2>Remote access</h2>
          <p className="banner-inline">{refused}</p>
        </section>
      </main>
    );
  }
  if (!view) {
    return (
      <main className="manage-page">
        <section className="manage remote-admin">
          {crumbs}
          <p className="muted">Loading…</p>
        </section>
      </main>
    );
  }

  const chosen = view.customBase ? "custom" : (view.base ?? "");
  const ready = view.enabled && view.listening && view.url;

  return (
    <main className="manage-page">
      <section className="manage remote-admin" aria-labelledby="remote-title">
        <Brand />
        {crumbs}
        <header className="manage-head">
          <h2 id="remote-title">Remote access</h2>
          <div className="manage-actions">
            {view.enabled ? (
              <button type="button" className="btn" disabled={busy} onClick={() => act(() => api.saveRemote({ enabled: false }), "Remote access is off.")}>
                Turn off
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !view.available}
                onClick={() => act(() => api.saveRemote({ enabled: true }))}
              >
                Turn on
              </button>
            )}
          </div>
        </header>
        <p>
          Play from your phone, or another computer, over your network. The other device signs in with a link instead of
          a password: open the link there, or scan the code with its camera. It plays as you do here, in the same worlds.
        </p>
        {!view.available && (
          <p className="banner-inline">
            The app was started in a way that cannot open a second listener. Start it with <code>loom-scribe start</code> to use
            remote access.
          </p>
        )}
        {error && <p className="banner-inline">{error}</p>}
        {notice && <p className="notice-inline">{notice}</p>}
        {view.enabled && !view.listening && (
          <p className="banner-inline">{view.error ?? "Remote access is on but not listening."} Choose another port below.</p>
        )}
        {view.enabled && view.listening && !view.url && (
          <p className="banner-inline">
            This computer has no network address another device could use. Connect it to a network, or give an address
            below.
          </p>
        )}

        {ready && (
          <div className="remote-card">
            <img className="remote-qr" src={api.remoteQrUrl(n)} alt="QR code of the sign-in link" width={240} height={240} />
            <div className="remote-link">
              <span className="field-label">The link</span>
              <code className="remote-url">{view.url}</code>
              <div className="manage-actions">
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    navigator.clipboard
                      ?.writeText(view.url!)
                      .then(() => setNotice("The link is copied."))
                      .catch(() => setError("This browser would not copy. Select the link and copy it by hand."))
                  }
                >
                  Copy link
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm("Make a new link? Every device signed in with the old one will have to sign in again.")) {
                      void act(() => api.newRemoteLink(), "There is a new link. Every device signed in with the old one is signed out.");
                    }
                  }}
                >
                  New link
                </button>
              </div>
              <p className="field-hint">
                Anyone who has this link can read and change every story here. Treat it like a house key.
              </p>
            </div>
          </div>
        )}

        {view.enabled && (
          <div className="remote-settings">
            <label className="field">
              <span className="field-label">Address in the link</span>
              <select
                value={typing ? "custom" : chosen}
                disabled={busy}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value === "custom") return setTyping(true);
                  setTyping(false);
                  const first = view.addresses[0]?.base;
                  void act(() => api.saveRemote({ base: value === first ? "" : value }));
                }}
              >
                {view.addresses.map((a) => (
                  <option key={a.address} value={a.base}>
                    {a.address} ({a.kind})
                  </option>
                ))}
                <option value="custom">Another address…</option>
              </select>
              <span className="field-hint">
                The first address on your home network is used unless you choose another. A Tailscale address reaches
                this computer from anywhere your devices are signed in to Tailscale.
              </span>
            </label>
            {(typing || view.customBase) && (
              <form
                className="field"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(() => api.saveRemote({ base: custom }));
                  setTyping(false);
                }}
              >
                <span className="field-label">Another address</span>
                <input type="text" value={custom} placeholder="https://my-computer.example.ts.net" onChange={(e) => setCustom(e.target.value)} />
                <span className="field-hint">
                  Such as a tunnel's https address. Point the tunnel at port {view.port}, never at 4747. Leave it empty
                  and save to go back to the list.
                </span>
                <button type="submit" className="btn" disabled={busy}>
                  Save address
                </button>
              </form>
            )}
            <form
              className="field"
              onSubmit={(e) => {
                e.preventDefault();
                void act(() => api.saveRemote({ port: Number(port) }));
              }}
            >
              <span className="field-label">Port</span>
              <input type="text" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value)} />
              <span className="field-hint">The port other devices connect to. This computer's own page stays where it is.</span>
              <button type="submit" className="btn" disabled={busy || port === String(view.port)}>
                Save port
              </button>
            </form>
          </div>
        )}

        {view.enabled && view.devices.length > 0 && (
          <div>
            <h3>Seen since the app started</h3>
            {shelf?.setUp &&
              (shelf.mine ? (
                <p className="field-hint">
                  Sharing private worlds lets that device open them until they are locked here or left unused for a while. The password stays on this computer.
                </p>
              ) : (
                <p className="field-hint">
                  To share private worlds with a device, unlock them in this tab first.{" "}
                  <button type="button" className="link-btn" onClick={() => setUnlocking(true)}>
                    Unlock private worlds
                  </button>
                </p>
              ))}
            <ul className="remote-devices">
              {view.devices.map((d) => (
                <DeviceRow key={d.id} d={d} canShare={!!shelf?.setUp && shelf.mine} onView={show} />
              ))}
            </ul>
            {unlocking && (
              <UnlockDialog
                onClose={() => setUnlocking(false)}
                onUnlocked={() => {
                  setUnlocking(false);
                  loadShelf();
                  void api.remote().then(show, () => undefined);
                }}
              />
            )}
          </div>
        )}

        <details className="remote-notes">
          <summary>Keeping it safe</summary>
          <ul>
            <li>
              Only this computer can turn remote access on or off, show the link or make a new one. A device signed in with
              the link can play, but cannot open this page.
            </li>
            <li>
              On your own Wi-Fi the story travels unencrypted. Anyone else on the same network who can watch its traffic
              could read it, and the link. Do not use it on a network you share with people you do not trust.
            </li>
            <li>
              Away from home, use Tailscale or something like it, which is encrypted and reaches only your own devices.
              Do not open the port on your router.
            </li>
            <li>The first time it is turned on, this computer's firewall may ask whether to let Loom Scribe accept connections.</li>
            <li>A device stays signed in for 30 days, then needs the link again. New link signs every device out at once.</li>
          </ul>
        </details>
      </section>
    </main>
  );
}
