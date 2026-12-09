// Copyright 2026 Matryxx LLC
// SPDX-License-Identifier: Apache-2.0
import React,{useState} from 'react';
import './RecursiveAurora.css';
const agents=[['Prime','Orchestration'],['Oracle','Research'],['Architect','Engineering'],['Dreamer','Memory replay'],['Sentinel','Verification'],['Evolution','Optimization'],['Historian','Telemetry'],['Distribution','Knowledge access']];
export default function RecursiveAurora({health,onRefresh,loading}){
 const [active,setActive]=useState(0);
 const [motion,setMotion]=useState(true);
 return <section className="ra" aria-label="Recursive intelligence explorer">
 <header><div><small>GANESH ∞ / COGNITIVE EXPLORER</small><h2>Recursive intelligence</h2><p>Conceptual architecture · not live agent activity</p></div><button onClick={onRefresh} disabled={loading}>{loading?'Refreshing…':'Refresh telemetry'}</button></header>
 <div className="ra-layout"><div className={'ra-orbit '+(motion?'ra-motion':'')}><svg viewBox="0 0 360 360" aria-hidden="true"><defs><linearGradient id="ra-gradient"><stop stopColor="#00e5ff"/><stop offset="1" stopColor="#d946ef"/></linearGradient></defs>{Array.from({length:12},(_,i)=><ellipse key={i} cx="180" cy="180" rx={45+i*8} ry={25+i*7} transform={'rotate('+i*15+' 180 180)'} fill="none" stroke="url(#ra-gradient)" opacity=".35"/>)}<circle cx="180" cy="180" r="35" fill="#102638" stroke="#67e8f9"/><text x="180" y="185" fill="#e0faff" textAnchor="middle" fontSize="14">GANESH</text></svg></div>
 <div><div className="ra-agents" aria-label="Cognitive agents">{agents.map(([name],i)=><button key={name} aria-pressed={active===i} onClick={()=>setActive(i)}>{name}</button>)}</div><h3>{agents[active][0]}</h3><p>{agents[active][1]} · proposed role; execution telemetry unavailable.</p><button aria-pressed={motion} onClick={()=>setMotion(v=>!v)}>{motion?'Pause animation':'Resume animation'}</button><p>Health endpoint: {health?'Response received':'Unavailable'}. Learning scores: unavailable.</p><a href="https://github.com/gothamgodzilla/ganesh-ai-brain">Public source repository</a></div></div></section>;
}
