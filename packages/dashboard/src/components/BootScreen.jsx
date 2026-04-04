import React, { useState, useEffect } from 'react';

const BootScreen = ({ onComplete }) => {
    const [lines, setLines] = useState([]);
    const [showHeart, setShowHeart] = useState(false);

    const logLines = [
        "> INITIALIZING FULLSTACK-VISUALISER CORE...",
        "> ACCESSING AST SCANNERS... [OK]",
        "> LOADING DYNAMIC MAPPER... [OK]",
        "> CONNECTING PULSE ENGINE... [OK]",
        "> BYPASSING INFRASTRUCTURE LAYERS...",
        "> ARCHITECTURE MAP DECRYPTED.",
        "> WELCOME TO THE CORE."
    ];

    useEffect(() => {
        let currentLine = 0;
        const interval = setInterval(() => {
            if (currentLine < logLines.length) {
                setLines(prev => [...prev, logLines[currentLine]]);
                currentLine++;
            } else {
                clearInterval(interval);
                setShowHeart(true);
                setTimeout(onComplete, 2500);
            }
        }, 400);

        return () => clearInterval(interval);
    }, []);

    return (
        <div style={{
            position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh',
            background: '#000', color: '#00ff41', zIndex: 9999,
            display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center',
            fontFamily: 'monospace', textShadow: '0 0 5px #00ff41'
        }}>
            <div className="crt-overlay"></div>
            <div className="scanline"></div>

            <h1 style={{ fontSize: '3rem', margin: '0 0 20px', letterSpacing: '10px', fontWeight: 'bold' }}>
                FULLSTACK VISUALISER
            </h1>

            <div style={{ width: '400px', height: '200px', textAlign: 'left', fontSize: '0.9rem' }}>
                {lines.map((line, i) => (
                    <div key={i} style={{ marginBottom: '5px' }}>{line}</div>
                ))}
            </div>

            {showHeart && (
                <div style={{ marginTop: '40px', fontSize: '1.2rem', textAlign: 'center', animation: 'glitch 0.3s infinite' }}>
                    <div className="hacking-text" style={{ padding: '4px 10px' }}>
                        MADE BY RANVEER ❤️
                    </div>
                </div>
            )}
        </div>
    );
};

export default BootScreen;
