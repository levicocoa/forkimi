import { createHash } from 'node:crypto';
import ts from 'typescript';
import { transformWithEsbuild } from 'vite';

// Reversible copy deterrence only. Anything a browser executes remains public.
// Parse literals so regexes, templates with substitutions and directives keep
// their original semantics. Keep global bindings for existing HTML handlers.
export function encodeLiterals(code) {
  const tree = ts.createSourceFile('runtime.js', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (tree.parseDiagnostics.length) throw new Error('Cannot parse production runtime');
  const replacements = [];
  function visit(node) {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
        !ts.isExpressionStatement(node.parent) && !ts.isTaggedTemplateExpression(node.parent)) {
      let value = '"';
      for (let i = 0; i < node.text.length; i++) {
        const n = node.text.charCodeAt(i);
        value += n < 256 ? '\\x' + n.toString(16).padStart(2, '0') : '\\u' + n.toString(16).padStart(4, '0');
      }
      replacements.push([node.getStart(tree), node.end, value + '"']);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  for (const [start, end, value] of replacements.reverse()) code = code.slice(0, start) + value + code.slice(end);
  return code;
}

export async function protectHtml(html, emit) {
  const tags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  let output = '', cursor = 0, index = 0;
  for (const tag of tags) {
    const [whole, attributes, original] = tag;
    output += html.slice(cursor, tag.index);
    cursor = tag.index + whole.length;
    const type = attributes.match(/\btype\s*=\s*["']([^"']*)["']/i)?.[1].toLowerCase();
    if (/\bsrc\s*=/i.test(attributes) || !original.trim() ||
        (type && !['module', 'text/javascript', 'application/javascript'].includes(type))) {
      output += whole;
      continue;
    }
    const result = await transformWithEsbuild(original, 'runtime.js', {
      loader: 'js', target: 'es2022', minify: true, sourcemap: false,
      legalComments: 'eof', charset: 'utf8', treeShaking: false,
    });
    const code = encodeLiterals(result.code);
    const hash = createHash('sha256').update(code).digest('hex').slice(0, 12);
    const fileName = 'assets/kip-' + index++ + '-' + hash + '.js';
    emit(fileName, code);
    output += '<script' + attributes + ' src="./' + fileName + '"></script>';
  }
  return output + html.slice(cursor);
}

export function productionBuild() {
  return {
    name: 'kip-production-build',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        for (const asset of Object.values(bundle)) {
          if (asset.type === 'asset' && asset.fileName.endsWith('.html')) {
            asset.source = await protectHtml(String(asset.source), (fileName, source) => {
              this.emitFile({ type: 'asset', fileName, source });
            });
          }
        }
        if (Object.keys(bundle).some(name => name.endsWith('.map'))) {
          throw new Error('Production source maps must stay disabled');
        }
      },
    },
  };
}
