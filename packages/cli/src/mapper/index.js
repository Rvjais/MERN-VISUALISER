export function generateGraph(frontendCalls, backendRoutes, databaseModels, depGraph) {
    const nodes = [];
    const edges = [];
    let idCounter = 1;

    const getId = (prefix) => `${prefix}_${idCounter++}`;

    const feNodes = [];
    const beNodes = [];
    const dbNodes = [];
    const externalNodes = [];
    const httpExternalNodes = [];

    const knownNpmExternals = ['stripe', 'aws-sdk', 'sendgrid', '@sendgrid/mail', 'twilio', 'redis', 'nodemailer'];

    const COL = { FE: 0, BE: 450, DB: 900, EXT: 1200 };
    const ROW_GAP = 160;

    function doesImport(fileA, fileB, visited = new Set()) {
        if (!fileA || !fileB) return false;
        if (fileA === fileB) return true;
        if (visited.has(fileA)) return false;
        visited.add(fileA);
        const imports = depGraph[fileA] || [];
        for (const imp of imports) {
            if (fileB === imp || fileB.startsWith(imp)) return true;
            if (doesImport(imp, fileB, visited)) return true;
        }
        return false;
    }

    function getMethodColor(method) {
        switch (method) {
            case 'GET': return '#00ff41';
            case 'POST': return '#00d0ff';
            case 'PUT':
            case 'PATCH': return '#ffae00';
            case 'DELETE': return '#ff003c';
            default: return '#00ff41';
        }
    }

    function getDbColor(dbType) {
        switch (dbType) {
            case 'mongo': return '#00ff41';
            case 'sql': return '#00d0ff';
            case 'postgresql': return '#336791';
            default: return '#b300ff';
        }
    }

    function getDbIcon(dbType) {
        switch (dbType) {
            case 'mongo': return '🍃';
            case 'sql': return '📊';
            case 'postgresql': return '🐘';
            default: return '🗄';
        }
    }

    function getDbLabel(dbType) {
        switch (dbType) {
            case 'mongo': return 'MongoDB';
            case 'sql': return 'SQL';
            case 'postgresql': return 'PostgreSQL';
            default: return 'Database';
        }
    }

    const baseStyle = {
        fontFamily: 'monospace',
        padding: '12px',
        borderRadius: '4px',
        width: '280px',
        wordBreak: 'break-all',
        whiteSpace: 'pre-wrap',
        textAlign: 'left',
        boxSizing: 'border-box',
        fontSize: '11px'
    };

    ['🖥  UI', '⚡  SERVER', '🗄  DATABASE'].forEach((label, i) => {
        nodes.push({
            id: `header_${i}`,
            data: { label },
            position: { x: [COL.FE, COL.BE, COL.DB][i], y: -60 },
            type: 'default',
            draggable: false,
            selectable: false,
            style: { fontFamily: 'monospace', fontWeight: 'bold', fontSize: '13px', background: 'transparent', border: '1px solid #333', color: '#00ff41', padding: '6px 16px', width: '280px', textAlign: 'center', letterSpacing: '0.1em' }
        });
    });

    const foundNpmExternals = new Set();
    Object.keys(depGraph).forEach(file => {
        (depGraph[file] || []).forEach(imp => {
            if (knownNpmExternals.includes(imp)) foundNpmExternals.add(imp);
        });
    });

    foundNpmExternals.forEach(ext => {
        const id = getId('ext');
        externalNodes.push({ id, name: ext });
        nodes.push({
            id,
            data: { label: `📦 Vendor\n${ext}` },
            position: { x: COL.EXT, y: externalNodes.length * ROW_GAP },
            type: 'output',
            style: { ...baseStyle, background: '#110e00', color: '#ffd700', border: '1px dashed #ffd700' }
        });
    });

    databaseModels.forEach(model => {
        const id = getId('db');
        let isUsed = false;
        backendRoutes.forEach(route => { if (doesImport(route.file, model.file)) isUsed = true; });
        const dbType = model.dbType || 'mongo';
        const dbColor = getDbColor(dbType);
        const dbIcon = getDbIcon(dbType);
        const dbLabel = getDbLabel(dbType);

        dbNodes.push({ id, type: 'database', file: model.file, name: model.modelName, isUsed, schema: model.schema, dbType });
        nodes.push({
            id,
            data: {
                label: `${isUsed ? '✅' : '⚠️'} ${dbIcon} ${model.modelName}${isUsed ? '' : '\n(Unused Model)'}\n[${dbLabel}]`,
                schema: model.schema,
                dbType
            },
            position: { x: COL.DB, y: dbNodes.length * ROW_GAP },
            type: 'output',
            style: isUsed
                ? { ...baseStyle, background: '#0a0a0a', color: dbColor, border: `1px solid ${dbColor}` }
                : { ...baseStyle, background: '#1a0000', color: '#ff003c', border: '1px solid #ff003c' }
        });
    });

    backendRoutes.forEach(route => {
        const id = getId('be');
        let calledByFrontend = false;
        frontendCalls.forEach(call => {
            const pm = call.path === route.path || call.path?.endsWith(route.path) || route.path?.endsWith(call.path);
            const mm = call.method === route.method || route.method === 'ALL' || call.method === 'GET';
            if (pm && mm) calledByFrontend = true;
        });

        const baseColor = getMethodColor(route.method);
        beNodes.push({ id, type: 'backend', method: route.method, path: route.path, file: route.file, calledByFrontend });
        nodes.push({
            id,
            data: { label: `[${route.method}] ${route.path}${calledByFrontend ? '' : '\n⚠️ Unused Route'}` },
            position: { x: COL.BE, y: beNodes.length * ROW_GAP },
            type: 'default',
            style: calledByFrontend
                ? { ...baseStyle, background: '#0a0a0a', color: baseColor, border: `1px solid ${baseColor}` }
                : { ...baseStyle, background: '#1a0f00', color: '#ffb000', border: '1px solid #ffb000' }
        });

        dbNodes.forEach(db => {
            if (doesImport(route.file, db.file) || route.file.toLowerCase().includes(db.name.toLowerCase())) {
                edges.push({ id: `e_${id}-${db.id}`, source: id, target: db.id, animated: true, style: { stroke: '#444' }, data: { color: baseColor } });
            }
        });

        externalNodes.forEach(ext => {
            if (doesImport(route.file, ext.name)) {
                edges.push({ id: `e_${id}-${ext.id}`, source: id, target: ext.id, animated: true, style: { stroke: '#888', strokeDasharray: '5,5' }, data: { color: '#ffd700' } });
            }
        });
    });

    const httpExtMap = {};

    function pathMatchesRoute(fePath, beRoute) {
        if (!fePath || !beRoute) return false;
        const normalize = s => s.replace(/\/+$/, '').toLowerCase() || '/';

        const cleanFe = (s) => normalize(s)
            .replace(/\/\*$/, '')
            .replace(/\*/g, '[^/]+');

        const fe = normalize(fePath);
        const be = normalize(beRoute);
        if (fe === be) return true;

        const toRegex = (beStr) => new RegExp('^' +
            beStr.replace(/:[^/]+/g, '[^/]+').replace(/\*/g, '[^/]+') +
            '(/.*)?$');

        const beRegex = toRegex(be);

        const candidates = [
            fe,
            '/api' + fe,
            '/api/v1' + fe,
            fe.replace(/^\/api/, '') || '/',
            fe.replace(/^\/api\/v\d+/, '') || '/',
            cleanFe(fe),
            '/api' + cleanFe(fe),
        ];

        for (const candidate of candidates) {
            if (beRegex.test(candidate)) return true;
            const feSegments = candidate.split('/').filter(Boolean);
            const beSegments = be.split('/').filter(Boolean);
            if (feSegments.length > 0 && beSegments.length > 0 && feSegments[0] === beSegments[0]) {
                if (feSegments.length === beSegments.length) return true;
            }
        }
        return false;
    }

    frontendCalls.forEach(call => {
        const id = getId('fe');
        const baseColor = getMethodColor(call.method);

        const isExternalHttp = call.path && (call.path.startsWith('http://') || call.path.startsWith('https://')) && !call.path.includes('localhost') && !call.path.includes('127.0.0.1');

        if (isExternalHttp) {
            try {
                const domain = new URL(call.path).hostname;
                if (!httpExtMap[domain]) {
                    const extId = getId('httpext');
                    httpExtMap[domain] = extId;
                    httpExternalNodes.push({ id: extId, name: domain });
                    nodes.push({
                        id: extId,
                        data: { label: `🌐 External API\n${domain}` },
                        position: { x: COL.EXT, y: (externalNodes.length + httpExternalNodes.length) * ROW_GAP },
                        type: 'output',
                        style: { ...baseStyle, background: '#001020', color: '#00d4ff', border: '1px dashed #00d4ff' }
                    });
                }
                feNodes.push({ id, type: 'frontend', method: call.method, path: call.path, file: call.file });
                nodes.push({
                    id,
                    data: {
                        label: `${call.uiElement || '📦 Component'}
<${call.componentName || '?'}> → ${call.method} ${domain}`
                    },
                    position: { x: COL.FE, y: feNodes.length * ROW_GAP },
                    type: 'input',
                    style: { ...baseStyle, background: '#0a0a0a', color: '#00d4ff', border: `1px dashed #00d4ff` }
                });
                edges.push({ id: `e_${id}-${httpExtMap[domain]}`, source: id, target: httpExtMap[domain], animated: true, style: { stroke: '#00d4ff', strokeDasharray: '6,3' }, data: { color: '#00d4ff' } });
            } catch (e) { }
            return;
        }

        feNodes.push({ id, type: 'frontend', method: call.method, path: call.path, file: call.file });
        nodes.push({
            id,
            data: {
                label: `${call.uiElement || '📦 Component'}
<${call.componentName || '?'}>
[${call.method}] ${call.path}`
            },
            position: { x: COL.FE, y: feNodes.length * ROW_GAP },
            type: 'input',
            style: { ...baseStyle, background: '#0a0a0a', color: baseColor, border: `1px solid ${baseColor}` }
        });

        beNodes.forEach(be => {
            const pathsMatch = pathMatchesRoute(call.path, be.path);
            const methodsMatch = be.method === call.method || be.method === 'ALL' || call.method === 'GET';
            if (pathsMatch && methodsMatch) {
                edges.push({ id: `e_${id}-${be.id}`, source: id, target: be.id, animated: true, style: { stroke: '#444' }, data: { color: baseColor } });
            }
        });
    });

    return { nodes, edges };
}
