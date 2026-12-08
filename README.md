# Nova Office - deploy notes

This folder is the whole website. Drop it into the app-factory repo as `docs/` and switch
GitHub Pages to a branch deploy: Settings -> Pages -> Source: "Deploy from a branch" ->
branch `main`, folder `/docs`. No workflow file is needed for that, so it works with a token
that is not allowed to write `.github/workflows`.

## What is in here

- `index.html` - the app page: the 3D room, the bottom command bar, the chat drawer, the keys
  modal and the files modal.
- `scene.js` - the three.js room (walls, desks, chairs, monitors, lighting, camera angles).
- `charpose.js` - poses the rigged humans into a seated-at-a-keyboard pose by aiming bones.
- `appui.js` - desks are clickable, chat routing, provider calls, files, mic.
- `models/*.glb` - the five rigged characters (Quaternius "Ultimate Modular Men/Women", CC0).

three.js itself is loaded from unpkg (`three@0.187.0`) through the import map in `index.html`.
If the office has to work with no internet at all, vendor `three.module.js` and the addons
into this folder and point the import map at them instead.

## Keys

The keys page writes to `localStorage` on the device only. Nothing is sent anywhere except
straight to the provider from the browser tab. Nothing is committed, and the repo copy of this
folder must never contain a key.

## Provider calls and CORS (measured, not assumed)

Tested from a page like this one, in Chrome:

- Gemini `generativelanguage.googleapis.com` - the browser reached it and got a proper
  `400 API key not valid`. CORS is open, so a real key returns a real answer.
- OpenRouter `openrouter.ai/api/v1` - answered `401 Missing Authentication header`. CORS open.
- xAI `api.x.ai/v1/chat/completions` - answered `400 Incorrect API key provided`. CORS open.

So no proxy is needed for these three as long as the calls stay exactly as they are now.
If a provider ever closes CORS, the fix is a small proxy (Cloudflare Worker free tier,
no card required) and only the URL in `appui.js` changes.

## Model ids

`gemini-2.0-flash`, `grok-2-latest`, and `openai/gpt-4o-mini` (through OpenRouter) are the
defaults in `appui.js`. Check each provider's current model list before shipping; ids move.

## APK

The same files can be wrapped in a WebView project. Unlike the car game template it needs:

- `<uses-permission android:name="android.permission.INTERNET"/>`
- `android:usesCleartextTraffic` is not needed (all endpoints are https), but the WebView must
  have JavaScript and DOM storage enabled, and `WebSettings.setDatabaseEnabled(true)` plus
  `setDomStorageEnabled(true)` so the keys and the files area persist.
- Load `file:///android_asset/index.html` (or serve the assets through a local `WebViewAssetLoader`
  so that `fetch` for the `.glb` files and the provider calls are treated as a normal origin;
  plain `file://` origins block cross-origin fetch on many devices).

Mic inside a WebView: Android's WebView does not implement `webkitSpeechRecognition`, so the
mic button will report "no speech recognition" inside the APK. Making it work needs either a
native `SpeechRecognizer` bridge exposed to JavaScript, or recording audio and sending it to a
speech-to-text endpoint. It also needs the runtime `RECORD_AUDIO` permission and
`WebChromeClient.onPermissionRequest` granted. On the website in Chrome it works as written.

## Data layer, for the bridge to Nova later

`appui.js` keeps every message in `S.log` (localStorage `nova.log`) with `{who, text, at, note}`
and every generated file in `S.files` (`nova.files`). That is the place a future bridge reads
from: one array of labelled turns, one array of artifacts, no provider-specific fields.
