# Study Orbit Chat Companion

The optional extension opens Gemini or ChatGPT in your browser profile.
It uses your normal sign-in and needs no API key. Both the reader and the
extension must come from this version of Study Orbit.

## Firefox on Linux

1. Open `about:debugging#/runtime/this-firefox`.
2. Choose **Load Temporary Add-on** and select `GeminiCompanion/manifest.json`
   in the project folder. This development install lasts until Firefox restarts.
3. Allow the extension to run on the local Study Orbit site,
   `gemini.google.com` and `chatgpt.com` if prompted. Reload Study Orbit.

To keep the chat window above your PDF, try the window title bar menu or
**Alt+F3** on KDE Plasma and choose **Keep Above Others**. On GNOME try
**Alt+Space → Always on Top**. Availability depends on your window manager.

## Safari on macOS

Update the project first. In Safari's developer settings, use **Add Temporary
Extension** if available and select the updated **GeminiCompanion** folder.
Allow access to the reader, Gemini and ChatGPT, then reload the sites.

This repository includes Web Extension source. To build a local Safari app,
install Xcode, open Terminal in the project folder and run

```sh
xcrun safari-web-extension-converter "$PWD/GeminiCompanion" --macos-only
```

Open the generated project in Xcode. Select your signing team for the app and
extension targets, then build and run the macOS app. In **Safari → Settings →
Extensions**, enable the extension and allow access to the Study Orbit site and
both chat sites. Reload Study Orbit. For local testing, see
[Apple’s Safari Web Extension documentation](https://developer.apple.com/documentation/safariservices/safari-web-extensions).
There is no signed Safari release in this repository.

Use the green window button to tile Safari windows side by side. If Safari
opens a tab, use **Window → Move Tab to New Window** first. A regular web
extension cannot force a Safari window to stay above every other window.

## Ask about a slide

1. Start Study Orbit normally on port 5173. Open **Slides**, optionally select
   a passage, then choose **Ask AI** and select **Gemini** or **ChatGPT**.
2. Check the text and question. For an image or PDF, download the file first.
3. Choose **Fill Gemini draft** or **Fill ChatGPT draft**. With **Open chat in a small window** selected,
   the extension tries to reuse its window for that chat. Clear the checkbox to
   start in a new tab. The browser may forget the window when the extension
   goes idle.
4. Review the draft, attach any files, and press **Send** in the chat. If the
   editor is occupied, finish the previous message before trying again.

**Privacy.** Filling the draft makes the prompt available to the selected site
immediately, even before you press Send. The extension keeps no prompt history,
reads no clipboard contents and uploads no files. The browser grants site
access by hostname. The reader integration checks for port 5173 on
`127.0.0.1` or `localhost` and only responds to a user click. Only use it
with a trusted Study Orbit instance.

If Fill opens setup, enable version 1.1.0 or later on the local reader and chosen
chat site. Reload both pages. Filling a draft preserves your clipboard.
