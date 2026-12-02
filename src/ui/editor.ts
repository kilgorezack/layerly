import { basicSetup } from "codemirror";
import { json, jsonParseLinter } from "@codemirror/lang-json";
import { Compartment, EditorState, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { linter } from "@codemirror/lint";
import { tags as t } from "@lezer/highlight";

const setHighlight = StateEffect.define<{ from: number; to: number } | null>();

const featureLine = Decoration.line({ class: "cm-feature-hl" });
const featureStart = Decoration.line({ class: "cm-feature-hl cm-feature-hl-start" });

/** Highlights the lines of the feature selected on the map. */
const highlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects) {
      if (e.is(setHighlight)) {
        if (!e.value) return Decoration.none;
        const doc = tr.state.doc;
        const first = doc.lineAt(e.value.from).number;
        const last = doc.lineAt(Math.min(e.value.to, doc.length)).number;
        const ranges = [];
        // Cap decorated lines; the start marker and scroll position matter most.
        for (let n = first; n <= Math.min(last, first + 5000); n++) {
          ranges.push((n === first ? featureStart : featureLine).range(doc.line(n).from));
        }
        return Decoration.set(ranges);
      }
    }
    return tr.docChanged ? Decoration.none : deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const highlightStyle = HighlightStyle.define([
  { tag: t.propertyName, color: "var(--code-key)" },
  { tag: t.string, color: "var(--code-string)" },
  { tag: t.number, color: "var(--code-number)" },
  { tag: [t.bool, t.null], color: "var(--code-keyword)", fontWeight: "500" },
  { tag: [t.brace, t.squareBracket, t.separator, t.punctuation], color: "var(--code-punct)" },
]);

const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "12.5px", backgroundColor: "var(--code-bg)", color: "var(--ink)" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.6" },
  ".cm-content": { caretColor: "var(--accent)", padding: "10px 0 40vh" },
  ".cm-gutters": {
    backgroundColor: "var(--code-bg)",
    color: "var(--muted-2)",
    border: "none",
    paddingRight: "4px",
  },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--ink)" },
  ".cm-activeLine": { backgroundColor: "var(--code-active)" },
  "&.cm-focused .cm-cursor": { borderLeftColor: "var(--accent)", borderLeftWidth: "2px" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: "var(--code-selection) !important",
  },
  ".cm-foldPlaceholder": {
    background: "var(--chip)",
    border: "1px solid var(--line)",
    color: "var(--muted)",
    padding: "0 6px",
    borderRadius: "4px",
  },
  ".cm-tooltip": {
    background: "var(--panel)",
    border: "1px solid var(--line)",
    color: "var(--ink)",
    borderRadius: "6px",
  },
  "&.cm-focused": { outline: "none" },
});

export interface EditorOptions {
  onChange: (text: string) => void;
}

export class JsonEditor {
  readonly view: EditorView;
  private readOnly = new Compartment();
  private lint = new Compartment();
  private suppress = false;

  constructor(parent: HTMLElement, opts: EditorOptions) {
    this.view = new EditorView({
      parent,
      state: EditorState.create({
        doc: "",
        extensions: [
          basicSetup,
          json(),
          this.lint.of(this.linterExt(true)),
          syntaxHighlighting(highlightStyle),
          theme,
          highlightField,
          this.readOnly.of([]),
          EditorView.contentAttributes.of({ "aria-label": "GeoJSON editor", spellcheck: "false" }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !this.suppress) opts.onChange(u.state.doc.toString());
          }),
        ],
      }),
    });
  }

  private linterExt(on: boolean): Extension {
    return on ? linter(jsonParseLinter(), { delay: 500 }) : [];
  }

  /** Replace the whole document without firing onChange. */
  setText(text: string, { readOnly = false } = {}) {
    this.suppress = true;
    try {
      this.view.dispatch({
        changes: { from: 0, to: this.view.state.doc.length, insert: text },
        effects: [
          this.readOnly.reconfigure(readOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : []),
          this.lint.reconfigure(this.linterExt(!readOnly)),
          setHighlight.of(null),
        ],
        selection: { anchor: 0 },
        scrollIntoView: true,
      });
    } finally {
      this.suppress = false;
    }
    this.view.scrollDOM.scrollTop = 0;
  }

  getText(): string {
    return this.view.state.doc.toString();
  }

  get length() {
    return this.view.state.doc.length;
  }

  highlight(range: { from: number; to: number } | null) {
    const effects: StateEffect<unknown>[] = [setHighlight.of(range)];
    if (range) effects.push(EditorView.scrollIntoView(range.from, { y: "start", yMargin: 24 }));
    this.view.dispatch({ effects });
  }
}
