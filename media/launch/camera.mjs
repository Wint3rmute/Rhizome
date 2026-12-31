import { writeFile } from "node:fs/promises";
import path from "node:path";

// Both SVGs draw the same model. Keep the mapping to CSS pixels independent
// of the device scale used for a draft or full-resolution capture.
export async function saveCamera(svg, directory) {
  const camera = await svg.evaluate((element) => {
    const { a, e, f } = element.getScreenCTM();
    return { scale: a, x: e, y: f };
  });
  await writeFile(path.join(directory, "camera.json"), JSON.stringify(camera));
}
