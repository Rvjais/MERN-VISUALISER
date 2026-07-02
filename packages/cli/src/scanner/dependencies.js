import fs from 'fs';
import parser from '@babel/parser';
import traverseModule from '@babel/traverse';
import path from 'path';

const traverse = traverseModule.default;

export function getDependencyGraph(files, onProgress) {
    const graph = {};
    const total = files.length;
    let done = 0;

    files.forEach(file => {
        if (onProgress) onProgress(++done, total);
        graph[file] = [];
        try {
            const code = fs.readFileSync(file, 'utf-8');
            const ast = parser.parse(code, {
                sourceType: 'module',
                plugins: ['jsx', 'typescript']
            });

            traverse(ast, {
                ImportDeclaration(p) {
                    const val = p.node.source.value;
                    if (val && val.startsWith('.')) {
                        graph[file].push(path.resolve(path.dirname(file), val));
                    } else if (val) {
                        graph[file].push(val);
                    }
                },
                CallExpression(p) {
                    const callee = p.node.callee;
                    if (callee.type === 'Identifier' && callee.name === 'require') {
                        const args = p.node.arguments;
                        if (args.length > 0 && args[0].type === 'StringLiteral') {
                            const val = args[0].value;
                            if (val.startsWith('.')) {
                                graph[file].push(path.resolve(path.dirname(file), val));
                            } else {
                                graph[file].push(val);
                            }
                        }
                    }
                }
            });
        } catch (err) { }
    });

    return graph;
}
