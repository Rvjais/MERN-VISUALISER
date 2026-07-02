import fs from 'fs';
import path from 'path';
import parser from '@babel/parser';
import traverseModule from '@babel/traverse';
const traverse = traverseModule.default;

/**
 * Looks like a URL path if it starts with / or http and contains no spaces.
 * Used as a heuristic to identify API calls in any pattern.
 */
function looksLikePath(str) {
    if (!str) return false;
    return (str.startsWith('/') || str.startsWith('http')) && !str.includes(' ');
}

function normalizeUrl(str) {
    if (!str) return str;
    try { if (str.startsWith('http')) return new URL(str).pathname; } catch (e) { }
    return str;
}

function extractTemplatePath(node) {
    const parts = node.quasis.map(q => q.value.raw);
    const joined = parts.join('*');
    const slashIdx = joined.indexOf('/');
    if (slashIdx === -1) return null;
    return joined.slice(slashIdx);
}

function describeUiElement(callPath) {
    const jsxAttr = callPath.findParent(p => p.isJSXAttribute());
    if (jsxAttr && jsxAttr.node.name) {
        const evtName = jsxAttr.node.name.name?.toLowerCase();
        const evtMap = { onclick: '🖱 Button/Click', onchange: '📝 Input/Change', onsubmit: '📋 Form Submit' };
        if (evtMap[evtName]) return evtMap[evtName];
    }
    const jsxEl = callPath.findParent(p => p.isJSXElement());
    if (jsxEl) {
        const name = jsxEl.node.openingElement?.name?.name?.toLowerCase();
        if (name) {
            const tagMap = { button: '🖱 Button', input: '📝 Input', form: '📋 Form', img: '🖼 Image', select: '📋 Dropdown', a: '🔗 Link', table: '📊 Table' };
            if (tagMap[name]) return tagMap[name];
        }
    }
    const effect = callPath.findParent(p => p.isCallExpression() && p.node.callee.name === 'useEffect');
    if (effect) return '⚡ useEffect Loader';
    return null;
}

function findComponentName(callPath, file) {
    const parent = callPath.findParent(p =>
        p.isFunctionDeclaration() || p.isVariableDeclarator() || p.isClassMethod() || p.isArrowFunctionExpression()
    );
    if (!parent) return path.basename(file, path.extname(file));
    if (parent.isFunctionDeclaration() && parent.node.id) return parent.node.id.name;
    if (parent.isVariableDeclarator() && parent.node.id) return parent.node.id.name;
    if (parent.isClassMethod() && parent.node.key) return parent.node.key.name;
    if (parent.isArrowFunctionExpression()) {
        const varDecl = parent.findParent(p => p.isVariableDeclarator());
        if (varDecl && varDecl.node.id) return varDecl.node.id.name;
    }
    return path.basename(file, path.extname(file));
}

/**
 * PASS 1: Build a global registry of all HTTP client instances across all files.
 * Detects: axios.create(), new Axios(), got.extend() etc.
 * Returns a Set of variable names that are HTTP clients.
 */
function buildGlobalAxiosRegistry(files) {
    const registry = new Set(['axios', 'fetch', 'got', 'superagent', 'ky', 'request']);

    files.forEach(file => {
        try {
            const code = fs.readFileSync(file, 'utf-8');
            const ast = parser.parse(code, { sourceType: 'module', plugins: ['jsx', 'typescript'] });
            traverse(ast, {
                VariableDeclarator(p) {
                    const init = p.node.init;
                    if (!init || !p.node.id?.name) return;
                    // const api = axios.create(...)
                    if (init.type === 'CallExpression' && init.callee.type === 'MemberExpression') {
                        const obj = init.callee.object.name;
                        const prop = init.callee.property.name;
                        if (['create', 'extend', 'instance'].includes(prop) && registry.has(obj)) {
                            registry.add(p.node.id.name);
                        }
                    }
                },
                // Handle: export default and module.exports for cross-file tracking
                ExportDefaultDeclaration(p) {
                    const decl = p.node.declaration;
                    if (decl?.type === 'Identifier' && registry.has(decl.name)) {
                        // Mark this file exports an http client as default
                        registry.add(`${file}:default`);
                    }
                }
            });
        } catch (e) { }
    });

    return registry;
}

export function scanFrontend(files, onProgress) {
    const apiCalls = [];
    const HTTP_METHODS = ['get', 'post', 'put', 'delete', 'patch', 'request'];
    const total = files.length;
    let done = 0;

    // Build the global registry first
    const axiosRegistry = buildGlobalAxiosRegistry(files);

    files.forEach(file => {
        if (onProgress) onProgress(++done, total);
        try {
            const code = fs.readFileSync(file, 'utf-8');
            const ast = parser.parse(code, { sourceType: 'module', plugins: ['jsx', 'typescript'] });

            // Build file-local import map to detect cross-file http clients  
            const localImports = new Set();
            traverse(ast, {
                ImportDeclaration(p) {
                    const src = p.node.source.value;
                    const resolvedBase = path.resolve(path.dirname(file), src);
                    // Check if any specifier comes from an axios instance file
                    p.node.specifiers.forEach(spec => {
                        const varName = spec.local.name;
                        // The imported name is in the global registry
                        if (axiosRegistry.has(varName)) {
                            localImports.add(varName);
                        }
                        // The file being imported has a default export that is an http client
                        if (axiosRegistry.has(`${resolvedBase}:default`) ||
                            axiosRegistry.has(`${resolvedBase}.js:default`)) {
                            localImports.add(varName);
                        }
                    });
                },
                VariableDeclarator(p) {
                    const init = p.node.init;
                    if (!init || !p.node.id?.name) return;
                    if (init.type === 'CallExpression' && init.callee.type === 'MemberExpression') {
                        if (axiosRegistry.has(init.callee.object.name) &&
                            ['create', 'extend', 'instance'].includes(init.callee.property.name)) {
                            localImports.add(p.node.id.name);
                        }
                    }
                }
            });

            // Add base known names
            ['axios', 'fetch', 'api', 'apiClient', 'httpClient', 'client', 'http', 'instance', 'request'].forEach(n => localImports.add(n));

            traverse(ast, {
                CallExpression(callPath) {
                    const callee = callPath.node.callee;
                    let isApiCall = false;
                    let method = 'GET';
                    let rawPath = null;

                    // Pattern 1: standalone fetch('/path', ...)
                    if (callee.type === 'Identifier' && callee.name === 'fetch') {
                        isApiCall = true;
                        const args = callPath.node.arguments;
                        if (args[0]?.type === 'StringLiteral') rawPath = normalizeUrl(args[0].value);
                        else if (args[0]?.type === 'TemplateLiteral') rawPath = extractTemplatePath(args[0]);
                        if (args[1]?.type === 'ObjectExpression') {
                            const mp = args[1].properties.find(p => p.key?.name === 'method' || p.key?.value === 'method');
                            if (mp?.value?.value) method = mp.value.value.toUpperCase();
                        }
                    }

                    // Pattern 2: anyKnownClient.get('/path') — UNIVERSAL HEURISTIC
                    if (callee.type === 'MemberExpression') {
                        const objName = callee.object.name;
                        const propName = callee.property.name;

                        const isHttpMethod = HTTP_METHODS.includes(propName);
                        // Accept call if: object is in local imports OR is any var + method is an http method + arg is a path
                        if (isHttpMethod && (localImports.has(objName) || objName)) {
                            const args = callPath.node.arguments;
                            if (args.length === 0) return;

                            let candidatePath = null;
                            if (args[0]?.type === 'StringLiteral') candidatePath = normalizeUrl(args[0].value);
                            else if (args[0]?.type === 'TemplateLiteral') candidatePath = extractTemplatePath(args[0]);
                            else if (args[0]?.type === 'BinaryExpression') {
                                const r = args[0].right;
                                if (r?.type === 'StringLiteral') candidatePath = r.value;
                            }

                            // Only register if it actually looks like a URL path
                            // This avoids false positives from array.map(), string.split() etc.
                            if (candidatePath && looksLikePath(candidatePath)) {
                                isApiCall = true;
                                method = propName.toUpperCase();
                                rawPath = candidatePath;
                            }
                        }
                    }

                    if (!isApiCall || !rawPath) return;

                    const componentName = findComponentName(callPath, file);
                    const uiElement = describeUiElement(callPath);

                    apiCalls.push({
                        file,
                        method,
                        path: rawPath,
                        componentName,
                        uiElement: uiElement || `⚙ ${componentName}`
                    });
                }
            });
        } catch (err) { }
    });

    return apiCalls;
}
