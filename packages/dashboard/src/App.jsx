import React, { useEffect, useState, useCallback, useMemo } from 'react';
import ReactFlow, { ReactFlowProvider, useReactFlow, Background, Controls, MiniMap, applyNodeChanges, applyEdgeChanges } from 'reactflow';
import { io } from 'socket.io-client';
import SidePanel from './components/SidePanel';
import BootScreen from './components/BootScreen';
import 'reactflow/dist/style.css';
import './index.css';

const applyPositions = (nodes, edges) => ({ nodes, edges });

function FlowSystem() {
  const [nodes, setNodes] = useState([]);
  const [edges, setEdges] = useState([]);
  const [loading, setLoading] = useState(true);
  const [originalEdges, setOriginalEdges] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [methodFilter, setMethodFilter] = useState('ALL');
  const [pulseNodeId, setPulseNodeId] = useState(null);
  const [selectedNode, setSelectedNode] = useState(null);
  const [mongoUri, setMongoUri] = useState('');
  const [mongoLoading, setMongoLoading] = useState(false);
  const [showBoot, setShowBoot] = useState(true);
  const [rendering, setRendering] = useState(true);

  const { setCenter } = useReactFlow();

  const isLargeGraph = useMemo(() => nodes.length > 200 || edges.length > 1000, [nodes.length, edges.length]);

  useEffect(() => {
    (async () => {
      let data;
      if (window.__INITIAL_GRAPH_DATA__) {
        data = window.__INITIAL_GRAPH_DATA__;
      } else {
        try {
          const res = await fetch('http://localhost:3000/api/graph');
          data = await res.json();
        } catch { setLoading(false); setRendering(false); return; }
      }
      const { nodes: ln, edges: le } = applyPositions(data.nodes || [], data.edges || []);
      setNodes(ln); setEdges(le); setOriginalEdges(le); setLoading(false);
      // Defer React Flow render for large graphs so boot screen shows
      if (ln.length > 200 || le.length > 1000) {
        await new Promise(r => setTimeout(r, 100));
      }
      setRendering(false);
    })();
  }, []);

  useEffect(() => {
    const socket = io('http://localhost:3000');
    socket.on('pulse', (hit) => {
      setNodes(cur => {
        const t = cur.find(n => n.type === 'backend' && n.data.label.includes(`[${hit.method}]`) && n.data.label.includes(hit.path));
        if (t) { setPulseNodeId(t.id); setTimeout(() => setPulseNodeId(null), 800); }
        return cur;
      });
    });
    return () => socket.disconnect();
  }, []);

  const fetchLiveMongo = useCallback(async () => {
    if (!mongoUri) return;
    setMongoLoading(true);
    try {
      const res = await fetch('http://localhost:3000/api/mongo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uri: mongoUri }) });
      if (!res.ok) throw new Error(await res.text() || 'Failed');
      const data = await res.json();
      const { nodes: ln, edges: le } = applyPositions(data.nodes || [], data.edges || []);
      setNodes(ln); setEdges(le); setOriginalEdges(le); setMongoUri('');
    } catch (err) { alert('Sync Error: ' + err.message); }
    setMongoLoading(false);
  }, [mongoUri]);

  const onNodesChange = useCallback((c) => setNodes(n => applyNodeChanges(c, n)), []);
  const onEdgesChange = useCallback((c) => setEdges(e => applyEdgeChanges(c, e)), []);

  const onNodeClick = useCallback((_, clicked) => {
    const cEdges = new Set(), cNodes = new Set([clicked.id]);

    // For the clicked node itself, collect both inbound AND outbound edges
    // so clicking a DB model shows which routes call it, etc.
    originalEdges.forEach(e => {
      if (e.source === clicked.id || e.target === clicked.id) {
        cEdges.add(e.id);
        cNodes.add(e.source);
        cNodes.add(e.target);
      }
    });

    // Then from directly connected nodes, only follow OUTWARD (forward) edges
    // This prevents: FE-click → BE → other FE lighting up
    const visited = new Set([clicked.id]);
    const q = [...cNodes].filter(id => id !== clicked.id);
    while (q.length) {
      const cur = q.shift();
      if (visited.has(cur)) continue;
      visited.add(cur);
      originalEdges.forEach(e => {
        if (e.source === cur && !cNodes.has(e.target)) {
          cNodes.add(e.target);
          cEdges.add(e.id);
          q.push(e.target);
        }
        // Don't follow backward — prevents sibling FE nodes lighting up
      });
    }

    setNodes(nds => nds.map(n => {
      if (n.id === clicked.id) setSelectedNode(n);
      const connected = cNodes.has(n.id);
      const glow = n.style?.color || '#00ff41';
      const s = { ...n.style }; delete s.transform;
      return { ...n, style: { ...s, opacity: connected ? 1 : 0.15, filter: connected ? 'none' : 'grayscale(100%) brightness(0.3)', boxShadow: n.id === clicked.id ? `0 0 35px ${glow}, 0 0 70px ${glow}44` : connected ? `0 0 20px ${glow}` : 'none', transition: 'all 0.2s' } };
    }));
    setEdges(eds => eds.map(e => {
      const conn = cEdges.has(e.id);
      const ec = e.data?.color || '#00ffff';
      return { ...e, style: { ...e.style, stroke: conn ? ec : '#1a1a1a', strokeWidth: conn ? 4 : 1, filter: conn ? `drop-shadow(0 0 6px ${ec})` : 'none', opacity: conn ? 1 : 0.08 }, animated: conn };
    }));
  }, [originalEdges]);


  const onPaneClick = useCallback(() => {
    setSelectedNode(null);
    setNodes(nds => nds.map(n => { const s = { ...n.style }; delete s.transform; delete s.boxShadow; return { ...n, style: { ...s, opacity: 1, filter: 'none' } }; }));
    setEdges(eds => eds.map(e => ({ ...e, style: { stroke: '#444', strokeWidth: 1, filter: 'none', opacity: 1 }, animated: true })));
  }, []);

  const focusNode = useCallback((node) => {
    setCenter(node.position.x + 150, node.position.y + 50, { zoom: 1.2, duration: 700 });
    onNodeClick(null, node);
  }, [setCenter, onNodeClick]);

  if (loading || rendering) return (
    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', fontFamily: 'monospace', background: '#000' }}>
      <div style={{ fontSize: '1.5rem', color: '#00ff41', textShadow: '0 0 5px #00ff41' }}>{rendering ? 'Rendering architecture graph...' : 'Initializing Observability Core...'}</div>
    </div>
  );

  const visibleNodes = nodes.map(n => {
    const textMatch = n.data.label.toLowerCase().includes(searchQuery.toLowerCase());
    const methodMatch = methodFilter === 'ALL' || n.type === 'database' || n.type === 'external' || n.data.label.includes(`[${methodFilter}]`);
    const isPulsing = n.id === pulseNodeId;
    const finalStyle = isPulsing ? { ...n.style, boxShadow: `0 0 40px #fff`, filter: 'brightness(2)', transition: 'all 0.1s' } : n.style;
    return { ...n, hidden: !(textMatch && methodMatch), style: finalStyle };
  });

  const visibleEdges = edges.map(e => {
    const sh = visibleNodes.find(n => n.id === e.source)?.hidden;
    const th = visibleNodes.find(n => n.id === e.target)?.hidden;
    return { ...e, hidden: sh || th };
  });

  const navNodes = visibleNodes.filter(n => !n.hidden);

  return (
    <div style={{ width: '100vw', height: '100vh', background: '#000', fontFamily: 'monospace', overflow: 'hidden' }}>
      {showBoot && <BootScreen onComplete={() => setShowBoot(false)} />}

      {/* Single unified sidebar */}
      <div style={{ position: 'absolute', top: 20, left: 20, zIndex: 10, background: 'rgba(8,8,8,0.94)', border: '1px solid #00ff41', borderRadius: '4px', boxShadow: '0 0 12px rgba(0,255,65,0.2)', width: '360px', maxHeight: 'calc(100vh - 40px)', display: 'flex', flexDirection: 'column' }}>

        {/* Controls — fixed, never scrolls */}
        <div style={{ padding: '14px 16px', flexShrink: 0 }}>
          <h2 style={{ margin: 0, fontSize: '1.05rem', color: '#00ff41', textShadow: '0 0 5px rgba(0,255,65,0.5)' }}>visualise-it</h2>
          <p style={{ margin: '3px 0 10px', fontSize: '0.7rem', color: '#00aa2b' }}>
            [ARCHITECTURE_TRACE_ACTIVE]
            {nodes.some(n => n.data?.dbType) && (
              <span> | DB: {[...new Set(nodes.filter(n => n.data?.dbType).map(n => n.data.dbType))].join(', ').toUpperCase()}</span>
            )}
          </p>

          <input type="text" placeholder="Search paths or models..." value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{ width: '100%', padding: '7px', background: '#050505', border: '1px solid #00ff41', color: '#00ff41', fontFamily: 'monospace', outline: 'none', boxSizing: 'border-box', fontSize: '0.78rem' }}
          />

          <div style={{ display: 'flex', gap: '4px', marginTop: '7px' }}>
            {['ALL', 'GET', 'POST', 'PUT', 'DELETE'].map(m => (
              <button key={m} onClick={() => setMethodFilter(m)}
                style={{ background: methodFilter === m ? '#00ff41' : '#050505', color: methodFilter === m ? '#000' : '#00ff41', border: '1px solid #00ff41', padding: '3px 0', cursor: 'pointer', fontFamily: 'monospace', fontSize: '0.68rem', flex: 1, fontWeight: methodFilter === m ? 'bold' : 'normal' }}>
                {m}
              </button>
            ))}
          </div>

          <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px solid #1f1f1f' }}>
            <p style={{ margin: '0 0 5px', fontSize: '0.68rem', color: '#666' }}>Live Data Profiler <span style={{ color: '#00ff41' }}>(Safe Local Only)</span></p>
            <div style={{ display: 'flex', gap: '5px' }}>
              <input type="text" placeholder="mongodb://localhost:27017/db" value={mongoUri}
                onChange={(e) => setMongoUri(e.target.value)}
                style={{ flex: 1, minWidth: 0, padding: '6px', background: '#050505', border: '1px solid #00ff41', color: '#00ff41', fontSize: '0.68rem', fontFamily: 'monospace', outline: 'none' }}
              />
              <button onClick={fetchLiveMongo} disabled={mongoLoading}
                style={{ background: '#00ff41', color: '#000', border: 'none', padding: '0 10px', cursor: 'pointer', fontFamily: 'monospace', fontWeight: 'bold', fontSize: '0.75rem', flexShrink: 0 }}>
                {mongoLoading ? '...' : 'SYNC'}
              </button>
            </div>
          </div>
        </div>

        {/* Navigation Directory — scrollable */}
        <div style={{ flex: 1, overflowY: 'auto', borderTop: '1px solid #1f1f1f', padding: '8px 12px' }}>
          <h4 style={{ margin: '0 0 7px', color: '#00ff41', fontSize: '0.72rem', letterSpacing: '0.1em', textTransform: 'uppercase' }}>
            Navigation Directory ({navNodes.length})
          </h4>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
            {navNodes.map(n => (
              <div key={n.id} onClick={() => focusNode(n)}
                style={{ padding: '5px 8px', background: '#0d0d0d', cursor: 'pointer', border: `1px solid ${n.style?.color || '#2a2a2a'}`, fontSize: '0.65rem', color: n.style?.color || '#ccc', borderRadius: '2px', lineHeight: 1.4, wordBreak: 'break-all' }}
              >
                {n.data.label.split('\n').join(' — ')}
              </div>
            ))}
          </div>
        </div>

      </div>

      <SidePanel node={selectedNode} onClose={() => setSelectedNode(null)} />

      <ReactFlow nodes={visibleNodes} edges={visibleEdges}
        onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
        onNodeClick={onNodeClick} onPaneClick={onPaneClick}
        fitView attributionPosition="bottom-right" style={{ background: '#000' }}
        panOnScroll={true}
        zoomOnScroll={false}
        zoomOnPinch={true}
        panOnScrollMode="free"
        nodesDraggable={!isLargeGraph}
        nodesConnectable={false}
        elementsSelectable={true}
        minZoom={0.1}
        maxZoom={2}
        defaultEdgeOptions={isLargeGraph ? { animated: false, style: { stroke: '#444' } } : undefined}
      >
        <Background color="#111" gap={16} variant="dots" />
        <Controls style={{ background: '#0a0a0a', border: '1px solid #00ff41' }} />
        {!isLargeGraph && <MiniMap style={{ background: '#0a0a0a', border: '1px solid #00ff41' }} maskColor="rgba(0,0,0,0.7)" nodeColor="#00ff41" />}
      </ReactFlow>
    </div>
  );
}

export default function AppWrapper() {
  return (
    <ReactFlowProvider>
      <FlowSystem />
    </ReactFlowProvider>
  );
}
