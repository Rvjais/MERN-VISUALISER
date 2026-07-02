#!/usr/bin/env node
import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import glob from 'fast-glob';
import fs from 'fs';
import path from 'path';
import express from 'express';
import cors from 'cors';
import http from 'http';
import { Server } from 'socket.io';
import readline from 'readline';
import { fileURLToPath } from 'url';

import { scanFrontend } from '../src/scanner/frontend.js';
import { scanBackend } from '../src/scanner/backend.js';
import { scanDatabase } from '../src/scanner/database.js';
import { getDependencyGraph } from '../src/scanner/dependencies.js';
import { generateGraph } from '../src/mapper/index.js';
import { inferMongoSchemas } from '../src/scanner/mongoInferrer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf-8'));

function makeProgress(total) {
    let lastUpdate = 0;
    return (done, _total, label) => {
        const now = Date.now();
        if (now - lastUpdate < 80) return;
        lastUpdate = now;
        const pct = Math.round((done / total) * 100);
        const barLen = 20;
        const filled = Math.round((done / total) * barLen);
        const bar = '█'.repeat(filled) + '░'.repeat(barLen - filled);
        readline.clearLine(process.stdout, 0);
        readline.cursorTo(process.stdout, 0);
        const tag = label ? `${label} ` : '';
        process.stdout.write(`${chalk.cyan(tag)}[${bar}] ${chalk.yellow(`${done}/${total}`)} (${pct}%)`);
    };
}

const program = new Command();

program
    .name('visualise-it')
    .description('A CLI to visualize your full-stack architecture dynamically')
    .version(pkg.version);

program
    .command('scan')
    .description('Scan the current directory and start the visualization dashboard')
    .option('--db <uri>', 'Live MongoDB URI to infer true schemas directly from production data')
    .option('--db-type <type>', 'Database type: mongo, sql, postgresql, or auto (default: auto)', 'auto')
    .action(async (options) => {
        let spinner = ora({ text: 'Scanning project files...', spinner: 'dots' }).start();

        const files = await glob('**/*.{js,jsx,ts,tsx,prisma,sql}', {
            ignore: [
                '**/node_modules/**', '**/dist/**', '**/build/**', '**/coverage/**',
                '**/.next/**', '**/.git/**', '**/prisma/generated/**', '**/prisma/migrations/**',
                '**/*.d.ts', '**/*.test.*', '**/*.spec.*', '**/e2e/**', '**/playwright/**'
            ],
            absolute: true
        });

        spinner.succeed(chalk.green(`Found ${chalk.bold(files.length)} source files`));

        if (files.length === 0) {
            spinner.fail(chalk.red('No source files found. Are you in a valid project directory?'));
            process.exit(1);
        }

        const prog = makeProgress(files.length);

        process.stdout.write('\n');
        spinner = ora({ text: 'Scanning Frontend...', spinner: 'dots' }).start();
        const feCalls = scanFrontend(files, (done, total) => prog(done, total, 'Frontend'));
        readline.clearLine(process.stdout, 0);
        readline.cursorTo(process.stdout, 0);
        spinner.succeed(chalk.green(`Frontend: ${chalk.bold(feCalls.length)} API call(s)`));

        spinner = ora({ text: 'Scanning Backend...', spinner: 'dots' }).start();
        const beRoutes = scanBackend(files, (done, total) => prog(done, total, 'Backend'));
        readline.clearLine(process.stdout, 0);
        readline.cursorTo(process.stdout, 0);
        spinner.succeed(chalk.green(`Backend: ${chalk.bold(beRoutes.length)} route(s)`));

        const dbTypeLabel = options.dbType === 'auto' ? 'auto-detecting' : options.dbType;
        spinner = ora({ text: `Scanning Database (${dbTypeLabel})...`, spinner: 'dots' }).start();
        const dbModels = scanDatabase(files, options.dbType, (done, total, label) => prog(done, total, label || 'Database'));
        readline.clearLine(process.stdout, 0);
        readline.cursorTo(process.stdout, 0);
        spinner.succeed(chalk.green(`Database: ${chalk.bold(dbModels.length)} model(s) found`));

        if (options.db && (options.dbType === 'auto' || options.dbType === 'mongo')) {
            spinner = ora({ text: 'Connecting to MongoDB for Live Schema Inference...', spinner: 'dots' }).start();
            const liveSchemas = await inferMongoSchemas(options.db);
            Object.keys(liveSchemas).forEach(colName => {
                let existing = dbModels.find(m => m.modelName.toLowerCase() === colName.toLowerCase() || m.modelName.toLowerCase() + 's' === colName.toLowerCase() || colName.toLowerCase().startsWith(m.modelName.toLowerCase()));
                if (existing) {
                    existing.schema = liveSchemas[colName];
                } else {
                    dbModels.push({ file: 'Live-DB', modelName: colName, schema: liveSchemas[colName], dbType: 'mongo' });
                }
            });
            spinner.succeed(chalk.green(`Live schemas synced: ${chalk.bold(Object.keys(liveSchemas).length)} collection(s)`));
        } else if (options.db && options.dbType !== 'mongo') {
            ora().warn(chalk.yellow(`--db flag is for MongoDB only. Current db-type is "${options.dbType}". Skipping live inference.`));
        }

        spinner = ora({ text: 'Mapping Dependencies...', spinner: 'dots' }).start();
        const depGraph = getDependencyGraph(files, (done, total) => prog(done, total, 'Dependencies'));
        readline.clearLine(process.stdout, 0);
        readline.cursorTo(process.stdout, 0);
        spinner.succeed(chalk.green('Dependencies mapped'));

        spinner = ora({ text: 'Building architecture graph...', spinner: 'dots' }).start();
        let graphData = generateGraph(feCalls, beRoutes, dbModels, depGraph);
        spinner.succeed(chalk.green(`Graph built: ${chalk.bold(graphData.nodes.length)} nodes, ${chalk.bold(graphData.edges.length)} edges`));

        const app = express();
        const server = http.createServer(app);
        const io = new Server(server, { cors: { origin: '*' } });

        app.use(cors());
        app.use(express.json());

        app.get('/api/graph', (req, res) => {
            res.json(graphData);
        });

        app.get('/api/file', (req, res) => {
            try {
                const filePath = req.query.path;
                if (!filePath || !fs.existsSync(filePath)) return res.status(404).send('File missing');
                res.send(fs.readFileSync(filePath, 'utf-8'));
            } catch (err) {
                res.status(500).send('Error reading file');
            }
        });

        app.post('/api/mongo', async (req, res) => {
            try {
                const { uri } = req.body;
                if (!uri) throw new Error("Missing MongoDB URI");
                const liveSchemas = await inferMongoSchemas(uri);
                Object.keys(liveSchemas).forEach(colName => {
                    let existing = dbModels.find(m => m.modelName.toLowerCase() === colName.toLowerCase() || m.modelName.toLowerCase() + 's' === colName.toLowerCase() || colName.toLowerCase().startsWith(m.modelName.toLowerCase()));
                    if (existing) {
                        existing.schema = liveSchemas[colName];
                    } else {
                        dbModels.push({ file: 'Live-DB', modelName: colName, schema: liveSchemas[colName], dbType: 'mongo' });
                    }
                });
                graphData = generateGraph(feCalls, beRoutes, dbModels, depGraph);
                res.json(graphData);
            } catch (err) {
                console.error(err);
                res.status(500).send(err.message);
            }
        });

        app.post('/api/pulse', (req, res) => {
            io.emit('pulse', req.body);
            res.sendStatus(200);
        });

        let dashboardPath = path.join(__dirname, '../dist/dashboard');
        if (!fs.existsSync(dashboardPath)) {
            dashboardPath = path.join(__dirname, '../../dashboard/dist');
        }

        if (fs.existsSync(dashboardPath)) {
            app.use(express.static(dashboardPath));
        } else {
            console.log(chalk.yellow('Dashboard build not found. If this is a published package, contact the author. In development, run internal builder.'));
        }

        const PORT = 3000;
        server.on('error', (err) => {
            if (err.code === 'EADDRINUSE') {
                console.log(chalk.yellow(`\nPort ${PORT} is already in use. Using port ${PORT + 1} instead.`));
                server.listen(PORT + 1);
            } else {
                console.error(chalk.red(`\nServer error: ${err.message}`));
            }
        });
        server.listen(PORT, () => {
            console.log(chalk.blue(`Local dashboard running at http://localhost:${PORT}`));
            console.log(chalk.magenta(`Pulse Engine WebSocket listening for live traffic...`));
        });
    });

program
    .command('export')
    .description('Generate a Markdown architecture report (endpoints, models, data flow)')
    .option('--db <uri>', 'Live MongoDB URI to infer true schemas directly from production data')
    .option('--db-type <type>', 'Database type: mongo, sql, postgresql, or auto (default: auto)', 'auto')
    .action(async (options) => {
        let spinner = ora({ text: 'Scanning project files for static export...', spinner: 'dots' }).start();

        const files = await glob('**/*.{js,jsx,ts,tsx,prisma,sql}', {
            ignore: [
                '**/node_modules/**', '**/dist/**', '**/build/**', '**/coverage/**',
                '**/.next/**', '**/.git/**', '**/prisma/generated/**', '**/prisma/migrations/**',
                '**/*.d.ts', '**/*.test.*', '**/*.spec.*', '**/e2e/**', '**/playwright/**'
            ],
            absolute: true
        });

        spinner.succeed(chalk.green(`Found ${chalk.bold(files.length)} source files`));

        if (files.length === 0) {
            spinner.fail(chalk.red('No source files found. Are you in a valid project directory?'));
            process.exit(1);
        }

        const prog = makeProgress(files.length);

        process.stdout.write('\n');
        spinner = ora({ text: 'Scanning Frontend...', spinner: 'dots' }).start();
        const feCalls = scanFrontend(files, (done, total) => prog(done, total, 'Frontend'));
        readline.clearLine(process.stdout, 0);
        readline.cursorTo(process.stdout, 0);
        spinner.succeed(chalk.green(`Frontend: ${chalk.bold(feCalls.length)} API call(s)`));

        spinner = ora({ text: 'Scanning Backend...', spinner: 'dots' }).start();
        const beRoutes = scanBackend(files, (done, total) => prog(done, total, 'Backend'));
        readline.clearLine(process.stdout, 0);
        readline.cursorTo(process.stdout, 0);
        spinner.succeed(chalk.green(`Backend: ${chalk.bold(beRoutes.length)} route(s)`));

        const dbTypeLabel = options.dbType === 'auto' ? 'auto-detecting' : options.dbType;
        spinner = ora({ text: `Scanning Database (${dbTypeLabel})...`, spinner: 'dots' }).start();
        const dbModels = scanDatabase(files, options.dbType, (done, total, label) => prog(done, total, label || 'Database'));
        readline.clearLine(process.stdout, 0);
        readline.cursorTo(process.stdout, 0);
        spinner.succeed(chalk.green(`Database: ${chalk.bold(dbModels.length)} model(s) found`));

        if (options.db && (options.dbType === 'auto' || options.dbType === 'mongo')) {
            spinner = ora({ text: 'Connecting to MongoDB for Live Schema Inference...', spinner: 'dots' }).start();
            const liveSchemas = await inferMongoSchemas(options.db);
            Object.keys(liveSchemas).forEach(colName => {
                let existing = dbModels.find(m => m.modelName.toLowerCase() === colName.toLowerCase() || m.modelName.toLowerCase() + 's' === colName.toLowerCase() || colName.toLowerCase().startsWith(m.modelName.toLowerCase()));
                if (existing) {
                    existing.schema = liveSchemas[colName];
                } else {
                    dbModels.push({ file: 'Live-DB', modelName: colName, schema: liveSchemas[colName], dbType: 'mongo' });
                }
            });
            spinner.succeed(chalk.green(`Live schemas synced: ${chalk.bold(Object.keys(liveSchemas).length)} collection(s)`));
        }

        spinner = ora({ text: 'Mapping Dependencies...', spinner: 'dots' }).start();
        const depGraph = getDependencyGraph(files, (done, total) => prog(done, total, 'Dependencies'));
        readline.clearLine(process.stdout, 0);
        readline.cursorTo(process.stdout, 0);
        spinner.succeed(chalk.green('Dependencies mapped'));

        spinner = ora({ text: 'Building Markdown documentation...', spinner: 'dots' }).start();

        const usedRoutes = beRoutes.filter(r => feCalls.some(c => c.path === r.path || c.path?.endsWith(r.path) || r.path?.endsWith(c.path)));
        const unusedRoutes = beRoutes.filter(r => !usedRoutes.includes(r));
        const usedModels = dbModels.filter(m => beRoutes.some(r => r.file === m.file || r.file.toLowerCase().includes(m.modelName.toLowerCase())));
        const unusedModels = dbModels.filter(m => !usedModels.includes(m));

        const esc = (s) => (s || '').toString().replace(/[|\\*_]/g, '\\$&');

        const lines = [];

        lines.push(`# Architecture Report — visualise-it\n`);
        lines.push(`> Generated on ${new Date().toISOString().slice(0, 10)} | ${files.length} source files scanned\n`);

        lines.push(`---\n`);

        // Overview
        lines.push(`## 📊 Overview\n`);
        lines.push(`| Metric | Count |`);
        lines.push(`|--------|------:|`);
        lines.push(`| Frontend API Calls | ${feCalls.length} |`);
        lines.push(`| Backend Routes | ${beRoutes.length} |`);
        lines.push(`| Database Models | ${dbModels.length} |`);
        lines.push(`| Unused Routes | ${unusedRoutes.length} |`);
        lines.push(`| Unused Models | ${unusedModels.length} |`);
        lines.push(`| Database Types | ${[...new Set(dbModels.map(m => m.dbType || 'unknown'))].join(', ')} |`);
        lines.push('');

        // Backend Routes
        lines.push(`## 🖥️ API Endpoints\n`);
        const methodOrder = { GET: 0, POST: 1, PUT: 2, PATCH: 3, DELETE: 4, ALL: 5 };
        const sortedRoutes = [...beRoutes].sort((a, b) => (methodOrder[a.method] || 9) - (methodOrder[b.method] || 9) || a.path.localeCompare(b.path));

        lines.push(`| Method | Path | File | Status |`);
        lines.push(`|--------|------|------|--------|`);
        sortedRoutes.forEach(r => {
            const isUsed = usedRoutes.includes(r);
            lines.push(`| \`${r.method}\` | \`${r.path}\` | \`${esc(r.file.split('/').slice(-3).join('/'))}\` | ${isUsed ? '✅ Used' : '⚠️ Unused'} |`);
        });
        lines.push('');

        // Frontend Calls
        lines.push(`## 🖥️ Frontend API Calls\n`);
        lines.push(`| Component | UI Element | Method | Path | File |`);
        lines.push(`|-----------|------------|--------|------|------|`);
        feCalls.sort((a, b) => (a.componentName || '').localeCompare(b.componentName || ''));
        feCalls.forEach(c => {
            lines.push(`| \`${esc(c.componentName || '?')}\` | ${c.uiElement || ''} | \`${c.method}\` | \`${c.path}\` | \`${esc(c.file.split('/').slice(-3).join('/'))}\` |`);
        });
        lines.push('');

        // Database Models
        lines.push(`## 🗄️ Database Models\n`);
        dbModels.forEach(m => {
            const dbIcon = m.dbType === 'mongo' ? '🍃' : m.dbType === 'sql' ? '📊' : m.dbType === 'postgresql' ? '🐘' : '🗄';
            const isUsed = usedModels.includes(m);
            lines.push(`### ${dbIcon} ${m.modelName} ${isUsed ? '' : '*(Unused)*'}`);
            lines.push(`- **Type:** ${m.dbType || 'unknown'}`);
            lines.push(`- **File:** \`${m.file}\``);
            if (m.schema && typeof m.schema === 'object') {
                lines.push(`- **Schema:**`);
                Object.entries(m.schema).forEach(([key, val]) => {
                    lines.push(`  - \`${key}\`: ${JSON.stringify(val)}`);
                });
            } else if (m.schema && typeof m.schema === 'string') {
                lines.push(`- **Schema:** ${m.schema}`);
            } else if (Array.isArray(m.schema)) {
                lines.push(`- **Fields:** ${m.schema.join(', ')}`);
            }
            lines.push('');
        });

        // Dead Code
        if (unusedRoutes.length > 0) {
            lines.push(`## ⚠️ Dead Code — Unused Routes\n`);
            lines.push(`These routes exist in the backend but no frontend calls match them:\n`);
            unusedRoutes.forEach(r => lines.push(`- \`[${r.method}] ${r.path}\` — \`${r.file}\``));
            lines.push('');
        }
        if (unusedModels.length > 0) {
            lines.push(`## ⚠️ Dead Code — Unused Models\n`);
            lines.push(`These models exist but no route references them:\n`);
            unusedModels.forEach(m => lines.push(`- \`${m.modelName}\` — \`${m.file}\``));
            lines.push('');
        }

        // Data Flow
        lines.push(`## 🔗 Data Flow Map\n`);
        lines.push(`Below is how frontend calls connect to backend routes and models:\n`);
        feCalls.forEach(call => {
            const matchedRoutes = sortedRoutes.filter(r => r.path === call.path || call.path?.endsWith(r.path) || r.path?.endsWith(call.path));
            lines.push(`- **\`[${call.method}] ${call.path}\`** (${call.componentName})`);
            matchedRoutes.forEach(r => lines.push(`  - → \`[${r.method}] ${r.path}\``));
            const matchedModels = dbModels.filter(m => matchedRoutes.some(r => r.file === m.file || r.file.toLowerCase().includes(m.modelName.toLowerCase())));
            matchedModels.forEach(m => lines.push(`    - → 📦 \`${m.modelName}\``));
            if (matchedRoutes.length === 0) lines.push(`  - *(no matching route)*`);
        });
        lines.push('');

        lines.push(`---\n*Report generated by visualise-it v${pkg.version}*\n`);

        const md = lines.join('\n');
        const outPath = path.join(process.cwd(), 'architecture-report.md');
        fs.writeFileSync(outPath, md, 'utf-8');

        spinner.succeed(chalk.green(`Export complete! Saved architecture documentation to: ${chalk.cyan(outPath)}`));

        const routeCount = sortedRoutes.length;
        const usedRouteCount = usedRoutes.length;
        const modelCount = dbModels.length;
        spinner.info(chalk.cyan(`Routes: ${usedRouteCount}/${routeCount} used | Models: ${modelCount} found | Unused: ${unusedRoutes.length} routes, ${unusedModels.length} models`));
    });

program.parse();
