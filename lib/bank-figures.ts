import { bankAssetKey } from './storage/keys.ts';

/**
 * Replace the transcription's `![](asset:figN)` placeholders with real images.
 *
 * A placeholder with no asset is dropped rather than left as visible markup; the
 * `bankAssetKey` check means only a content-addressed bank asset can ever be
 * linked, whatever the stored text says.
 */
/** CSS pixels per 200-DPI crop pixel: the figure at its printed size. */
const PRINT_SCALE = 96 / 200;

export function withFigures(
  bodyMd: string,
  assets: Array<{ placeholder: string; asset: { sha256: string; width: number | null; height: number | null } }>,
): string {
  const byName = new Map(assets.map((row) => [row.placeholder, row.asset]));
  return bodyMd.replace(/!\[[^\]]*\]\(asset:([a-z0-9_-]+)\)/gi, (_match, name: string) => {
    const asset = byName.get(name);
    const key = asset ? bankAssetKey(asset.sha256) : null;
    if (!asset || !key) return '';
    // Figures are cropped at 200 DPI. Laid out at their pixel size they came
    // out about twice as big as on the printed page (a sphere-in-a-cube
    // diagram filled the whole screen in Text view, half that on the scan), so
    // size them as printed: CSS pixels are 96 to the inch. `max-width: 100%`
    // in globals.css still keeps a wide one inside the column.
    const size = asset.width && asset.height
      ? ` width="${Math.round(asset.width * PRINT_SCALE)}" height="${Math.round(asset.height * PRINT_SCALE)}"`
      : '';
    return `<img src="/${key}" alt="Figure"${size} loading="lazy" class="question-figure paper-ground">`;
  });
}
