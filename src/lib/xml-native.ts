import { ConvertError, type ParseXml } from "./types";

export const MALFORMED = "This KML file is malformed and couldn't be parsed";

/**
 * Parse with the browser's native DOMParser. Only available on the main thread
 * (DOMParser is not exposed to Web Workers).
 */
export const parseXmlNative: ParseXml = (text) => {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const err = doc.getElementsByTagName("parsererror")[0];
  if (err) {
    const detail = (err.textContent || "").trim().split("\n")[0];
    throw new ConvertError(`${MALFORMED}${detail ? `: ${detail}` : "."}`);
  }
  return doc;
};
