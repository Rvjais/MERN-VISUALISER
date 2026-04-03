import fs from 'fs';
import parser from '@babel/parser';
import traverseModule from '@babel/traverse';
const traverse = traverseModule.default;

export function scanDatabase(files) {
    const models = [];

    files.forEach(file => {
        try {
            const code = fs.readFileSync(file, 'utf-8');
            const ast = parser.parse(code, {
                sourceType: 'module',
                plugins: ['jsx', 'typescript']
            });

            let fileSchema = null;

            function parseNodeValue(node) {
                if (!node) return 'Unknown';
                if (node.type === 'StringLiteral') return `"${node.value}"`;
                if (node.type === 'NumericLiteral') return node.value;
                if (node.type === 'BooleanLiteral') return node.value;
                if (node.type === 'Identifier') return node.name;
                if (node.type === 'ObjectExpression') {
                    const obj = {};
                    node.properties.forEach(prop => {
                        if (prop.key && (prop.key.name || prop.key.value)) {
                            const keyName = prop.key.name || prop.key.value;
                            obj[keyName] = parseNodeValue(prop.value);
                        }
                    });
                    return obj;
                }
                if (node.type === 'ArrayExpression') {
                    return node.elements.length > 0 ? [parseNodeValue(node.elements[0])] : [];
                }
                return 'Type';
            }

            traverse(ast, {
                NewExpression(path) {
                    const callee = path.node.callee;
                    if (callee.type === 'MemberExpression' && callee.object.name === 'mongoose' && callee.property.name === 'Schema') {
                        if (path.node.arguments.length > 0) {
                            fileSchema = parseNodeValue(path.node.arguments[0]);
                        }
                    }
                },
                CallExpression(path) {
                    const callee = path.node.callee;
                    if (callee.type === 'MemberExpression' && callee.object.name === 'mongoose' && callee.property.name === 'model') {
                        const args = path.node.arguments;
                        if (args.length >= 1 && args[0].type === 'StringLiteral') {
                            models.push({
                                file,
                                modelName: args[0].value,
                                schema: fileSchema || 'Schema Not Found Inline'
                            });
                        }
                    }
                }
            });
        } catch (err) {
            // Ignore
        }
    });

    return models;
}
