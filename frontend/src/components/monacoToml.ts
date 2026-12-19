/**
 * Minimal TOML grammar for the file viewer.
 *
 * Monaco ships no TOML tokenizer, so Cargo.toml, pyproject.toml and every other
 * manifest opened as flat grey text. This registers a line-oriented Monarch
 * grammar (TOML is line-oriented apart from its two multi-line string forms)
 * using token names that both default themes already color.
 */
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js';

export const TOML_LANGUAGE_ID = 'toml';

const tomlLanguage: monaco.languages.IMonarchLanguage = {
  defaultToken: '',
  tokenPostfix: '.toml',
  brackets: [
    { open: '[', close: ']', token: 'delimiter' },
    { open: '{', close: '}', token: 'delimiter' }
  ],
  tokenizer: {
    root: [
      // Table headers: [section] and [[array-of-tables]]
      [/^\s*\[\[[^#]*\]\]/, 'type'],
      [/^\s*\[[^#\]]+\]/, 'type'],
      [/#.*$/, 'comment'],
      // Strings must win over comments and keys so a '#' inside a value stays a string.
      [/"""/, { token: 'string', next: '@multilineBasic' }],
      [/'''/, { token: 'string', next: '@multilineLiteral' }],
      [/"/, { token: 'string', next: '@basicString' }],
      [/'/, { token: 'string', next: '@literalString' }],
      // Bare keys, dotted keys.
      [/[A-Za-z0-9_-]+(?=\s*[.=])/, 'variable'],
      // Dates and times come before plain numbers so their parts stay one token.
      [/\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?)?/, 'number'],
      [/[+-]?(?:0x[0-9A-Fa-f_]+|0o[0-7_]+|0b[01_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)/, 'number'],
      [/[+-]?(?:inf|nan)\b/, 'number'],
      [/\b(?:true|false)\b/, 'keyword'],
      [/[=[\]{},]/, 'delimiter'],
      [/\s+/, ''],
      [/[^\s=[\]{},#"'0-9+-]+/, 'variable']
    ],
    basicString: [
      [/[^\\"]+/, 'string'],
      [/\\./, 'string.escape'],
      [/"/, { token: 'string', next: '@pop' }]
    ],
    literalString: [
      [/[^']+/, 'string'],
      [/'/, { token: 'string', next: '@pop' }]
    ],
    multilineBasic: [
      [/[^\\"]+/, 'string'],
      [/\\./, 'string.escape'],
      [/"""/, { token: 'string', next: '@pop' }],
      [/"/, 'string']
    ],
    multilineLiteral: [
      [/[^']+/, 'string'],
      [/'''/, { token: 'string', next: '@pop' }],
      [/'/, 'string']
    ]
  }
};

monaco.languages.register({
  id: TOML_LANGUAGE_ID,
  extensions: ['.toml'],
  aliases: ['TOML', 'toml'],
  mimetypes: ['text/x-toml', 'application/toml']
});

monaco.languages.setMonarchTokensProvider(TOML_LANGUAGE_ID, tomlLanguage);

monaco.languages.setLanguageConfiguration(TOML_LANGUAGE_ID, {
  comments: { lineComment: '#' },
  brackets: [
    ['[', ']'],
    ['{', '}']
  ],
  autoClosingPairs: [
    { open: '[', close: ']' },
    { open: '{', close: '}' },
    { open: '"', close: '"' },
    { open: "'", close: "'" }
  ],
  surroundingPairs: [
    { open: '[', close: ']' },
    { open: '{', close: '}' },
    { open: '"', close: '"' },
    { open: "'", close: "'" }
  ]
});
