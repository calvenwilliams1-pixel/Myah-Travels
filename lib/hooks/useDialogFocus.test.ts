// getFocusableElements (pass4-seams R1): the Tab-cycle list for
// Sheet/Modal must include real controls and skip anything a
// keyboard user cannot land on.

import { describe, it, expect } from "vitest";
import { getFocusableElements } from "./useDialogFocus";

function containerWith(html: string): HTMLElement {
  const div = document.createElement("div");
  div.innerHTML = html;
  document.body.appendChild(div);
  return div;
}

describe("getFocusableElements", () => {
  it("includes links, buttons, inputs, selects, textareas and tabindex=0", () => {
    const c = containerWith(`
      <a href="/x">link</a>
      <button type="button">btn</button>
      <input type="text" />
      <select><option>one</option></select>
      <textarea></textarea>
      <div tabindex="0">custom</div>
    `);
    expect(getFocusableElements(c)).toHaveLength(6);
  });

  it("excludes disabled controls and hidden inputs", () => {
    const c = containerWith(`
      <button type="button" disabled>off</button>
      <input type="text" disabled />
      <input type="hidden" />
      <button type="button">on</button>
    `);
    const els = getFocusableElements(c);
    expect(els).toHaveLength(1);
    expect(els[0].textContent).toBe("on");
  });

  it("excludes tabindex=-1 (programmatic-only targets like the panel)", () => {
    const c = containerWith(`
      <div tabindex="-1">panel</div>
      <button type="button">btn</button>
    `);
    const els = getFocusableElements(c);
    expect(els).toHaveLength(1);
    expect(els[0].textContent).toBe("btn");
  });

  it("excludes elements under [hidden], display:none, and aria-hidden", () => {
    const c = containerWith(`
      <div hidden><button type="button">hidden-attr</button></div>
      <button type="button" style="display:none">display-none</button>
      <button type="button" aria-hidden="true">aria-hidden</button>
      <button type="button">visible</button>
    `);
    const els = getFocusableElements(c);
    expect(els).toHaveLength(1);
    expect(els[0].textContent).toBe("visible");
  });

  it("returns DOM order", () => {
    const c = containerWith(`
      <button type="button">first</button>
      <input type="text" />
      <button type="button">last</button>
    `);
    const els = getFocusableElements(c);
    expect(els[0].textContent).toBe("first");
    expect(els[2].textContent).toBe("last");
  });
});
