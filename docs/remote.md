# Remote access

Remote access lets one other device play here: your phone on the sofa, or a laptop in another room. It plays as you do on this computer, in the same worlds and sessions. It is meant for one player with more than one screen, not for sharing a story with other people.

There are no accounts or passwords. Turning remote access on makes a link with a long random key in it. Opening the link on a device signs that device in, and it stays signed in for 30 days.

## Turning it on

On the computer running Loom Scribe, either:

- open **localhost:4747/admin** in the browser (or Settings, then **Remote access…**) and press **Turn on**; or
- in a terminal, run `loom-scribe admin on`.

Both show the link and a QR code for it. On the phone, scan the code with the camera, or open the link. The terminal draws the code in the terminal itself; if your terminal shows no colours, it prints the link alone.

```powershell
loom-scribe admin
```

```powershell
loom-scribe admin on
```

```powershell
loom-scribe admin new
```

```powershell
loom-scribe admin off
```

With nothing after it, `admin` says whether remote access is on and shows the link if it is. **new** makes a new link and signs every device out. **off** stops listening for other devices; the link is kept, so turning it on again lets back in the devices that were signed in. Each starts the app first if it is not running. `/admin` works as a command name too.

Only this computer can do any of this. A signed-in phone can play, but it cannot open the admin page, see the link or make a new one.

## Where it listens

This computer's own page stays on `localhost:4747` and is unchanged. Remote devices come in on a second port, the next one up (4748), on every network address the computer has. You can change the port on the admin page or with `loom-scribe admin on --remote-port <port>`.

The link uses the computer's first address on your home network. If it has more than one (Wi-Fi and a cable, or Tailscale), choose another on the admin page, or with `--address`:

```powershell
loom-scribe admin --address 100.101.102.103
```

The first time remote access is turned on, the computer's firewall may ask whether to let Loom Scribe accept connections. On Windows, allow it on private networks.

## Away from home

Use [Tailscale](https://tailscale.com) or something like it. It connects your own devices to each other, encrypted, from anywhere, without opening anything to the internet. Once the computer and the phone are both on it, choose the computer's Tailscale address (it starts with 100.) for the link.

A tunnel that gives the computer an https address works too: point it at the remote port, never at 4747, and give its address under **Another address…** on the admin page, or with `--address https://…`.

Do not forward the port on your router. Anyone on the internet could then reach the sign-in page, and everything you write would cross the internet unencrypted.

## Keeping it safe

- **The link is the key.** Anyone who has it can read and change every story on this computer. Do not post it or send it anywhere you would not send a house key. If it may have got out, make a new one: that signs every device out at once.
- **On your own Wi-Fi it is not encrypted.** Anyone else on the same network who can watch its traffic could read the story and the link. That is fine at home; it is not fine on a café's or a hotel's Wi-Fi. Tailscale is encrypted.
- **The key never travels in a request line.** It sits after the `#` in the link, which a browser keeps to itself. The page sends it once to sign in, removes it from the address bar, and from then on the device sends a cookie that scripts cannot read and that other sites cannot use.
- **A device that keeps guessing is shut out.** Twenty wrong keys from one address and that address is refused for a quarter of an hour. The key is 192 random bits, so this is about keeping the log quiet, not about stopping a guess that could work.

## Private worlds on a phone

A phone never takes the password. Private worlds are unlocked on the computer, and the computer shares that unlock with one device at a time:

1. On the computer, unlock your private worlds, then open **Remote access** (the page `/admin`).
2. Open Loom Scribe on the phone once, so that it is listed under **Seen since the app started**.
3. Beside it, choose **Share private worlds**. A device that reaches the computer over plain Wi-Fi asks you first to tick that someone else on the network could read the story; one over Tailscale or https does not.
4. On the phone, choose **Check again**, or reload.

The share ends when the private worlds lock: **Lock private** on the computer or on the phone (which locks both), leaving them unused for a while on either, or restarting Loom Scribe. It ends too with **Stop sharing**, turning remote access off, or a new link. Each device is told apart by a cookie of its own, so sharing with one phone lets no other device in, even one signed in with the same link.

A shared phone can play, read and search its private worlds. It cannot unlock them, set or change the password, make a world private or not, export or import a sealed copy, delete old backups, or let a world past a privacy warning: those are done on the computer.

## For other programs

The OpenAI-compatible endpoint can be reached from another device too. Give the key (the part of the link after `#`) as a bearer key, the way such programs take an API key, and use the remote port:

```
Base URL: http://192.168.1.20:4748/v1
API key:  the key from the link
```
