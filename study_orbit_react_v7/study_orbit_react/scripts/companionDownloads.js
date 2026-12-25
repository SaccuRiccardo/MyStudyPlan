import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";

function archive(safari) {
  const files = {};
  for (const name of ["manifest.json", "reader.js", "background.js", "gemini.js"]) {
    const source = new URL("../../../GeminiCompanion/" + name, import.meta.url);
    files[safari ? "GeminiCompanion/" + name : name] = readFileSync(source);
  }
  if (safari) {
    files["Set up Safari.command"] = [strToU8(
      '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nxcrun safari-web-extension-converter "$PWD/GeminiCompanion" --macos-only\n'
    ), { os: 3, attrs: 0o100755 << 16 }];
  }
  return zipSync(files);
}

export function companionDownloads() {
  const downloads = new Map([
    ["companion/firefox.zip", false],
    ["companion/safari.zip", true],
  ]);
  return {
    name: "companion-downloads",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split("?")[0].slice(1);
        if (!downloads.has(path)) return next();
        response.setHeader("Content-Type", "application/zip");
        response.setHeader("Content-Disposition", 'attachment; filename="GeminiCompanion.zip"');
        response.end(Buffer.from(archive(downloads.get(path))));
      });
    },
    generateBundle() {
      for (const [fileName, safari] of downloads) {
        this.emitFile({ type: "asset", fileName, source: archive(safari) });
      }
    },
  };
}
