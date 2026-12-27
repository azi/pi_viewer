// Minimal stand-ins for the TUI components used by message renderers.
export class Text {
  constructor(public text: string, public px = 0, public py = 0) {}
}
export class Box {
  children: unknown[] = [];
  constructor(public px = 0, public py = 0, public bg?: (t: string) => string) {}
  addChild(c: unknown) {
    this.children.push(c);
  }
}
