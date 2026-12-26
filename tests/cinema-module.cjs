const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');

// Execute the real TypeScript in Node, supplying only its imported dependencies.
module.exports = function cinemaModule(name, imports, globals = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', 'cinema', name), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  }}).outputText;
  const exports = {};
  new Function('exports', 'require', ...Object.keys(globals), code)(
    exports, id => imports[id], ...Object.values(globals));
  return exports;
};
