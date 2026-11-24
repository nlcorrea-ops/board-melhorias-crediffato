// Gera dist/worker.js: um arquivo só, sem imports, para colar no painel da Cloudflare.
// Uso: node cloudflare-worker-rotinas/build.mjs
// Cada módulo (rotinas-agenda.js, rotinas-sla.js, demandas-avisos.js) vira uma função isolada, para os nomes internos
// de um não colidirem com os de outro; os imports relativos viram leitura dessas funções.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = new URL('./', import.meta.url);
const read = rel => readFileSync(new URL(rel, here), 'utf8');

const MODULES = [
  { file: '../rotinas-agenda.js', ns: '__agenda' },
  { file: '../rotinas-sla.js', ns: '__sla' },
  { file: '../demandas-avisos.js', ns: '__demandas' },
];
const NS_BY_NAME = { 'rotinas-agenda.js': '__agenda', 'rotinas-sla.js': '__sla', 'demandas-avisos.js': '__demandas' };
const IMPORT_RE = /^import\s*\{([^}]*)\}\s*from\s*['"]\.{1,2}\/(?:\.\.\/)*([\w.-]+)['"];?[ \t]*$/gm;

function rewriteImports(src, file) {
  const out = src.replace(IMPORT_RE, (_, names, mod) => {
    const ns = NS_BY_NAME[mod];
    if (!ns) throw new Error(`${file}: import de módulo desconhecido ${mod}`);
    if (/\bas\b/.test(names)) throw new Error(`${file}: "import ... as" não suportado`);
    const list = names.split(',').map(s => s.trim()).filter(Boolean).join(', ');
    return `const { ${list} } = ${ns};`;
  });
  if (/^\s*import\s/m.test(out)) throw new Error(`${file}: sobrou import que o build não sabe tratar`);
  return out;
}

function wrapModule(src, file, ns) {
  const names = [];
  const body = rewriteImports(src, file).replace(
    /^export\s+((?:async\s+)?function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm,
    (_, kw, name) => { names.push(name); return `${kw} ${name}`; });
  if (/^\s*export\s/m.test(body)) throw new Error(`${file}: sobrou export que o build não sabe tratar`);
  const indented = body.trimEnd().split('\n').map(l => (l ? '  ' + l : l)).join('\n');
  return `// ===== ${file.replace('../', '')} =====\nconst ${ns} = (() => {\n${indented}\n  return { ${names.join(', ')} };\n})();\n`;
}

export function build() {
  const parts = [
    '// ARQUIVO GERADO por cloudflare-worker-rotinas/build.mjs. Não edite aqui: edite worker.js,',
    '// rotinas-agenda.js, rotinas-sla.js ou demandas-avisos.js e rode `node cloudflare-worker-rotinas/build.mjs`.',
    '// É este arquivo que se cola no painel da Cloudflare (Worker crediffato-rotinas).',
    '',
  ];
  for (const m of MODULES) parts.push(wrapModule(read(m.file), m.file, m.ns));
  parts.push('// ===== cloudflare-worker-rotinas/worker.js =====');
  parts.push(rewriteImports(read('./worker.js'), 'worker.js'));
  return parts.join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  mkdirSync(new URL('./dist/', here), { recursive: true });
  writeFileSync(new URL('./dist/worker.js', here), build());
  console.log('dist/worker.js gerado');
}
