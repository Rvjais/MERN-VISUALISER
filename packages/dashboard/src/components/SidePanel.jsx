import React, { useEffect, useState } from 'react';

export default function SidePanel({ node, onClose }) {
    if (!node) return null;

    const [sourceCode, setSourceCode] = useState('');

    useEffect(() => {
        if (node.file) {
            if (window.__INITIAL_GRAPH_DATA__) {
                setSourceCode('// Source code streamed previews are unavailable in Offline Static Export mode.');
                return;
            }
            fetch(`http://localhost:3000/api/file?path=${encodeURIComponent(node.file)}`)
                .then(res => res.text())
                .then(text => setSourceCode(text))
                .catch(() => setSourceCode('// Error loading source file'));
        } else {
            setSourceCode('// No source file explicitly mounted for this node.');
        }
    }, [node]);

    return (
        <div style={{
            position: 'absolute', right: 0, top: 0, height: '100vh', width: '450px',
            background: 'rgba(10,10,10,0.95)', borderLeft: '1px solid #00ff41',
            padding: '20px', zIndex: 100, color: '#00ff41', overflowY: 'auto'
        }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #00ff41', paddingBottom: '10px', marginBottom: '20px' }}>
                <h3 style={{ margin: 0, textShadow: '0 0 5px #00ff41' }}>Node Inspector</h3>
                <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: '#00ff41', cursor: 'pointer', fontSize: '1.2rem' }}>×</button>
            </div>

            <p style={{ margin: '0 0 5px 0', fontSize: '0.875rem' }}><strong>Type:</strong> {node.type}</p>
            {node.data?.dbType && <p style={{ margin: '0 0 5px 0', fontSize: '0.875rem' }}><strong>Database:</strong> {node.data.dbType.toUpperCase()}</p>}
            {node.file && <p style={{ margin: '0 0 20px 0', fontSize: '0.75rem', color: '#888' }}>{node.file}</p>}

            {node.data?.schema && (
                <div style={{ marginTop: '20px' }}>
                    <h4 style={{ margin: '0 0 10px 0', borderBottom: '1px dashed #00ff41', paddingBottom: '5px' }}>Database Schema</h4>
                    <pre style={{ background: '#000', padding: '10px', border: '1px solid #00ff41', fontSize: '0.75rem', overflowX: 'auto', color: '#00ff41' }}>
                        {JSON.stringify(node.data.schema, null, 2)}
                    </pre>
                </div>
            )}

            {node.type !== 'database' && node.type !== 'external' && sourceCode && (
                <div style={{ marginTop: '20px' }}>
                    <h4 style={{ margin: '0 0 10px 0', borderBottom: '1px dashed #00ff41', paddingBottom: '5px' }}>Live Source Preview</h4>
                    <pre style={{ background: '#050505', padding: '15px', border: '1px solid #00aa2b', borderRadius: '4px', fontSize: '0.7rem', overflowX: 'auto', color: '#00ff41' }}>
                        <code>{sourceCode}</code>
                    </pre>
                </div>
            )}
        </div>
    );
}
