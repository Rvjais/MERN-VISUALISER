const http = require('http');

module.exports = function monitor() {
    return (req, res, next) => {
        const start = Date.now();

        res.on('finish', () => {
            const duration = Date.now() - start;
            const data = JSON.stringify({
                method: req.method,
                path: req.path,
                status: res.statusCode,
                duration
            });

            const reqOpts = {
                hostname: 'localhost',
                port: 3000,
                path: '/api/pulse',
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(data)
                }
            };

            const pulseReq = http.request(reqOpts);
            // Suppress HTTP errors safely so production apps never crash if visualizer is offline
            pulseReq.on('error', () => { });
            pulseReq.write(data);
            pulseReq.end();
        });

        next();
    };
};
