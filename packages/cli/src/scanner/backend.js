import fs from 'fs';
import path from 'path';
import parser from '@babel/parser';
import traverseModule from '@babel/traverse';
const traverse = traverseModule.default;

function parseFile(file) {
    const code = fs.readFileSync(file, 'utf-8');
    return parser.parse(code, { sourceType: 'module', plugins: ['jsx', 'typescript'] });
}

/**
 * PASS 1: Build a map of file → mount prefix by scanning all files for:
 * - app.use('/prefix', routerVar)   [Express ESM/CJS]
 * - fastify.register(plugin, { prefix: '/api' })  [Fastify]
 */
function buildMountMap(files) {
    // Build import map per file: varName → resolved absolute path
    const fileImports = {}; // file → { varName: resolvedPath }

    files.forEach(file => {
        fileImports[file] = {};
        try {
            const ast = parseFile(file);
            traverse(ast, {
                // ESM: import agentRoutes from './routes/agents'
                ImportDeclaration(p) {
                    const src = p.node.source.value;
                    if (!src.startsWith('.')) return;
                    const resolved = path.resolve(path.dirname(file), src);
                    p.node.specifiers.forEach(spec => {
                        fileImports[file][spec.local.name] = resolved;
                    });
                },
                // CJS: const agentRoutes = require('./routes/agents')
                VariableDeclarator(p) {
                    const init = p.node.init;
                    if (!init) return;
                    if (init.type === 'CallExpression' && init.callee.name === 'require' &&
                        init.arguments[0]?.type === 'StringLiteral') {
                        const src = init.arguments[0].value;
                        if (!src.startsWith('.')) return;
                        const resolved = path.resolve(path.dirname(file), src);
                        if (p.node.id?.name) fileImports[file][p.node.id.name] = resolved;
                        // Destructured: const { router } = require('./routes')
                        if (p.node.id?.type === 'ObjectPattern') {
                            p.node.id.properties.forEach(prop => {
                                if (prop.value?.name) fileImports[file][prop.value.name] = resolved;
                            });
                        }
                    }
                }
            });
        } catch (e) { }
    });

    // Build mount map: resolvedFile → prefix string
    const mountMap = {};

    files.forEach(file => {
        try {
            const ast = parseFile(file);
            traverse(ast, {
                CallExpression(p) {
                    const callee = p.node.callee;
                    if (callee.type !== 'MemberExpression') return;
                    const args = p.node.arguments;
                    if (args.length < 2) return;
                    const prefix = args[0].type === 'StringLiteral' ? args[0].value : null;
                    if (!prefix) return;

                    // Express: app.use('/path', routerVar) or server.use(...)
                    if (callee.property.name === 'use') {
                        const routerArg = args[1];
                        const varName = routerArg?.type === 'Identifier' ? routerArg.name : null;
                        if (varName && fileImports[file]?.[varName]) {
                            const resolved = fileImports[file][varName];
                            for (const ext of ['', '.js', '/index.js']) {
                                const candidate = resolved + ext;
                                if (fs.existsSync(candidate)) {
                                    const existing = mountMap[candidate] || '';
                                    if (!existing) mountMap[candidate] = prefix;
                                }
                            }
                        }
                    }

                    // Fastify: fastify.register(plugin, { prefix: '/api' })
                    if (callee.property.name === 'register') {
                        const opts = args[1];
                        if (opts?.type === 'ObjectExpression') {
                            const prefixProp = opts.properties.find(p => p.key?.name === 'prefix');
                            const fastifyPrefix = prefixProp?.value?.value;
                            if (fastifyPrefix) {
                                const pluginArg = args[0];
                                // fastify.register(require('./routes'), { prefix: '/api' })
                                if (pluginArg?.type === 'CallExpression' && pluginArg.callee.name === 'require') {
                                    const src = pluginArg.arguments[0]?.value;
                                    if (src?.startsWith('.')) {
                                        const resolved = path.resolve(path.dirname(file), src);
                                        for (const ext of ['', '.js', '/index.js']) {
                                            const candidate = resolved + ext;
                                            if (fs.existsSync(candidate)) {
                                                mountMap[candidate] = (mountMap[candidate] || '') + fastifyPrefix;
                                            }
                                        }
                                    }
                                }
                                // fastify.register(importedPlugin, { prefix: '/api' })
                                if (pluginArg?.type === 'Identifier' && fileImports[file]?.[pluginArg.name]) {
                                    const resolved = fileImports[file][pluginArg.name];
                                    for (const ext of ['', '.js', '/index.js']) {
                                        const candidate = resolved + ext;
                                        if (fs.existsSync(candidate)) {
                                            mountMap[candidate] = (mountMap[candidate] || '') + fastifyPrefix;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            });
        } catch (e) { }
    });

    return mountMap;
}

/**
 * Detect Next.js API routes from file path.
 * /pages/api/users.js → GET /api/users
 * /app/api/users/route.js → GET/POST /api/users
 */
function detectNextJsRoutes(files) {
    const routes = [];
    files.forEach(file => {
        const normalized = file.replace(/\\/g, '/');

        // pages/api/[...] pattern
        const pagesMatch = normalized.match(/\/pages\/api\/(.+)\.(js|ts|jsx|tsx)$/);
        if (pagesMatch) {
            let routePath = '/api/' + pagesMatch[1]
                .replace(/\[\.\.\.(.+)\]/, '*')       // [...slug] → *
                .replace(/\[(.+)\]/, ':$1');           // [id] → :id
            routes.push({ file, method: 'ALL', path: routePath });
        }

        // app/api/[...]/route.js pattern (Next.js 13+)
        const appMatch = normalized.match(/\/app\/api\/(.+)\/route\.(js|ts)$/);
        if (appMatch) {
            let routePath = '/api/' + appMatch[1].replace(/\[(.+)\]/, ':$1');
            // Read the file to determine which HTTP methods it exports
            try {
                const code = fs.readFileSync(file, 'utf-8');
                ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'].forEach(m => {
                    if (code.includes(`export async function ${m}`) || code.includes(`export function ${m}`)) {
                        routes.push({ file, method: m, path: routePath });
                    }
                });
            } catch (e) {
                routes.push({ file, method: 'ALL', path: routePath });
            }
        }
    });
    return routes;
}

export function scanBackend(files, onProgress) {
    const mountMap = buildMountMap(files);
    const routes = [];
    const total = files.length;
    let done = 0;

    // Add Next.js file-based routes first
    const nextRoutes = detectNextJsRoutes(files);
    routes.push(...nextRoutes);

    const HTTP_METHODS = ['get', 'post', 'put', 'delete', 'patch', 'all'];

    files.forEach(file => {
        if (onProgress) onProgress(++done, total);
        const prefix = mountMap[file] || '';

        try {
            const ast = parseFile(file);
            traverse(ast, {
                CallExpression(p) {
                    const callee = p.node.callee;
                    if (callee.type !== 'MemberExpression') return;
                    const propName = callee.property.name;

                    if (!HTTP_METHODS.includes(propName)) return;

                    const objectName = callee.object.name || '';
                    // Accept: router.get, app.get, fastify.get, server.get, apiRouter.post etc.
                    // Reject obvious non-route calls: array.map, str.split, console.log etc.
                    const commonNonRouters = ['console', 'array', 'string', 'object', 'math', 'window', 'document', 'process'];
                    if (commonNonRouters.includes(objectName.toLowerCase())) return;

                    const args = p.node.arguments;
                    if (args.length === 0) return;
                    if (args[0].type !== 'StringLiteral' && args[0].type !== 'TemplateLiteral') return;

                    const localPath = args[0].value || (args[0].quasis?.[0].value.raw) || '';
                    const fullPath = (prefix + localPath).replace(/\/+/g, '/') || '/';

                    routes.push({ file, method: propName.toUpperCase(), path: fullPath });
                }
            });
        } catch (err) { }
    });

    return routes;
}
