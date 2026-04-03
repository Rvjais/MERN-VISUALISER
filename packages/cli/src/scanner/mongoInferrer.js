import { MongoClient } from 'mongodb';
import chalk from 'chalk';

export async function inferMongoSchemas(uri) {
    if (!uri) return {};

    let client;
    const schemas = {};

    try {
        client = new MongoClient(uri);
        await client.connect();

        const db = client.db();
        const collections = await db.collections();

        for (const col of collections) {
            const doc = await col.findOne();
            if (doc) {
                schemas[col.collectionName] = inferDocumentType(doc);
            } else {
                schemas[col.collectionName] = 'Empty Collection (No schema inferred)';
            }
        }
    } catch (err) {
        console.error(chalk.red(`\nMongoDB connection or inference failed: ${err.message}`));
    } finally {
        if (client) await client.close();
    }

    return schemas;
}

function inferDocumentType(obj) {
    if (obj === null) return 'null';

    if (Array.isArray(obj)) {
        return obj.length > 0 ? [inferDocumentType(obj[0])] : ['Empty Array'];
    }

    if (typeof obj === 'object') {
        if (obj instanceof Date) return 'Date';
        if (obj._bsontype === 'ObjectID' || obj._bsontype === 'ObjectId') return 'ObjectId';

        const shape = {};
        for (const key in obj) {
            if (key !== '_id' && key !== '__v') {
                shape[key] = inferDocumentType(obj[key]);
            }
        }
        return shape;
    }

    return typeof obj;
}
