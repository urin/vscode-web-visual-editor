// Whether the element is in the source, which the extension gives a code range to.
// Scripts of the page may insert elements that are not in the source.
const isSourceElement = el => el.hasAttribute('data-wve-code-start');

class WebVisualEditor {
  codeEdits = [];
  eventFromEditor = false;
  operation = '';
  keyboard = {
    // Combined state
    arrow: false,
    // Single key
    Shift: false,
    Control: false,
    ArrowLeft: false,
    ArrowRight: false,
    ArrowUp: false,
    ArrowDown: false,
  };
  // NOTE `clientX`/`clientY` are viewport coordinates, as are rectangles from `rectOf()`,
  // while `selectorX`/`selectorY` are coordinates in which the selector is positioned,
  // which scroll with the content
  mouse = {
    start: {
      clientX: 0,
      clientY: 0,
      selectorX: 0,
      selectorY: 0,
    },
    current: {
      clientX: 0,
      clientY: 0,
    }
  };
  toolbar = null;
  zoom = null;
  linkCode = null;
  userElements = Array.from(document.querySelectorAll('body *, body')).filter(isSourceElement);
  selector = null;
  movables = [];
  selected = new Set();
  movers = new Set();
  // Distance in pixels the mouse moves within while clicking
  dragThreshold = 3;
  dragged = false;
  moversBeforeEdit = null;
  htmlParser = null;
  wheelDelta = 0;
  lastWheelTime = 0;

  constructor() {
    const state = JSON.parse(sessionStorage.getItem(wve.codeId) ?? '{}');
    this.zoom = state.zoom ?? '1';
    this.linkCode = state.linkCode ?? true;
  }

  initMovables() {
    this.userElements.forEach(el => this.registerMovableIfApplicable(el));
  }
  registerMovableIfApplicable(el) {
    const styles = el.computedStyleMap();
    const position = styles.get('position').value;
    if (position === 'static' || position === 'sticky') { return; }
    const props = {
      left: styles.get('left'), right: styles.get('right'),
      top: styles.get('top'), bottom: styles.get('bottom')
    };
    // Ignore if both left & right, top & bottom are specified
    if ((props.left.value !== 'auto' && props.right.value !== 'auto')
      || (props.top.value !== 'auto' && props.bottom.value !== 'auto')) {
      return;
    }
    // Default to left, top if not specified
    const propX = props.left.value !== 'auto' ? 'left' : props.right.value !== 'auto' ? 'right' : 'left';
    const propY = props.top.value !== 'auto' ? 'top' : props.bottom.value !== 'auto' ? 'bottom' : 'top';
    const x = props[propX];
    const y = props[propY];
    // Ignore units except for px
    if ((x.value !== 'auto' && x.unit !== 'px') || (y.value !== 'auto' && y.unit !== 'px')) {
      return;
    }
    el.setAttribute('wve-movable', '');
    el.setAttribute('draggable', 'false');
    el.dataset.wvePropX = propX;
    el.dataset.wvePropY = propY;
    this.movables.push(el);
  }
  initSelector() {
    this.selector = document.createElement('div');
    this.selector.id = 'wve-selector';
    this.selector.style.display = 'none';
    document.body.appendChild(this.selector);
  }
  initToolbar() {
    const fragment = new DocumentFragment();
    this.toolbar = document.createElement('div');
    this.toolbar.id = 'wve-toolbar';
    fragment.appendChild(this.toolbar);
    const controls = {
      toolbarLinkCode: 'wve-link-code',
      toolbarRefresh: 'wve-refresh',
      toolbarZoomValue: 'wve-zoom-value',
      toolbarZoomIn: 'wve-zoom-in',
      toolbarZoomOut: 'wve-zoom-out',
      toolbarGroupAlign: 'wve-group-align',
    };
    let toolbarHtml = (`
      <fieldset>
        <label class="wve-button" title="Link selections with editor">
          <input id="${controls.toolbarLinkCode}" type="checkbox">
        </label>
        <button id="${controls.toolbarRefresh}" type="button" class="wve-button">refresh</button>
        <button id="${controls.toolbarZoomIn}" type="button" class="wve-button">zoom_in</button>
        <span id="${controls.toolbarZoomValue}">100%</span>
        <button id="${controls.toolbarZoomOut}" type="button" class="wve-button">zoom_out</button>
      </fieldset>
    `);
    if (wve.config.enableMovingElements) {
      toolbarHtml += `
        <fieldset id="${controls.toolbarGroupAlign}" disabled>
          <button type="button" class="wve-button" id="align-horizontal-left">align_horizontal_left</button>
          <button type="button" class="wve-button" id="align-horizontal-center">align_horizontal_center</button>
          <button type="button" class="wve-button" id="align-horizontal-right">align_horizontal_right</button>
          <button type="button" class="wve-button" id="align-vertical-top">align_vertical_top</button>
          <button type="button" class="wve-button" id="align-vertical-center">align_vertical_center</button>
          <button type="button" class="wve-button" id="align-vertical-bottom">align_vertical_bottom</button>
          <button type="button" class="wve-button" id="align-horizontal-justify">align_justify_space_even</button>
          <button type="button" class="wve-button" id="align-vertical-justify">align_space_even</button>
        </fieldset>`;
    }
    this.toolbar.innerHTML = toolbarHtml;
    Object.entries(controls).forEach(([key, id]) => {
      this[key] = fragment.getElementById(id);
    });
    this.toolbarLinkCode.addEventListener('change', event => {
      this.linkCode = event.target.checked;
      this.saveState();
    });
    this.toolbarZoomIn.addEventListener('click', event => { this.updateZoom(1); });
    this.toolbarZoomOut.addEventListener('click', event => { this.updateZoom(-1); });
    this.toolbarRefresh.addEventListener('click', event => {
      vscode.postMessage({ type: 'refresh' });
    });
    if (wve.config.enableMovingElements) {
      this.toolbarGroupAlign.addEventListener('click', this.onClickGroupAlign);
    }
    document.body.appendChild(fragment);
  }

  shortNameOf(el) {
    return (
      el.tagName.toLowerCase() + (el.id ? '#' + el.id : '')
      + Array.from(el.classList).map(c => `.${c}`).join('')
    );
  }
  updateMousePosition(position, event) {
    position.clientX = event.clientX;
    position.clientY = event.clientY;
  }
  // Bounding rectangle of an element in the zoomed body, in viewport coordinates
  // NOTE With the legacy CSS zoom, which the WebView of VS Code still uses on Chromium 148
  // (where `currentCSSZoom` is not available), getBoundingClientRect() returns viewport
  // coordinates divided by the zoom. With the standardized one, it returns them as is.
  rectOf(el) {
    const rect = el.getBoundingClientRect();
    if ('currentCSSZoom' in el) { return rect; }
    const zoom = +this.zoom;
    return new DOMRect(rect.x * zoom, rect.y * zoom, rect.width * zoom, rect.height * zoom);
  }
  // Convert viewport coordinates into coordinates in which the selector is positioned
  // NOTE Measure by actually placing the selector, and measure each time since both the
  // viewport and the body can be scrolled.
  selectorPositionOf(clientX, clientY) {
    Object.assign(this.selector.style, {
      display: 'block', left: '0px', top: '0px', width: '100px', height: '100px'
    });
    const gauge = this.rectOf(this.selector);
    return {
      x: (clientX - gauge.left) / (gauge.width / 100),
      y: (clientY - gauge.top) / (gauge.height / 100)
    };
  }
  isPointIn(rect, x, y) {
    return rect.left <= x && x <= rect.right && rect.top <= y && y <= rect.bottom;
  }
  // Move an element by (dx, dy) in CSS pixels of the zoomed body
  // NOTE Round the result since the computed value of a zoomed element can be fractional
  // (e.g. 57.000003814697266 for 57px).
  moveElement(el, dx, dy) {
    if (dx === 0 && dy === 0) { return; }
    const styles = el.computedStyleMap();
    if (dx !== 0) {
      const propX = el.dataset.wvePropX;
      const valueX = styles.get(propX).value;
      const x = valueX === 'auto' ? 0 : valueX;
      el.style[propX] = Math.round(x + (propX === 'left' ? dx : -dx)) + 'px';
    }
    if (dy !== 0) {
      const propY = el.dataset.wvePropY;
      const valueY = styles.get(propY).value;
      const y = valueY === 'auto' ? 0 : valueY;
      el.style[propY] = Math.round(y + (propY === 'top' ? dy : -dy)) + 'px';
    }
  }
  // Nearest movable element of the clicked one, so that clicking a part of a movable
  // element (e.g. a shape in a positioned SVG) selects the whole of it
  selectableOf(el, container = document.body) {
    el = el.closest('[data-wve-code-start]') ?? el;
    if (!wve.config.enableMovingElements) { return el; }
    for (let current = el; current && current !== container; current = current.parentElement) {
      if (current.hasAttribute('wve-movable')) { return current; }
    }
    return el;
  }
  // Element to select by clicking a part of the selected element at the position, which is
  // inside it, or null if there is no such element
  // NOTE Descendants of selected elements do not receive pointer events (see style.css)
  selectableInside(selected, clientX, clientY) {
    if (!this.selected.has(selected)) { return null; }
    selected.removeAttribute('wve-selected');
    const hit = document.elementFromPoint(clientX, clientY);
    selected.setAttribute('wve-selected', '');
    if (!hit || hit === selected || !selected.contains(hit)) { return null; }
    return this.selectableOf(hit, selected);
  }

  saveState() {
    const state = Object.fromEntries(
      ['zoom', 'linkCode'].map(key => [key, this[key]])
    );
    sessionStorage.setItem(wve.codeId, JSON.stringify(state));
    vscode.postMessage({ type: 'state', data: state });
  }

  updateZoom(sign) {
    const steps = ['0.5', '0.67', '0.8', '0.9', '1', '1.1', '1.25', '1.5', '2'];
    if (sign) {
      const next = steps[steps.indexOf(this.zoom) + sign];
      if (next === undefined) { return; }
      this.zoom = next;
      this.saveState();
    }
    document.documentElement.style.setProperty('--wve-zoom', this.zoom);
    this.toolbarZoomValue.textContent = (
      this.zoom.replace(/^0/, ' ').replace('.', '').padEnd(3, '0') + '%'
    );
    const stepIndex = steps.indexOf(this.zoom);
    if (stepIndex < 0) { return; }
    this.toolbarZoomOut.disabled = stepIndex === 0;
    this.toolbarZoomIn.disabled = stepIndex === steps.length - 1;
  }

  updateLinkCode() {
    this.toolbarLinkCode.checked = this.linkCode;
  }

  // Emit code edit event to extension
  emitCodeEdits() {
    if (this.codeEdits.length === 0) { return; }
    const data = this.codeEdits.map(edit => {
      const element = edit.element;
      return {
        element: this.shortNameOf(element),
        codeRange: {
          start: +element.dataset.wveCodeStart,
          end: +element.dataset.wveCodeEnd
        },
        operations: edit.operations
      };
    });
    vscode.postMessage({ type: 'edit', data });
    this.codeEdits = [];
    if (wve.config.enableMovingElements) {
      this.moversBeforeEdit.clear();
    }
  }

  emitSelectionChange() {
    if (this.linkCode) {
      vscode.postMessage({
        type: 'select',
        data: Array.from(this.selected).map(el => {
          return {
            codeRange: {
              start: el.dataset.wveCodeStart,
              end: el.dataset.wveCodeEnd
            }
          };
        })
      });
    }
  }

  // Select element
  select(element) {
    if (this.selected.has(element)) { return; }
    if (this.selected.values().some(s => s.contains(element) || element.contains(s))) {
      return;
    }
    if (this.codeEdits.some(edit => (
      edit.element !== element && (edit.element.contains(element) || element.contains(edit.element))
    ))) {
      return;
    }
    this.selected.add(element);
    element.setAttribute('wve-selected', '');
    if (wve.config.enableMovingElements) {
      if (element.hasAttribute('wve-movable')) {
        this.movers.add(element);
      }
      this.updateAlignButtons();
    }
    if (!this.eventFromEditor) { this.emitSelectionChange(); }
  }
  // Deselect element
  deselect(element = null) {
    if (!element) {
      this.selected.values().forEach(el => { this.deselect(el); });
      return;
    }
    if (!this.selected.has(element)) { return; }
    if (this.codeEdits.some(edit => (
      edit.element !== element && (edit.element.contains(element) || element.contains(edit.element))
    ))) {
      return;
    }
    this.selected.delete(element);
    element.removeAttribute('wve-selected');
    if (wve.config.enableMovingElements) {
      this.movers.delete(element);
      this.updateAlignButtons();
    }
    if (!this.eventFromEditor) { this.emitSelectionChange(); }
  }
  // Select the elements at the positions selected in the editor
  selectByEditor(positions) {
    const selecting = positions.reduce((collected, position) => {
      const found = this.userElements.findLast(element => {
        const [start, end] = [+element.dataset.wveCodeStart, +element.dataset.wveCodeEnd];
        return start <= position.start && position.end <= end;
      });
      if (found) { collected.push(found); }
      return collected;
    }, []);
    if (selecting.length === 0) { return; }
    this.eventFromEditor = true;
    this.deselect();
    selecting.forEach(el => this.select(el));
    this.eventFromEditor = false;
  }
  // Enable the align buttons that work for the number of the selected movable elements
  updateAlignButtons() {
    this.toolbarGroupAlign.disabled = this.movers.size < 2;
    this.toolbarGroupAlign.querySelectorAll('[id$=-justify]').forEach(button => {
      button.disabled = this.movers.size < 3;
    });
  }
  // Deselect if the element is selected, otherwise select it
  toggleSelection(el) {
    if (this.selected.has(el)) {
      this.deselect(el);
    } else {
      this.select(el);
    }
  }
  beginStyleEdit() {
    if (wve.config.enableMovingElements) {
      this.moversBeforeEdit = new Map(this.movers.values().map(el => [el, el.cloneNode(true)]));
    }
  }
  // Position properties set to a moved element, so that the extension rewrites only them in
  // the source rather than the whole style attribute, which the browser serializes in its way
  movedPropertiesOf(el) {
    const before = this.moversBeforeEdit.get(el).style;
    return Object.fromEntries(
      [el.dataset.wvePropX, el.dataset.wvePropY]
        .filter(prop => el.style[prop] && el.style[prop] !== before[prop])
        .map(prop => [prop, el.style[prop]])
    );
  }
  finishStyleEdit(type) {
    if (!wve.config.enableMovingElements) { return; }
    this.movers.forEach(element => {
      const style = element.getAttribute('style');
      if (style === this.moversBeforeEdit.get(element).getAttribute('style')) { return; }
      const operation = { type, properties: this.movedPropertiesOf(element) };
      const updated = this.codeEdits.some(edit => {
        if (edit.element === element) {
          // NOTE The extension applies only the last operation, so it carries the earlier ones
          operation.properties = { ...edit.operations.at(-1).properties, ...operation.properties };
          edit.operations.push(operation);
          return true;
        }
      });
      if (!updated) {
        this.codeEdits.push({ element, operations: [operation] });
      }
    });
  }

  // Event handlers
  // NOTE Define as arrow functions so that `this` is correctly referenced

  // Shift code positions of every tracked element affected by an edit that started
  // at `editStart`, excluding elements whose positions were already set to fresh
  // values (e.g. a just-replaced subtree)
  shiftCodePositions(editStart, offsetDelta, exclude = null) {
    this.userElements.forEach(el => {
      if (exclude && exclude.has(el)) { return; }
      const start = +el.dataset.wveCodeStart;
      const end = +el.dataset.wveCodeEnd;
      if (!Number.isNaN(start) && start > editStart) { el.dataset.wveCodeStart = start + offsetDelta; }
      if (!Number.isNaN(end) && end > editStart) { el.dataset.wveCodeEnd = end + offsetDelta; }
    });
  }
  // Apply a patch from the extension for a single content change
  applyPatch(data) {
    if (data.mode === 'text') {
      this.applyTextPatch(data);
    } else {
      this.applyElementPatch(data);
    }
  }
  // Update text children in place, without touching the containing element
  applyTextPatch({ targetStart, textChildren, editStart, offsetDelta }) {
    const target = document.querySelector(`[data-wve-code-start="${targetStart}"]`);
    if (!target) {
      vscode.postMessage({ type: 'refresh' });
      return;
    }
    const desired = new Map(textChildren.map(({ index, text }) => [index, text]));
    for (let i = target.childNodes.length - 1; i >= 0; i--) {
      const node = target.childNodes[i];
      if (node.nodeType === Node.TEXT_NODE && !desired.has(i)) {
        node.remove();
      }
    }
    [...desired.entries()].sort(([a], [b]) => a - b).forEach(([index, value]) => {
      const node = target.childNodes[index];
      if (node?.nodeType === Node.TEXT_NODE) {
        node.data = value;
      } else {
        target.insertBefore(document.createTextNode(value), node ?? null);
      }
    });
    this.shiftCodePositions(editStart, offsetDelta);
  }
  // Update the code ranges of elements after an edit. Each change has the range of an element
  // before the edit (`from`) and the one after it (`start` and `end`).
  applyCodeRanges(changes) {
    // Find all elements first, since a new range may equal the old range of another element
    const targets = changes.map(({ from }) => document.querySelectorAll(
      `[data-wve-code-start="${from.start}"][data-wve-code-end="${from.end}"]`
    ));
    changes.forEach(({ start, end }, i) => {
      targets[i].forEach(el => {
        el.dataset.wveCodeStart = start;
        el.dataset.wveCodeEnd = end;
      });
    });
  }
  // Replace the element at targetStart with new HTML from a single-element source edit
  applyElementPatch({ targetStart, html, editStart, offsetDelta }) {
    const target = document.querySelector(`[data-wve-code-start="${targetStart}"]`);
    const startIndex = target ? this.userElements.indexOf(target) : -1;
    if (startIndex === -1) {
      vscode.postMessage({ type: 'refresh' });
      return;
    }
    const stale = [target, ...target.querySelectorAll('*')];
    const staleSet = new Set(stale);
    stale.forEach(el => {
      this.selected.delete(el);
      if (wve.config.enableMovingElements) { this.movers.delete(el); }
    });
    if (wve.config.enableMovingElements) {
      this.movables = this.movables.filter(el => !staleSet.has(el));
      this.updateAlignButtons();
    }
    const wrapper = document.createElement('div');
    wrapper.innerHTML = html;
    const replacement = wrapper.firstElementChild;
    target.replaceWith(replacement);
    const newElements = [replacement, ...replacement.querySelectorAll('*')].filter(isSourceElement);
    this.userElements.splice(startIndex, stale.filter(isSourceElement).length, ...newElements);
    this.shiftCodePositions(editStart, offsetDelta, new Set(newElements));
    if (wve.config.enableMovingElements) {
      newElements.forEach(el => this.registerMovableIfApplicable(el));
    }
  }

  // Draw a rectangle of the selection area
  drawSelector = () => {
    if (this.operation !== 'selecting') { return; }
    requestAnimationFrame(this.drawSelector);
    const start = { x: this.mouse.start.selectorX, y: this.mouse.start.selectorY };
    const current = this.selectorPositionOf(this.mouse.current.clientX, this.mouse.current.clientY);
    const selector = this.selector;
    selector.style.width = Math.abs(current.x - start.x) + 'px';
    selector.style.height = Math.abs(current.y - start.y) + 'px';
    selector.style.left = Math.min(start.x, current.x) + 'px';
    selector.style.top = Math.min(start.y, current.y) + 'px';
    selector.style.display = 'block';
  };

  // Keyboard events
  setStateKeyboardPress(key) {
    this.keyboard[key] = true;
  }
  setStateKeyboardRelease(key) {
    this.keyboard[key] = false;
  }
  updateKeyboardCombinedState() {
    const kbd = this.keyboard;
    kbd.arrow = kbd.ArrowUp !== kbd.ArrowDown || kbd.ArrowLeft !== kbd.ArrowRight;
  }
  onKeyDown = event => {
    const kbd = this.keyboard;
    const prev = { ...kbd };
    if (event.ctrlKey && ['+', '=', '-'].includes(event.key)) {
      this.updateZoom(event.key === '-' ? -1 : 1);
      event.preventDefault();
      return;
    }
    switch (event.key) {
      case 'Escape':
        this.deselect();
        this.emitCodeEdits();
        break;
      case 'Shift':
      case 'Control':
      case 'ArrowUp':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'ArrowRight':
        this.setStateKeyboardPress(event.key);
        break;
    }
    this.updateKeyboardCombinedState();
    if (!prev.Control && kbd.Control) {
      document.body.classList.add('wve-adding-selection');
    }
    if (wve.config.enableMovingElements) {
      if (this.operation === '') {
        if (!kbd.arrow || this.movers.size === 0) { return; }
        if (!prev.arrow) { this.beginStyleEdit(); }
        const dx = kbd.ArrowRight ? 1 : kbd.ArrowLeft ? -1 : 0;
        const dy = kbd.ArrowDown ? 1 : kbd.ArrowUp ? -1 : 0;
        this.movers.forEach(el => { this.moveElement(el, dx, dy); });
        // Disable scroll
        event.preventDefault();
      }
    }
  };

  onKeyUp = event => {
    const prev = { ...this.keyboard };
    switch (event.key) {
      case 'Shift':
      case 'Control':
      case 'ArrowUp':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'ArrowRight':
        this.setStateKeyboardRelease(event.key);
        break;
    }
    this.updateKeyboardCombinedState();
    if (prev.Control && !this.keyboard.Control) {
      document.body.classList.remove('wve-adding-selection');
    }
    if (wve.config.enableMovingElements && prev.arrow && !this.keyboard.arrow) {
      this.finishStyleEdit('move');
      this.emitCodeEdits();
    }
    if (event.key === 'Delete' && this.selected.size > 0) {
      vscode.postMessage({
        type: 'delete',
        data: Array.from(this.selected).map(el => {
          return {
            codeRange: {
              start: +el.dataset.wveCodeStart,
              end: +el.dataset.wveCodeEnd
            }
          };
        })
      });
    }
  };

  onMouseDown = event => {
    if (this.toolbar.contains(event.target)) { return; }
    this.updateMousePosition(this.mouse.start, event);
    this.updateMousePosition(this.mouse.current, event);
    this.dragged = false;
    // Determine whether to select or edit the element based on the click position
    const atMovers = this.movers.values().some(el => this.isPointIn(
      this.rectOf(el), event.clientX, event.clientY
    ));
    if (atMovers) {
      this.operation = 'moving';
      this.beginStyleEdit();
    } else {
      this.operation = 'selecting';
      const position = this.selectorPositionOf(event.clientX, event.clientY);
      this.mouse.start.selectorX = position.x;
      this.mouse.start.selectorY = position.y;
      if (!event.ctrlKey) { this.deselect(); }
    }
    // Process at the start of selection
    if (this.operation === 'selecting') {
      this.drawSelector();
    }
    document.addEventListener('mouseup', this.onMouseUp, { once: true });
    document.addEventListener('pointermove', this.onPointerMove);
  };

  onPointerMove = event => {
    this.updateMousePosition(this.mouse.current, event);
    // NOTE Keep being a drag even if the mouse comes back near the start
    this.dragged ||= this.isBeyondDragThreshold();
    if (this.operation !== 'moving') { return; }
    // Move by the total distance from the start rather than accumulating each movement,
    // so that rounding errors in zoomed coordinates do not build up
    let dx = Math.round((this.mouse.current.clientX - this.mouse.start.clientX) / +this.zoom);
    let dy = Math.round((this.mouse.current.clientY - this.mouse.start.clientY) / +this.zoom);
    if (this.keyboard.Shift) {
      if (Math.abs(dx) > Math.abs(dy)) { dy = 0; } else { dx = 0; }
    }
    this.movers.forEach(el => {
      const before = this.moversBeforeEdit.get(el);
      [el.dataset.wvePropX, el.dataset.wvePropY].forEach(prop => {
        el.style[prop] = before.style[prop];
      });
      this.moveElement(el, dx, dy);
    });
  };

  isMouseMoved() {
    return this.mouse.start.clientX !== this.mouse.current.clientX
      || this.mouse.start.clientY !== this.mouse.current.clientY;
  }
  // Whether the mouse has moved far enough from the start to be a drag rather than a click
  isBeyondDragThreshold() {
    return Math.max(
      Math.abs(this.mouse.current.clientX - this.mouse.start.clientX),
      Math.abs(this.mouse.current.clientY - this.mouse.start.clientY)
    ) > this.dragThreshold;
  }

  // Restore the style of the moved elements
  restoreMovers() {
    this.movers.forEach(el => {
      const before = this.moversBeforeEdit.get(el);
      if (before.hasAttribute('style')) {
        el.setAttribute('style', before.getAttribute('style'));
      } else {
        el.removeAttribute('style');
      }
    });
  }

  // Restore the moved elements and ask the extension to insert their copies at the moved position
  emitDuplicates() {
    const data = [];
    this.movers.forEach(el => {
      const style = el.getAttribute('style');
      if (style === this.moversBeforeEdit.get(el).getAttribute('style')) { return; }
      data.push({
        codeRange: { start: +el.dataset.wveCodeStart, end: +el.dataset.wveCodeEnd },
        properties: this.movedPropertiesOf(el)
      });
    });
    this.restoreMovers();
    if (data.length > 0) {
      vscode.postMessage({ type: 'duplicate', data });
    }
  }

  onMouseUp = event => {
    document.removeEventListener('pointermove', this.onPointerMove);
    if (this.operation === 'selecting') {
      if (this.isMouseMoved()) {
        const selectorRect = this.rectOf(this.selector);
        const targets = this.userElements.filter(el => {
          const rect = this.rectOf(el);
          return el !== document.body && !(
            selectorRect.right < rect.left ||
            rect.right < selectorRect.left ||
            selectorRect.bottom < rect.top ||
            rect.bottom < selectorRect.top
          ) && !(
            rect.left <= selectorRect.left &&
            selectorRect.right <= rect.right &&
            rect.top <= selectorRect.top &&
            selectorRect.bottom <= rect.bottom
          );
        });
        if (event.ctrlKey) {
          targets.forEach(el => this.toggleSelection(el));
        } else {
          targets.forEach(el => this.select(el));
        }
      } else if (event.target !== document.body) {
        if (event.ctrlKey) {
          this.toggleSelection(this.selectableOf(event.target));
        } else {
          this.select(this.selectableOf(event.target));
        }
      }
      this.selector.style.display = 'none';
    } else if (!this.dragged) {
      // Clicking on the selected elements
      this.restoreMovers();
      if (event.ctrlKey) {
        if (event.target !== document.body) {
          this.toggleSelection(this.selectableOf(event.target));
        }
      } else {
        // Clicking again selects the element inside the clicked one
        const inside = this.selectableInside(event.target, event.clientX, event.clientY);
        if (inside) {
          this.deselect();
          this.select(inside);
        }
      }
    } else if (!this.isBeyondDragThreshold()) {
      // Dropping back near the start cancels the drag
      this.restoreMovers();
    } else if (event.ctrlKey) {
      // Dropping with Control copies the elements instead of moving them, as in file managers
      // NOTE Refer to the event rather than `this.keyboard` since keydown is not received
      // when Control is pressed before the WebView gets focus
      this.emitDuplicates();
    } else {
      this.finishStyleEdit('move');
    }
    this.operation = '';
    this.emitCodeEdits();
  };

  onWheel = event => {
    if (!event.ctrlKey) { return; }
    event.preventDefault();
    if (event.timeStamp - this.lastWheelTime > 100 || Math.sign(event.deltaY) !== Math.sign(this.wheelDelta)) {
      this.wheelDelta = 0;
    }
    this.lastWheelTime = event.timeStamp;
    this.wheelDelta += event.deltaY;
    if (Math.abs(event.deltaY) < 100 && Math.abs(this.wheelDelta) < 50) { return; }
    this.updateZoom(this.wheelDelta < 0 ? 1 : -1);
    this.wheelDelta = 0;
  };

  onCopyAndCut = event => {
    vscode.postMessage({
      type: event.type,
      data: Array.from(this.selected).map(el => {
        return {
          codeRange: {
            start: +el.dataset.wveCodeStart,
            end: +el.dataset.wveCodeEnd
          }
        };
      })
    });
  };
  onPaste = async event => {
    if (!this.htmlParser) { this.htmlParser = new DOMParser(); }
    // NOTE Wait next focus due to fail to read clipboard in case pasted by context menu.
    if (!document.hasFocus()) {
      await new Promise(resolve => {
        window.addEventListener('focus', resolve, { once: true });
      });
    }
    const isHtml = this.htmlParser.parseFromString(
      await navigator.clipboard.readText(), 'text/html'
    ).body.firstElementChild !== null;
    const dest = Array.from(this.selected).at(-1) ?? document.body;
    vscode.postMessage({
      type: 'paste',
      data: {
        isHtml,
        codeRange: {
          start: +dest.dataset.wveCodeStart,
          end: +dest.dataset.wveCodeEnd
        }
      }
    });
  };

  onClickGroupAlign = event => {
    const [direction, alignTo] = event.target.id.split('-').slice(1);
    if (this.operation !== '' || this.movers.size < 2
      || (alignTo === 'justify' && this.movers.size < 3)) {
      return;
    }
    this.beginStyleEdit();
    const movers = Array.from(this.movers);
    // NOTE Bounding rectangles are in viewport pixels, so convert their distances
    // into CSS pixels of the zoomed body
    const zoom = +this.zoom;
    if (alignTo === 'justify') {
      const [elementStart, elementEnd] = movers.reduce(([start, end], curr) => {
        const rectStart = this.rectOf(start);
        const rectEnd = this.rectOf(end);
        const rectCurr = this.rectOf(curr);
        if (direction === 'horizontal') {
          if (rectCurr.left < rectStart.left) { start = curr; }
          if (rectEnd.right < rectCurr.right) { end = curr; }
        } else {
          if (rectCurr.top < rectStart.top) { start = curr; }
          if (rectEnd.bottom < rectCurr.bottom) { end = curr; }
        }
        return [start, end];
      }, movers.slice(0, 2));
      const targets = movers.filter(
        el => el !== elementStart && el !== elementEnd
      ).sort((a, b) => {
        const prop = direction === 'horizontal' ? 'left' : 'top';
        return this.rectOf(a)[prop] - this.rectOf(b)[prop];
      });
      const startEdge = this.rectOf(elementStart)[direction === 'horizontal' ? 'right' : 'bottom'];
      const gap = (
        this.rectOf(elementEnd)[direction === 'horizontal' ? 'left' : 'top']
        - this.rectOf(elementStart)[direction === 'horizontal' ? 'right' : 'bottom']
        - targets.reduce((total, el) => {
          const rect = this.rectOf(el);
          return total + (direction === 'horizontal' ? rect.width : rect.height);
        }, 0)
      ) / (targets.length + 1);
      let currentPosition = startEdge + gap;
      targets.forEach(el => {
        const rect = this.rectOf(el);
        if (direction === 'horizontal') {
          this.moveElement(el, (currentPosition - rect.left) / zoom, 0);
          currentPosition += rect.width + gap;
        } else {
          this.moveElement(el, 0, (currentPosition - rect.top) / zoom);
          currentPosition += rect.height + gap;
        }
      });
    } else {
      const anchors = movers.map(el => {
        const rect = this.rectOf(el);
        if (alignTo === 'center') {
          if (direction === 'vertical') {
            return (rect.top + rect.bottom) / 2;
          } else {
            return (rect.left + rect.right) / 2;
          }
        } else {
          return rect[alignTo];
        }
      });
      const destination = (alignTo === 'center' ? anchors[0]
        : Math[{ left: 'min', right: 'max', top: 'min', bottom: 'max' }[alignTo]](...anchors)
      );
      movers.forEach((el, index) => {
        const dx = direction === 'vertical' ? 0 : (destination - anchors[index]) / zoom;
        const dy = direction === 'horizontal' ? 0 : (destination - anchors[index]) / zoom;
        this.moveElement(el, dx, dy);
      });
    }
    this.finishStyleEdit('move');
    this.emitCodeEdits();
  };
};

const vscode = acquireVsCodeApi();

// Initial display
document.addEventListener('DOMContentLoaded', async () => {
  const app = new WebVisualEditor();
  // Remove Visual Studio Code default styles
  document.getElementById('_defaultStyles')?.remove();
  // Incorporate styles into the user-layer
  // NOTE Implement here rather than Extension Host due to JSDOM's lack of @layer support
  document.querySelectorAll('style:not(#wve-user-css-imports, #wve-layer-order)').forEach(el => {
    el.textContent = `\n@layer user-style {\n${el.textContent}\n}`;
  });
  if (wve.config.enableMovingElements) {
    app.initMovables();
  }
  app.initSelector();
  app.initToolbar();
  app.updateZoom();
  app.updateLinkCode();
  document.addEventListener('mousedown', app.onMouseDown);
  document.addEventListener('keydown', app.onKeyDown);
  document.addEventListener('keyup', app.onKeyUp);
  document.addEventListener('wheel', app.onWheel, { passive: false });
  document.addEventListener('copy', app.onCopyAndCut);
  document.addEventListener('cut', app.onCopyAndCut);
  document.addEventListener('paste', app.onPaste);
  // Message from extension host
  window.addEventListener('message', ({ data: { type, data } }) => {
    switch (type) {
      case 'state':
        Object.assign(app, data);
        app.updateZoom();
        app.updateLinkCode();
        break;
      case 'codeRanges':
        app.applyCodeRanges(data);
        break;
      case 'patch':
        app.applyPatch(data);
        break;
      case 'select':
        if (!app.linkCode) { return; }
        app.selectByEditor(data);
        break;
    }
  });
});
