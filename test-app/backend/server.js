const express = require('express');
const userRoutes = require('./routes/userRoutes');
const productRoutes = require('./routes/productRoutes');
const pulseMonitor = require('../../packages/cli/src/monitor');

const app = express();
app.use(pulseMonitor());

app.delete('/api/system/logs', (req, res) => {
    res.send('Cleared');
});
