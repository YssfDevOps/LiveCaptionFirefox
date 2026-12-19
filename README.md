<p align="center">
  <img src="extension/icons/icon.svg" width="96" alt="">
</p>

<h1 align="center">Live Captions for Firefox</h1>

<p align="center">
  Real-time subtitles for any video in Firefox, generated on your own GPU.<br>
  <b>No cloud. No account. The audio never leaves your PC.</b>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Windows-11-0078D4?logo=windows11&logoColor=white" alt="Windows 11">
  <img src="https://img.shields.io/badge/Firefox-142%2B-FF7139?logo=firefoxbrowser&logoColor=white" alt="Firefox 142+">
  <img src="https://img.shields.io/badge/GPU-NVIDIA-76B900?logo=nvidia&logoColor=white" alt="NVIDIA GPU">
  <img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Apache-2.0">
</p>

<p align="center">
  <img src="docs/img/fullscreen.png" width="560" alt="Captions over a fullscreen video">
  &nbsp;
  <img src="docs/img/popup.png" width="200" alt="The toolbar popup">
</p>

---

## Why

Streaming sites, lectures, old films, a stream in a language you're learning: plenty of video has
no subtitles. Live Captions listens to the video you switch it on for, transcribes it with
[Whisper](https://github.com/openai/whisper) on your graphics card and draws the text over the
video, fullscreen included.

- ⚡ **Fast:** the first words show up in under a second; confirmed text in about one.
- 🎯 **Only that video:** other tabs, other windows and other apps aren't transcribed, even if
  they're playing at the same time.
- 🎬 **Loud scenes:** music and effects are separated from the voices before transcribing, so
  quiet dialogue under a soundtrack still gets captioned.
- 🔒 **Private:** audio stays in memory. Nothing is written to disk, nothing goes online.
- 🪶 **Light:** the add-on only touches the tab you switch it on in. Off, it costs nothing. The
  engine starts when you need it and closes 5 minutes after you stop, freeing the GPU.
- 🌍 **English and Spanish:** *Detect* picks between the two on its own, or you can fix one by
  hand. It transcribes; it doesn't translate.
- 🗣️ **Speaks your language:** the add-on's interface is in English or Spanish, following Firefox.
- 🕶️ **Works in private windows** once you allow it (see below).

## How it works

```
 video ──audio──▶ add-on ──▶ engine (your PC, GPU) ──text──▶ add-on ──▶ captions over the video
```

There are two parts:

| Part | What it does |
|---|---|
| **Engine** (`engine/`) | Separates the voices from music and effects ([MDX-Net](https://github.com/Anjok07/ultimatevocalremovergui) `Kim_Vocal_2`), runs Whisper `large-v3-turbo` on the GPU. Firefox starts it on demand through [native messaging](https://developer.mozilla.org/docs/Mozilla/Add-ons/WebExtensions/Native_messaging): no network port, no token, and only this add-on can talk to it. |
| **Add-on** (`extension/`) | The button, the settings and the overlay on top of the video. It hands the engine the sound of the captioned video only. Videos that don't allow that (DRM, like Netflix, or served from another site without permission) fall back to Firefox's audio: then captions pause while another tab is playing sound. |

## Requirements

- Windows 11, 64-bit (Windows 10 may work but hasn't been tested).
- An NVIDIA graphics card with a recent driver (tested on an RTX 5070 Ti). About 2 GB of VRAM
  while captions are on.
- Firefox 142 or newer.
- About 5 GB of disk space (8 GB with the optional full model).

## Install

### 1. Install the engine (once)

1. Download this repository: **Code → Download ZIP**, then unzip it somewhere permanent, for
   example `Documents\LiveCaptions`. Don't move the folder afterwards (if you do, run the
   installer again).
2. Double-click **`Install.cmd`**.

That's it. The installer:

- installs [uv](https://docs.astral.sh/uv/) with `winget` if you don't have it (it asks first);
- downloads a private copy of Python, the pinned libraries, the Whisper model and the voice separator, checking every
  file against the SHA-256 in [`third-party.json`](third-party.json);
- tells Firefox where the engine is (one registry key under `HKEY_CURRENT_USER`; no admin needed);
- loads the model once, so Windows' security scan happens now and not on your first video.

The first run takes a few minutes and downloads about 3.5 GB. This is the only time the project
uses the internet.

### 2. Install the add-on

Download **[live-captions.xpi](https://github.com/YssfDevOps/LiveCaptionFirefox/releases/latest/download/live-captions.xpi)**
from the [latest release](https://github.com/YssfDevOps/LiveCaptionFirefox/releases/latest) and drag
it onto a Firefox window. It's signed by Mozilla, so Firefox keeps it installed for good.

> Building it yourself? See [Signing your own copy](#signing-your-own-copy).

### 3. Use it

Open a video, click the captions button in the toolbar and switch on **Captions in this tab**, or
just press **Alt+Shift+C**. The first time takes a few seconds while the model loads.

| Toolbar button | Meaning |
|---|---|
| <img src="extension/icons/off-dark.svg" width="20" alt="grey"> | Captions off in this tab (light or dark, following your Firefox theme). |
| <img src="extension/icons/on.svg" width="20" alt="blue"> | Captions on in this tab. |

Captions appear over the video, up to two lines: words still being worked out are dimmed, and turn
white once confirmed. A finished line disappears 4 seconds after it ends. Captions follow the
video in fullscreen, inside embedded players (iframes) and across reloads; if the page has several
videos, they go on the one that's playing. They're on in one tab at a time: switching them on in
another tab moves them there.

To change the shortcut: `about:addons` → gear icon → **Manage Extension Shortcuts**.

<details>
<summary><b>Private windows</b></summary>

Firefox doesn't run add-ons in private windows unless you say so. Open `about:addons`, click
**Live Captions**, and set **Run in Private Windows** to **Allow**. Captions in a private window
behave exactly the same: nothing is stored either way.
</details>

## The popup

The screen at the top tells you what's going on, and the settings below apply at once (no save
button). They're stored only in this Firefox profile.

| Setting | What it does |
|---|---|
| **Video language** | *Detect* chooses English or Spanish after ~2 s of speech. Picking one by hand avoids mistakes in short lines. |
| **Speed or accuracy** | *Fast* shows text sooner, *Accurate* waits longer before showing it. *Fast* and *Balanced* rewrite each line with a more careful pass as it closes, so their final text is as good as *Accurate*'s. *Balanced* is the default. |
| **Text size** | The line on the popup's screen previews the size as you drag. |
| **Position** | *Bottom* or *Top* of the video. |
| **Model** | *Turbo (recommended)*. *Full* (`large-v3`) is slower; install it first with `scripts\setup.ps1 -LargeV3`. |

What the screen can say:

| Status | Meaning |
|---|---|
| **Captions off** / **On in another tab** | Nothing running here. |
| **Starting the engine** → **Loading the model** | Normal start; a few seconds. |
| **Listening to this video** | Working, hearing only this video. |
| **Listening to Firefox** | This video doesn't let the add-on hear it, so the engine hears all of Firefox. Captions pause while another tab plays sound. |
| **Listening to the whole system** | Working, but Windows won't isolate Firefox, so other apps' sounds get transcribed too. |
| Text on an orange-red bar | A problem: see [Troubleshooting](#troubleshooting). |

## Speed

In long stretches of speech, a line is closed as soon as a sentence ends, so text moves on without
waiting for a pause.

On an RTX 5070 Ti with the Turbo model ([details](docs/latencia.md)):

| Preset | First text | Text confirmed (median) |
|---|---|---|
| Fast | ~0.8 s | ~0.7 s after each word |
| Balanced | ~0.9–1.0 s | ~0.9–1.1 s |
| Accurate | ~1.2–1.3 s | ~1.5 s |

With loud music, background voices and explosions, *Fast* made the fewest mistakes of the three
in our tests: each line is rewritten with a careful pass as it closes, and lines that repeat an
earlier one or loop on themselves are dropped. Words and lines Whisper itself is unsure of are
never shown: with background voices it otherwise "hears" phrases nobody said.

When music drowns the dialogue, the voices are first separated from the soundtrack: in our
loud-music test that halved the mistakes (from 96 % to 46 % of words wrong) without changing
anything in quieter scenes. Speech buried far under the music still comes out patchy.

## Privacy and security

- **Audio** exists only in the engine's memory, for a few seconds. It's never written to disk or
  sent anywhere. The captions aren't either.
- **No network:** the engine opens no sockets at all; it talks to Firefox through a pipe.
  Firefox only lets *this* add-on start it.
- **The add-on** requests access to all sites only so it can draw on whatever video you choose. It
  injects nothing into a page until you switch captions on in that tab, and it collects no data.
  Caption text is always inserted as plain text, so a malicious page can't use it to run code.
- **Check it yourself:** `scripts\check-privacy.ps1` starts the engine, plays a synthetic voice
  through your speakers (it will be audible) and fails if the engine opens any network connection
  or leaves a file behind.
- **Optional firewall rule** (as administrator): `scripts\firewall.ps1` blocks the engine's
  outbound traffic; `-Remove` deletes the rule.

## Troubleshooting

| The popup says | Do this |
|---|---|
| **Engine not installed** | Run `Install.cmd` (the popup's **How to install the engine** link brings you here). If you moved the folder, run it again. |
| **Restarting the engine** | It crashed and is being restarted. If it keeps happening, run `Install.cmd` again. |
| **Model missing: run Install.cmd** | Run `Install.cmd` (or `scripts\setup.ps1 -LargeV3` if you picked the Full model). |
| **Audio lost: turn captions off and on** | The audio device changed or stopped. Do just that. |
| **Invalid settings** / **Engine error** | Turn captions off and on. If it persists, run `Install.cmd` to repair the engine. |
| **Couldn't load the model on the GPU** | Update the NVIDIA driver, close heavy GPU apps (games), then turn captions off and on. |
| **Can't capture the PC's audio** | Check Windows has an output device enabled (speakers or headphones). |
| **This page doesn't allow captions** | Firefox blocks add-ons on its own pages (`about:`, the add-ons store, PDF viewer). |
| **Listening to the whole system** | Windows won't isolate Firefox's audio. It works, just not isolated. |
| **Listening to Firefox** and captions stop | Another tab is playing sound. Pause it, or mute that tab. |
| Nothing appears while the video plays | Make sure the video isn't muted: the engine transcribes what you can hear. |

## Uninstall

1. Remove the add-on in `about:addons`.
2. Double-click **`Uninstall.cmd`**: it removes the Firefox registration, the private Python, the
   libraries and the models.
3. Delete the folder.

## Publishing a release (maintainers)

Releases are signed and published by GitHub Actions
([`.github/workflows/release.yml`](.github/workflows/release.yml)): pushing a version tag runs the
tests, signs the add-on with Mozilla (unlisted) and attaches `live-captions.xpi` to a new release.

**Once:** in addons.mozilla.org, open
[Manage API Keys](https://addons.mozilla.org/developers/addon/api/key/) and generate credentials.
Then, in this repository on GitHub, go to **Settings → Secrets and variables → Actions → New
repository secret** and add two secrets:

| Name | Value |
|---|---|
| `AMO_JWT_ISSUER` | your *JWT issuer* |
| `AMO_JWT_SECRET` | your *JWT secret* |

**Every release:** raise `version` in [`extension/manifest.json`](extension/manifest.json), commit,
and push a tag with the same number:

```powershell
git tag v0.2.0
git push origin v0.2.0
```

Follow it in the **Actions** tab; signing usually takes a few minutes. If a run fails after
signing, the signed file is still attached to the run as an artifact (Mozilla won't sign the same
version twice).

## Signing your own copy

Release Firefox only installs add-ons signed by Mozilla. *Unlisted* signing is free, automatic
(usually a few minutes), and doesn't publish anything on addons.mozilla.org: you just get back a
signed `.xpi` to share as you like. Mozilla receives the add-on's source code, never audio or
captions.

1. Sign in at [addons.mozilla.org](https://addons.mozilla.org) (a free Mozilla account) and open
   **[Manage API Keys](https://addons.mozilla.org/developers/addon/api/key/)**. Accept the
   developer agreement and click **Generate new credentials**. Keep the *JWT issuer* and
   *JWT secret* to yourself; they work like a password.
2. If you changed anything, raise `version` in [`extension/manifest.json`](extension/manifest.json)
   (Mozilla never signs the same version twice). If you're signing a fork, also change the add-on
   `id` there and in `engine/live_captions.json` (`allowed_extensions`).
3. In PowerShell, from the `extension` folder, type your own keys:

   ```powershell
   npx web-ext@10.9.0 sign --channel unlisted --api-key "YOUR_JWT_ISSUER" --api-secret "YOUR_JWT_SECRET"
   ```

   The signed file lands in `extension\web-ext-artifacts\`. Tests and development files are left
   out by [`web-ext-config.mjs`](extension/web-ext-config.mjs).
4. Drag the `.xpi` onto Firefox. To share it, attach it to a
   [GitHub release](https://docs.github.com/repositories/releasing-projects-on-github/managing-releases-in-a-repository).

## Development

```powershell
# engine tests (silent)
engine\.venv\Scripts\python.exe -m pytest -c engine\pyproject.toml engine\tests
# tests that play a tone through the speakers
engine\.venv\Scripts\python.exe -m pytest -c engine\pyproject.toml engine\tests -m hardware
# add-on: unit tests, then Firefox end to end with a fake engine (screenshots in tests\output\)
cd extension; npm install; node --test; node tests\e2e.mjs
# end to end with the real engine started by Firefox (silent)
node tests\e2e.mjs --real
# latency with synthetic speech generated in memory (silent)
cd ..\engine; .venv\Scripts\python.exe tests\latency.py
```

To try the add-on without signing: `about:debugging#/runtime/this-firefox` → **Load Temporary
Add-on…** → `extension\manifest.json` (Firefox forgets it on restart).

Original design notes (Spanish): [03-live-captions-firefox.md](03-live-captions-firefox.md).

## License

Project code: [Apache-2.0](LICENSE). Whisper models and the Kim_Vocal_2 voice separator: MIT. ONNX Runtime: MIT. NVIDIA CUDA libraries: NVIDIA's
proprietary license; they're downloaded from PyPI onto your machine and never redistributed.
