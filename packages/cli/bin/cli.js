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
    .description('Generate a standalone offline architecture-report.html')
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

        spinner = ora({ text: 'Building architecture graph...', spinner: 'dots' }).start();
        const graphData = generateGraph(feCalls, beRoutes, dbModels, depGraph);
        spinner.succeed(chalk.green(`Graph built: ${chalk.bold(graphData.nodes.length)} nodes, ${chalk.bold(graphData.edges.length)} edges`));

        let dashboardHtmlPath = path.join(__dirname, '../dist/dashboard/index.html');
        if (!fs.existsSync(dashboardHtmlPath)) {
            dashboardHtmlPath = path.join(__dirname, '../../dashboard/dist/index.html');
        }

        if (!fs.existsSync(dashboardHtmlPath)) {
            spinner.fail('Dashboard build not found. Cannot export HTML. Ensure internal builder has run.');
            process.exit(1);
        }

        let html = fs.readFileSync(dashboardHtmlPath, 'utf-8');
        const scriptInject = `<script>window.__INITIAL_GRAPH_DATA__ = ${JSON.stringify(graphData)};</script>`;
        html = html.replace('</head>', `${scriptInject}</head>`);

        const outPath = path.join(process.cwd(), 'visualizer-report.html');
        fs.writeFileSync(outPath, html, 'utf-8');

        spinner.succeed(chalk.green(`Export complete! Saved highly-interactive offline map to: ${chalk.cyan(outPath)}`));
    });

program.parse();
