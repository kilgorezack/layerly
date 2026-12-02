import { DOMParser as XmlDomParser } from "@xmldom/xmldom";
import { ConvertError, type ParseXml } from "./types";
import { MALFORMED } from "./xml-native";

export { parseXmlNative } from "./xml-native";

/**
 * Parse with @xmldom/xmldom, a spec-following pure-JS DOM. Used inside the
 * conversion Web Worker, where the native DOMParser doesn't exist.
 */
export const parseXmlXmldom: ParseXml = (text) => {
  let fatal: string | null = null;
  const parser = new XmlDomParser({
    onError(level, message) {
      if (level === "fatalError" && !fatal) fatal = message;
    },
  });
  let doc: unknown;
  try {
    doc = parser.parseFromString(text, "text/xml");
  } catch (e) {
    fatal = fatal || (e instanceof Error ? e.message : String(e));
  }
  if (fatal || !doc) {
    const detail = String(fatal || "").split("\n")[0].replace(/^\[xmldom [^\]]*\]\s*/, "");
    throw new ConvertError(`${MALFORMED}${detail ? `: ${detail}` : "."}`);
  }
  return doc as Document;
};
