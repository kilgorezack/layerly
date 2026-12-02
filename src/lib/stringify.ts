/**
 * Pretty-print GeoJSON with 2-space indentation, but keep each coordinate
 * position on one line (`[-105.61, 40.25, 4345]`) instead of one number per
 * line. Much easier to read and roughly half the size of JSON.stringify(v, null, 2).
 *
 * Only arrays that contain nothing but numbers are collapsed. The pattern
 * requires a raw newline after `[`, which can never occur inside a JSON
 * string, so string values are never touched.
 */
const NUMBER_ARRAY = /\[\n\s+(-?[\d.eE+-]+(?:,\n\s+-?[\d.eE+-]+)*)\n\s*\]/g;
const SEP = /,\n\s+/g;

export function stringifyGeoJSON(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(NUMBER_ARRAY, (_, inner: string) => `[${inner.replace(SEP, ", ")}]`);
}
