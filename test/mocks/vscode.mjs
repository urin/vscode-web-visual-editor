// Minimal stand-in for the `vscode` module, enough to drive VisualEditorProvider in tests.
// Tests control and inspect it through `mock`.

export const mock = {
  applyEditResult: true,
  appliedEdits: [],
  warnings: [],
  reset() {
    this.applyEditResult = true;
    this.appliedEdits = [];
    this.warnings = [];
  }
};

const event = () => () => ({ dispose() { } });

export class Position {
  constructor(line, character) {
    this.line = line;
    this.character = character;
  }
}

export class Range {
  constructor(start, end) {
    this.start = start;
    this.end = end;
  }
}

export class Selection extends Range { }

export class WorkspaceEdit {
  operations = [];
  replace(uri, range, text) { this.operations.push({ type: 'replace', uri, range, text }); }
  insert(uri, position, text) { this.operations.push({ type: 'insert', uri, position, text }); }
  delete(uri, range) { this.operations.push({ type: 'delete', uri, range }); }
}

export const EndOfLine = { LF: 1, CRLF: 2 };
export const TextEditorRevealType = { InCenter: 2 };
export const TextEditorSelectionChangeKind = { Keyboard: 1, Mouse: 2, Command: 3 };

export const Uri = {
  joinPath: (uri, ...segments) => ({ ...uri, path: [uri.path, ...segments].join('/') })
};

export const workspace = {
  getConfiguration: () => ({ get: () => undefined }),
  getWorkspaceFolder: () => undefined,
  applyEdit: async edit => {
    mock.appliedEdits.push(edit);
    return mock.applyEditResult;
  },
  onDidSaveTextDocument: event(),
  onDidChangeTextDocument: event()
};

export const window = {
  visibleTextEditors: [],
  onDidChangeVisibleTextEditors: event(),
  onDidChangeTextEditorSelection: event(),
  showWarningMessage: async message => { mock.warnings.push(message); }
};

export const commands = { executeCommand: async () => undefined };
export const env = { clipboard: { readText: async () => '', writeText: async () => { } } };

// Text document of `text` whose offsets map to positions line by line
export function textDocument(text, fileName = '/work/index.html') {
  const lineStarts = [0, ...[...text.matchAll(/\n/g)].map(match => match.index + 1)];
  return {
    uri: { scheme: 'file', path: fileName, toString: () => `file://${fileName}` },
    fileName,
    eol: EndOfLine.LF,
    getText: () => text,
    positionAt(offset) {
      const line = lineStarts.findLastIndex(start => start <= offset);
      return new Position(line, offset - lineStarts[line]);
    },
    offsetAt: position => lineStarts[position.line] + position.character,
    lineAt: line => ({ text: text.slice(lineStarts[line], (lineStarts[line + 1] ?? text.length + 1) - 1) })
  };
}
