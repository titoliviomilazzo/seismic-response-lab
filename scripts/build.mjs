import { build } from "esbuild";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const resolve = (path) => new URL(path, root);
const read = (path, encoding) => readFile(resolve(path), encoding);
const result = await build({
  entryPoints: [fileURLToPath(resolve("src/demo.js"))],
  bundle: true, minify: true, legalComments: "inline", write: false,
  format: "iife", target: "es2022",
});
const fonts = [];
const fontsForWeb = [];
await mkdir(resolve("docs/assets/"), { recursive: true });
for (const [weight, suffix] of [[400, "Regular"], [700, "Bold"]]) {
  const name = "IBMPlexSansKR-" + suffix + ".ttf";
  const data = await read("fonts/" + name);
  const face = '@font-face{font-family:"IBM Plex Sans KR";font-style:normal;font-weight:' + weight + ';font-display:swap;src:url(';
  fonts.push(face + 'data:font/ttf;base64,' + data.toString("base64") + ') format("truetype")}');
  fontsForWeb.push(face + 'assets/' + name + ') format("truetype")}');
  await copyFile(resolve("fonts/" + name), resolve("docs/assets/" + name));
}
const notices = await Promise.all([
  read("docs/OFL-IBM-Plex-Sans-KR.txt", "utf8"),
  read("docs/THREE-LICENSE.txt", "utf8"),
]);
const template = await read("src/index.html", "utf8");
const script = result.outputFiles[0].text.replaceAll("</script", "<\\/script");
const offline = template
  .replace("/* INLINE_FONTS */", () => fonts.join("\n"))
  .replace("/* INLINE_SCRIPT */", () => script)
  .replace("</body>", () => "<!--\n" + notices.join("\n\n") + "\n-->\n</body>");
await mkdir(resolve("offline/"), { recursive: true });
await writeFile(resolve("offline/index.html"), offline);

const hash = createHash("sha256").update(script).digest("hex").slice(0, 12);
const entry = "assets/demo-" + hash + ".js";
await writeFile(resolve("docs/" + entry), script);
const online = template
  .replace("/* INLINE_FONTS */", () => fontsForWeb.join("\n"))
  .replace("<script>/* INLINE_SCRIPT */</script>", () => '<script defer src="' + entry + '"></script>');
await writeFile(resolve("docs/index.html"), online);
