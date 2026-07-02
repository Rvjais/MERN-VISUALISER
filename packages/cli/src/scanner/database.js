import fs from 'fs';
import path from 'path';
import parser from '@babel/parser';
import traverseModule from '@babel/traverse';
const traverse = traverseModule.default;

function parseNodeValue(node) {
    if (!node) return 'Unknown';
    if (node.type === 'StringLiteral') return `"${node.value}"`;
    if (node.type === 'NumericLiteral') return node.value;
    if (node.type === 'BooleanLiteral') return node.value;
    if (node.type === 'Identifier') return node.name;
    if (node.type === 'NullLiteral') return 'null';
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
    if (node.type === 'TemplateLiteral') {
        return node.quasis.map(q => q.value.raw).join('*');
    }
    return 'Type';
}

function scanMongoose(files, onProgress) {
    const models = [];
    const total = files.length;
    let done = 0;
    files.forEach(file => {
        if (onProgress) onProgress(++done, total);
        try {
            const code = fs.readFileSync(file, 'utf-8');
            const ast = parser.parse(code, {
                sourceType: 'module',
                plugins: ['jsx', 'typescript']
            });

            let fileSchema = null;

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
                                schema: fileSchema || 'Schema Not Found Inline',
                                dbType: 'mongo'
                            });
                        }
                    }
                }
            });
        } catch (err) { }
    });
    return models;
}

function scanSequelize(files, onProgress) {
    const models = [];
    const total = files.length;
    let done = 0;
    files.forEach(file => {
        if (onProgress) onProgress(++done, total);
        try {
            const code = fs.readFileSync(file, 'utf-8');
            if (!code.includes('sequelize') && !code.includes('Sequelize')) return;
            const ast = parser.parse(code, {
                sourceType: 'module',
                plugins: ['jsx', 'typescript']
            });

            traverse(ast, {
                CallExpression(path) {
                    const callee = path.node.callee;
                    if (callee.type === 'MemberExpression' && callee.property.name === 'define') {
                        const args = path.node.arguments;
                        if (args.length >= 2 && args[0].type === 'StringLiteral') {
                            models.push({
                                file,
                                modelName: args[0].value,
                                schema: parseNodeValue(args[1]),
                                dbType: 'sql'
                            });
                        }
                    }
                },
                ClassDeclaration(path) {
                    const superClass = path.node.superClass;
                    if (superClass && superClass.name === 'Model' && path.node.id) {
                        models.push({
                            file,
                            modelName: path.node.id.name,
                            schema: 'Sequelize Model Class',
                            dbType: 'sql'
                        });
                    }
                }
            });
        } catch (err) { }
    });
    return models;
}

function scanTypeORM(files, onProgress) {
    const models = [];
    const total = files.length;
    let done = 0;
    files.forEach(file => {
        if (onProgress) onProgress(++done, total);
        try {
            const code = fs.readFileSync(file, 'utf-8');
            if (!code.includes('Entity') && !code.includes('entity') && !code.includes('Column') && !code.includes('PrimaryGeneratedColumn')) return;
            const ast = parser.parse(code, {
                sourceType: 'module',
                plugins: ['jsx', 'typescript', 'decorators']
            });

            let entityName = null;

            traverse(ast, {
                ClassDeclaration(path) {
                    const decorators = path.node.decorators || [];
                    decorators.forEach(dec => {
                        const expr = dec.expression;
                        if (expr.type === 'CallExpression' && expr.callee.name === 'Entity') {
                            const arg = expr.arguments[0];
                            if (arg && arg.type === 'ObjectExpression') {
                                const nameProp = arg.properties.find(p => p.key?.name === 'name');
                                if (nameProp) entityName = nameProp.value.value;
                            }
                            if (!entityName) entityName = path.node.id?.name;
                        } else if (expr.type === 'Identifier' && expr.name === 'Entity') {
                            entityName = path.node.id?.name;
                        }
                    });
                    if (entityName) {
                        const columns = [];
                        if (path.node.body?.body) {
                            path.node.body.body.forEach(member => {
                                if (member.type === 'ClassProperty' || member.type === 'ClassMethod') {
                                    const decs = member.decorators || [];
                                    decs.forEach(dec => {
                                        const de = dec.expression;
                                        let colName = null;
                                        if (de.type === 'Identifier' && ['Column', 'PrimaryGeneratedColumn', 'PrimaryColumn', 'ManyToOne', 'OneToMany', 'ManyToMany', 'OneToOne', 'JoinColumn', 'JoinTable'].includes(de.name)) {
                                            colName = member.key?.name || member.key?.value;
                                        }
                                        if (de.type === 'CallExpression' && de.callee.name === 'Column') {
                                            colName = member.key?.name || member.key?.value;
                                            const arg = de.arguments[0];
                                            if (arg && arg.type === 'ObjectExpression') {
                                                const typeProp = arg.properties.find(p => p.key?.name === 'type');
                                                if (typeProp) colName += ` (${parseNodeValue(typeProp.value)})`;
                                            }
                                        }
                                        if (colName) columns.push(colName);
                                    });
                                }
                            });
                        }
                        models.push({
                            file,
                            modelName: entityName,
                            schema: columns.length > 0 ? columns : 'Entity (no columns detected)',
                            dbType: 'sql'
                        });
                        entityName = null;
                    }
                }
            });
        } catch (err) { }
    });
    return models;
}

function scanKnex(files, onProgress) {
    const models = [];
    const seen = new Set();
    const total = files.length;
    let done = 0;
    files.forEach(file => {
        if (onProgress) onProgress(++done, total);
        try {
            const code = fs.readFileSync(file, 'utf-8');
            if (!code.includes('knex') && !code.includes('schema')) return;
            const ast = parser.parse(code, {
                sourceType: 'module',
                plugins: ['jsx', 'typescript']
            });

            traverse(ast, {
                CallExpression(path) {
                    const callee = path.node.callee;
                    if (callee.type === 'MemberExpression' && callee.object.name === 'knex' && callee.property.name === 'schema') {
                        const args = path.node.arguments;
                        if (args.length > 0 && args[0].type === 'StringLiteral') {
                            const tableName = args[0].value;
                            if (!seen.has(tableName)) {
                                seen.add(tableName);
                                models.push({
                                    file,
                                    modelName: tableName,
                                    schema: 'Knex Table Schema',
                                    dbType: 'sql'
                                });
                            }
                        }
                    }
                    if (callee.type === 'CallExpression' && callee.callee?.name === 'knex' && path.node.arguments[0]?.type === 'StringLiteral') {
                        const tableName = path.node.arguments[0].value;
                        if (!seen.has(tableName) && !tableName.includes(' ')) {
                            seen.add(tableName);
                            models.push({
                                file,
                                modelName: tableName,
                                schema: 'Knex Query Reference',
                                dbType: 'sql'
                            });
                        }
                    }
                }
            });
        } catch (err) { }
    });
    return models;
}

function scanPrisma(files, onProgress) {
    const models = [];
    const total = files.length;
    let done = 0;
    files.forEach(file => {
        if (onProgress) onProgress(++done, total);
        if (!file.endsWith('.prisma')) return;
        try {
            const code = fs.readFileSync(file, 'utf-8');
            const modelRegex = /model\s+(\w+)\s*{/g;
            let match;
            while ((match = modelRegex.exec(code)) !== null) {
                const modelName = match[1];
                const start = match.index;
                let braceCount = 1;
                let i = match.index + match[0].length;
                while (i < code.length && braceCount > 0) {
                    if (code[i] === '{') braceCount++;
                    if (code[i] === '}') braceCount--;
                    i++;
                }
                const block = code.slice(start, i);
                const fields = [];
                const fieldRegex = /^\s+(\w+)\s+(\w+)/gm;
                let fMatch;
                while ((fMatch = fieldRegex.exec(block)) !== null) {
                    fields.push(`${fMatch[1]}: ${fMatch[2]}`);
                }
                models.push({
                    file,
                    modelName,
                    schema: fields.length > 0 ? fields : 'Prisma Model',
                    dbType: 'sql'
                });
            }
        } catch (err) { }
    });
    return models;
}

function scanPrismaUsage(files, onProgress) {
    const models = [];
    const seen = new Set();
    const total = files.length;
    let done = 0;
    files.forEach(file => {
        if (onProgress) onProgress(++done, total);
        try {
            const code = fs.readFileSync(file, 'utf-8');
            if (!code.includes('prisma')) return;
            const ast = parser.parse(code, {
                sourceType: 'module',
                plugins: ['jsx', 'typescript']
            });

            traverse(ast, {
                CallExpression(path) {
                    const callee = path.node.callee;
                    if (callee.type === 'MemberExpression' && callee.object.type === 'MemberExpression' && callee.object.object.name === 'prisma' && callee.property.name === 'findMany') {
                        const modelName = callee.object.property.name;
                        if (modelName && !seen.has(modelName)) {
                            seen.add(modelName);
                            models.push({
                                file,
                                modelName: modelName.charAt(0).toUpperCase() + modelName.slice(1),
                                schema: 'Prisma Model (detected from usage)',
                                dbType: 'sql'
                            });
                        }
                    }
                }
            });
        } catch (err) { }
    });
    return models;
}

function scanPostgres(files, onProgress) {
    const models = [];
    const seenTables = new Set();
    const total = files.length;
    let done = 0;

    files.forEach(file => {
        if (onProgress) onProgress(++done, total);
        try {
            const code = fs.readFileSync(file, 'utf-8');
            if (!code.includes('pg') && !code.includes('postgres') && !code.includes('Pool') && !code.includes('Client') && !code.includes('SELECT') && !code.includes('INSERT') && !code.includes('CREATE TABLE')) return;

            const ast = parser.parse(code, {
                sourceType: 'module',
                plugins: ['jsx', 'typescript']
            });

            traverse(ast, {
                CallExpression(path) {
                    const callee = path.node.callee;
                    if (callee.type === 'MemberExpression' && callee.object.name === 'pool' && callee.property.name === 'query') {
                        const args = path.node.arguments;
                        if (args.length > 0 && args[0].type === 'StringLiteral') {
                            const sql = args[0].value;
                            const tableMatch = sql.match(/(?:FROM|INTO|UPDATE|TABLE)\s+["']?(\w+)["']?/i);
                            if (tableMatch) {
                                const table = tableMatch[1];
                                if (!seenTables.has(table)) {
                                    seenTables.add(table);
                                    models.push({
                                        file,
                                        modelName: table,
                                        schema: `SQL: ${sql.slice(0, 80)}${sql.length > 80 ? '...' : ''}`,
                                        dbType: 'postgresql'
                                    });
                                }
                            }
                        }
                    }
                    if (callee.type === 'MemberExpression' && callee.object.name === 'client' && callee.property.name === 'query') {
                        const args = path.node.arguments;
                        if (args.length > 0 && args[0].type === 'StringLiteral') {
                            const sql = args[0].value;
                            const tableMatch = sql.match(/(?:FROM|INTO|UPDATE|TABLE)\s+["']?(\w+)["']?/i);
                            if (tableMatch) {
                                const table = tableMatch[1];
                                if (!seenTables.has(table)) {
                                    seenTables.add(table);
                                    models.push({
                                        file,
                                        modelName: table,
                                        schema: `SQL: ${sql.slice(0, 80)}${sql.length > 80 ? '...' : ''}`,
                                        dbType: 'postgresql'
                                    });
                                }
                            }
                        }
                    }
                    if (callee.type === 'MemberExpression' && callee.object.name === 'db' && callee.property.name === 'query') {
                        const args = path.node.arguments;
                        if (args.length > 0 && args[0].type === 'StringLiteral') {
                            const sql = args[0].value;
                            const tableMatch = sql.match(/(?:FROM|INTO|UPDATE|TABLE)\s+["']?(\w+)["']?/i);
                            if (tableMatch) {
                                const table = tableMatch[1];
                                if (!seenTables.has(table)) {
                                    seenTables.add(table);
                                    models.push({
                                        file,
                                        modelName: table,
                                        schema: `SQL: ${sql.slice(0, 80)}${sql.length > 80 ? '...' : ''}`,
                                        dbType: 'postgresql'
                                    });
                                }
                            }
                        }
                    }
                },
                NewExpression(path) {
                    const callee = path.node.callee;
                    if (callee.type === 'Identifier' && (callee.name === 'Pool' || callee.name === 'Client')) {
                        models.push({
                            file,
                            modelName: callee.name,
                            schema: 'PostgreSQL connection',
                            dbType: 'postgresql'
                        });
                    }
                }
            });
        } catch (err) { }
    });

    files.forEach(file => {
        if (!file.endsWith('.sql')) return;
        try {
            const code = fs.readFileSync(file, 'utf-8');
            const tableRegex = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["']?(\w+)["']?/gi;
            let match;
            while ((match = tableRegex.exec(code)) !== null) {
                const table = match[1];
                if (!seenTables.has(table)) {
                    seenTables.add(table);
                    models.push({
                        file,
                        modelName: table,
                        schema: 'SQL Table Definition',
                        dbType: 'postgresql'
                    });
                }
            }
        } catch (err) { }
    });

    return models;
}

function detectDbTypeFromFiles(files) {
    let hasMongo = false, hasSql = false, hasPostgres = false;

    files.forEach(file => {
        try {
            const code = fs.readFileSync(file, 'utf-8');
            if (code.includes('mongoose')) hasMongo = true;
            if (code.includes('sequelize') || code.includes('Sequelize') || code.includes('prisma') || code.includes('Prisma') || code.includes('typeorm') || code.includes('knex')) hasSql = true;
            if (code.includes('pg') || code.includes('pg.Pool') || code.includes('node-postgres') || code.includes('postgres')) hasPostgres = true;
            if (file.endsWith('.prisma')) hasSql = true;
            if (file.endsWith('.sql')) hasPostgres = true;
        } catch (err) { }
    });

    if (hasMongo && !hasSql && !hasPostgres) return 'mongo';
    if (hasSql && !hasMongo && !hasPostgres) return 'sql';
    if (hasPostgres && !hasMongo && !hasSql) return 'postgresql';
    return 'auto';
}

export function scanDatabase(files, dbType = 'auto', onProgress) {
    const models = [];
    const total = files.length;

    function track(prefix) {
        let done = 0;
        return (n, t) => {
            done = n;
            if (onProgress) onProgress(done, total, prefix);
        };
    }

    if (dbType === 'auto') {
        dbType = detectDbTypeFromFiles(files);
    }

    if (dbType === 'mongo' || dbType === 'auto') {
        models.push(...scanMongoose(files, track('Mongoose')));
    }

    if (dbType === 'sql' || dbType === 'auto') {
        models.push(...scanSequelize(files, track('Sequelize')));
        models.push(...scanTypeORM(files, track('TypeORM')));
        models.push(...scanKnex(files, track('Knex')));
        models.push(...scanPrisma(files, track('Prisma')));
        models.push(...scanPrismaUsage(files, track('Prisma')));
    }

    if (dbType === 'postgresql' || dbType === 'auto') {
        models.push(...scanPostgres(files, track('PostgreSQL')));
    }

    if (models.length === 0 && dbType === 'auto') {
        models.push(...scanMongoose(files, track('Mongoose')));
        models.push(...scanSequelize(files, track('Sequelize')));
        models.push(...scanTypeORM(files, track('TypeORM')));
        models.push(...scanKnex(files, track('Knex')));
        models.push(...scanPrisma(files, track('Prisma')));
        models.push(...scanPrismaUsage(files, track('Prisma')));
        models.push(...scanPostgres(files, track('PostgreSQL')));
    }

    return models;
}
