import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const read = (path, encoding) => readFile(new URL(path, root), encoding);
const result = await build({
  entryPoints: [fileURLToPath(new URL("src/demo.js", root))],
  bundle: true, minify: true, legalComments: "inline", write: false,
  format: "iife", target: "es2022",
});
const fonts = [];
for (const [weight, suffix] of [[400, "Regular"], [700, "Bold"]]) {
  const data = await read("fonts/IBMPlexSansKR-" + suffix + ".ttf");
  fonts.push('@font-face{font-family:"IBM Plex Sans KR";font-style:normal;font-weight:' + weight + ';font-display:swap;src:url(data:font/ttf;base64,' + data.toString("base64") + ') format("truetype")}');
}
const notices = await Promise.all([
  read("docs/OFL-IBM-Plex-Sans-KR.txt", "utf8"),
  read("docs/THREE-LICENSE.txt", "utf8"),
]);
const template = await read("src/index.html", "utf8");
const script = result.outputFiles[0].text.replaceAll("</script", "<\\/script");
const html = template
  .replace("/* INLINE_FONTS */", () => fonts.join("\n"))
  .replace("/* INLINE_SCRIPT */", () => script)
  .replace("</body>", () => "<!--\n" + notices.join("\n\n") + "\n-->\n</body>");
await writeFile(new URL("docs/index.html", root), html);
