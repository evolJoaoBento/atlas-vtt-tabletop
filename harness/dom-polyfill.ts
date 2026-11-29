/** What Obsidian adds to every window and node (`node.win`, `win.createEl()` and friends), for the plain browser the harness runs in. */
const SVG_NS = 'http://www.w3.org/2000/svg';

function apply(element: Element, options?: string | { cls?: string | string[]; text?: string; attr?: Record<string, string> }): void {
  if (typeof options === 'string') element.className = options;
  else if (options) {
    if (options.cls) element.className = Array.isArray(options.cls) ? options.cls.join(' ') : options.cls;
    if (options.text) element.textContent = options.text;
    for (const [name, value] of Object.entries(options.attr ?? {})) element.setAttribute(name, value);
  }
}

const documentOf = function (this: Window | undefined): Document { return (this ?? window).document; };
const target: Record<string, unknown> = {};
target.createEl = function (this: Window, tag: string, options?: never): HTMLElement {
  const made = documentOf.call(this).createElement(tag);
  apply(made, options);
  return made;
};
target.createDiv = function (this: Window, options?: never): HTMLElement {
  const made = documentOf.call(this).createElement('div');
  apply(made, options);
  return made;
};
target.createSpan = function (this: Window, options?: never): HTMLElement {
  const made = documentOf.call(this).createElement('span');
  apply(made, options);
  return made;
};
target.createSvg = function (this: Window, tag: string, options?: never): SVGElement {
  const made = documentOf.call(this).createElementNS(SVG_NS, tag);
  apply(made, options);
  return made as SVGElement;
};
/**
 * Obsidian gives every window, a popout's too, the create helpers, and every node its `win`. A window the harness opens
 * is another realm, so it is handed to this to get the same.
 */
export function equipWindow(win: Window): Window {
  const holder = win as unknown as Record<string, unknown>;
  for (const name of ['createEl', 'createDiv', 'createSpan', 'createSvg']) holder[name] ??= target[name];
  Object.defineProperty((win as unknown as { Node: typeof Node }).Node.prototype, 'win', {
    configurable: true,
    get(this: Node): Window {
      const doc = this.nodeType === Node.DOCUMENT_NODE ? (this as Document) : this.ownerDocument;
      return doc?.defaultView ?? win;
    },
  });
  return win;
}

equipWindow(window);
// Obsidian's own global helper, which `canvasTexture` and others use.
(globalThis as Record<string, unknown>).createEl ??= target.createEl;

const elementProto = HTMLElement.prototype as unknown as Record<string, unknown>;
elementProto.setCssStyles ??= function (this: HTMLElement, styles: Record<string, string>): void {
  Object.assign(this.style, styles);
};
elementProto.setCssProps ??= function (this: HTMLElement, props: Record<string, string>): void {
  for (const [name, value] of Object.entries(props)) this.style.setProperty(name, value);
};

// Obsidian's element helpers: `parent.createDiv({ cls, text, attr })` makes a child and appends it; `addClass`.
for (const [name, tag] of [['createDiv', 'div'], ['createSpan', 'span'], ['createEl', '']] as const) {
  elementProto[name] ??= function (this: HTMLElement, first?: string | object, second?: never): HTMLElement {
    const tagName = name === 'createEl' ? (first as string) : tag;
    const options = (name === 'createEl' ? second : first) as { cls?: string | string[]; text?: string; attr?: Record<string, string> } | undefined;
    const made = this.ownerDocument.createElement(tagName);
    apply(made, options);
    for (const key of ['type', 'placeholder', 'value'] as const) { const value = (options as Record<string, string> | undefined)?.[key]; if (value !== undefined) (made as unknown as Record<string, string>)[key] = value; }
    this.appendChild(made);
    return made;
  };
}
// `parent.createSvg('svg', { attr })`: an SVG child (Atlas 0.21's pin picker draws its glyphs so).
(Element.prototype as unknown as Record<string, unknown>).createSvg ??= function (this: Element, tag: string, options?: never): SVGElement {
  const made = this.ownerDocument.createElementNS(SVG_NS, tag);
  apply(made as never, options);
  this.appendChild(made);
  return made as SVGElement;
};
elementProto.addClass ??= function (this: HTMLElement, ...names: string[]): void { this.classList.add(...names); };
elementProto.removeClass ??= function (this: HTMLElement, ...names: string[]): void { this.classList.remove(...names); };
elementProto.hasClass ??= function (this: HTMLElement, name: string): boolean { return this.classList.contains(name); };
elementProto.empty ??= function (this: HTMLElement): void { this.replaceChildren(); };
elementProto.hide ??= function (this: HTMLElement): void { this.style.display = 'none'; };
elementProto.show ??= function (this: HTMLElement): void { this.style.display = ''; };
// Atlas 0.21's copies use these too.
elementProto.appendText ??= function (this: HTMLElement, text: string): void { this.appendChild(this.ownerDocument.createTextNode(text)); };
elementProto.setText ??= function (this: HTMLElement, text: string): void { this.textContent = text; };
elementProto.toggleClass ??= function (this: HTMLElement, names: string | string[], on: boolean): void { for (const name of [names].flat()) this.classList.toggle(name, on); };
elementProto.detach ??= function (this: HTMLElement): void { this.remove(); };
elementProto.instanceOf ??= function (this: HTMLElement, type: new () => unknown): boolean { return this instanceof type; };

// Obsidian's globals for the window that has the focus.
(globalThis as unknown as { activeDocument: Document; activeWindow: Window }).activeDocument = document;
(globalThis as unknown as { activeDocument: Document; activeWindow: Window }).activeWindow = window;
// Obsidian's `node.doc`: the document a node belongs to.
if (!('doc' in Node.prototype)) Object.defineProperty(Node.prototype, 'doc', { get(this: Node) { return this.ownerDocument ?? document; } });
