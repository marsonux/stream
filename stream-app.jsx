import { useState, useRef, useEffect, useCallback } from "react";

const FONT = "https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=DM+Sans:opsz,wght@9..40,300;9..40,400;9..40,500&display=swap";

const STORAGE_KEY = "stream_memos_v1";
const CARDS_KEY   = "stream_cards_v1";
const WORKER_URL_KEY = "stream_worker_url";
const SB_URL_KEY  = "stream_sb_url";
const SB_KEY_KEY  = "stream_sb_key";

function loadMemos() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)||"[]").map(m=>({...m,ts:new Date(m.ts)})); } catch { return []; }
}
function saveMemos(m) { localStorage.setItem(STORAGE_KEY,JSON.stringify(m)); }
function loadCards() { try { return JSON.parse(localStorage.getItem(CARDS_KEY)||"[]"); } catch { return []; } }
function saveCards(c) { localStorage.setItem(CARDS_KEY,JSON.stringify(c)); }

const today = new Date();
const d = (days,hrs=0) => { const dt=new Date(today); dt.setDate(dt.getDate()-days); dt.setHours(dt.getHours()-hrs); return dt; };
const SEED = [
  { id:"s1", text:"오늘 뭐하지 이번 주말을 잘 보내고싶은데\n옷 사기? 등산?", ts:d(0,1), tags:["#주말","#고민"], summary:"주말 계획 고민" },
  { id:"s2", text:"Wing 리스팅 셀러가 GTIN 왜 싫어하는지 다시 생각해봐야 할 듯.", ts:d(1,3), tags:["#Wing","#UX"], summary:"GTIN 셀러 마찰" },
  { id:"s3", text:"마가릿 온보딩 첫 화면 — 너무 설명적이지 않아야 함. 감정부터.", ts:d(2,0), tags:["#마가릿","#디자인"], summary:"마가릿 온보딩" },
  { id:"s4", text:"강남 쪽 고깃집 어디가 맛있더라. 파트너랑 주말에 가고싶다", ts:d(2,5), tags:["#식당","#주말"], summary:"강남 고깃집" },
  { id:"s5", text:"ISA 계좌 리밸런싱 해야하는데 계속 미루는중", ts:d(4,2), tags:["#투자","#할일"], summary:"ISA 리밸런싱" },
  { id:"s6", text:"디자인 시스템 토큰 구조 — MD + Figma 이중화 고민", ts:d(5,1), tags:["#Wing","#디자인시스템"], summary:"디자인 토큰 구조" },
  { id:"s7", text:"러닝 루틴 다시 잡고싶다. 아침? 저녁? 홍대 주변 코스 괜찮았는데", ts:d(7,0), tags:["#운동","#루틴"], summary:"러닝 루틴 재시작" },
];

function getDayKey(date) { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; }
function formatDate(date) {
  const diff=Math.floor((new Date()-date)/86400000);
  if(diff===0) return "오늘"; if(diff===1) return "어제";
  return `${date.getMonth()+1}월 ${date.getDate()}일`;
}
function formatTime(date) { return date.toLocaleTimeString("ko-KR",{hour:"2-digit",minute:"2-digit",hour12:false}); }
const uid = () => Math.random().toString(36).slice(2,9);

const TYPE_META = {
  insight:{ accent:"#b89a58", bg:"#1a1610", label:"인사이트", emoji:"✦" },
  todo:   { accent:"#5a9e72", bg:"#0f1a14", label:"할일",     emoji:"○" },
  pattern:{ accent:"#5a7ab8", bg:"#111520", label:"패턴",     emoji:"◈" },
  habit:  { accent:"#a05ab8", bg:"#1a1018", label:"습관",     emoji:"◎" },
};
const BAR_W=28, BAR_ONLY=22;

// ── Claude API ──
async function analyzeMemosForTags(text, workerUrl) {
  const res = await fetch(`${workerUrl}/analyze`, {
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({ text })
  });
  const data=await res.json();
  return JSON.parse((data.content?.[0]?.text||"{}").replace(/```json|```/g,"").trim());
}
async function generateCards(memos, workerUrl) {
  const summaries=memos.map(m=>`[${getDayKey(m.ts)}] ${m.summary||m.text.slice(0,40)}`).join("\n");
  const res = await fetch(`${workerUrl}/cards`, {
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({ summaries })
  });
  const data=await res.json();
  return JSON.parse((data.content?.[0]?.text||"{}").replace(/```json|```/g,"").trim());
}

// ── Supabase ──
async function sbUpsertMemos(memos, url, key) {
  const rows = memos.map(m => ({
    id: m.id, text: m.text,
    ts: m.ts instanceof Date ? m.ts.toISOString() : m.ts,
    tags: m.tags, summary: m.summary||""
  }));
  const res = await fetch(`${url}/rest/v1/memos`, {
    method:"POST",
    headers:{ "Content-Type":"application/json", "apikey":key, "Authorization":`Bearer ${key}`, "Prefer":"resolution=merge-duplicates" },
    body: JSON.stringify(rows)
  });
  if(!res.ok) throw new Error(await res.text());
  return true;
}
async function sbFetchMemos(url, key) {
  const res = await fetch(`${url}/rest/v1/memos?select=*&order=ts.desc`, {
    headers:{ "apikey":key, "Authorization":`Bearer ${key}` }
  });
  if(!res.ok) throw new Error(await res.text());
  const data = await res.json();
  return data.map(m=>({...m, ts:new Date(m.ts)}));
}

// ── Components ──
function SettingsSheet({ onClose, workerUrl, setWorkerUrl, sbUrl, setSbUrl, sbKey, setSbKey, memos }) {
  const [localWorker, setLocalWorker] = useState(workerUrl);
  const [localUrl, setLocalUrl] = useState(sbUrl);
  const [localKey, setLocalKey] = useState(sbKey);
  const [status, setStatus] = useState(null); // null | 'syncing' | 'ok' | 'err'
  const [errMsg, setErrMsg] = useState("");

  const save = () => {
    if(localWorker) { localStorage.setItem(WORKER_URL_KEY, localWorker); setWorkerUrl(localWorker); }
    if(localUrl) { localStorage.setItem(SB_URL_KEY, localUrl); setSbUrl(localUrl); }
    if(localKey) { localStorage.setItem(SB_KEY_KEY, localKey); setSbKey(localKey); }
    onClose();
  };

  const syncNow = async () => {
    if(!localUrl||!localKey) { setErrMsg("URL과 키를 먼저 입력하세요"); setStatus("err"); return; }
    setStatus("syncing"); setErrMsg("");
    try {
      await sbUpsertMemos(memos, localUrl, localKey);
      setStatus("ok");
    } catch(e) { setErrMsg(e.message.slice(0,80)); setStatus("err"); }
  };

  const row = (label, val, setVal, placeholder, type="text") => (
    <div style={{marginBottom:16}}>
      <div style={{fontSize:11,color:"#444",letterSpacing:0.5,marginBottom:6}}>{label}</div>
      <input type={type} value={val} onChange={e=>setVal(e.target.value)} placeholder={placeholder}
        style={{width:"100%",background:"#0e0e0c",border:"1px solid #222",borderRadius:10,padding:"11px 14px",
          color:"#e4dfd5",fontSize:13,fontFamily:"'DM Sans',sans-serif",outline:"none"}}/>
    </div>
  );

  return (
    <div onClick={onClose} style={{position:"fixed",inset:0,background:"#0c0c0bdd",zIndex:100,display:"flex",alignItems:"flex-end"}}>
      <div onClick={e=>e.stopPropagation()} style={{
        width:"100%",maxWidth:480,margin:"0 auto",background:"#141412",
        borderRadius:"20px 20px 0 0",padding:"28px 24px 48px",border:"1px solid #1e1e1c",
        animation:"su 0.25s ease", maxHeight:"85vh", overflowY:"auto"
      }}>
        <style>{`@keyframes su{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}`}</style>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:28}}>
          <div style={{fontFamily:"'Instrument Serif',serif",fontSize:20,color:"#e4dfd5"}}>설정</div>
          <button onClick={onClose} style={{background:"none",border:"none",color:"#444",fontSize:18,cursor:"pointer"}}>✕</button>
        </div>

        {/* Claude API */}
        <div style={{fontSize:10,color:"#b89a58",letterSpacing:1,textTransform:"uppercase",marginBottom:14}}>Cloudflare Worker</div>
        {row("Worker URL", localWorker, setLocalWorker, "https://stream-api.your-name.workers.dev")}

        <div style={{height:1,background:"#1a1a18",margin:"20px 0"}}/>

        {/* Supabase */}
        <div style={{fontSize:10,color:"#5a7ab8",letterSpacing:1,textTransform:"uppercase",marginBottom:14}}>Supabase 백업</div>
        <div style={{fontSize:12,color:"#3a3a38",fontWeight:300,lineHeight:1.6,marginBottom:16}}>
          메모를 Supabase에 백업해두면 기기를 바꿔도 데이터가 유지돼요.<br/>
          <span style={{color:"#2a2a38"}}>테이블 이름: <code style={{color:"#5a7ab8",fontSize:11}}>memos</code></span>
        </div>
        {row("Project URL", localUrl, setLocalUrl, "https://xxxx.supabase.co")}
        {row("anon key", localKey, setLocalKey, "eyJ...")}

        {/* Sync button */}
        <button onClick={syncNow} disabled={status==="syncing"} style={{
          width:"100%",background:"none",border:`1px solid ${status==="ok"?"#5a9e72":status==="err"?"#b85a5a":"#2a2a28"}`,
          borderRadius:10,padding:"11px",color:status==="ok"?"#5a9e72":status==="err"?"#b85a5a":"#5a7ab8",
          fontSize:12,fontFamily:"'DM Sans',sans-serif",cursor:"pointer",marginBottom:8,transition:"all 0.2s"
        }}>
          {status==="syncing"?"동기화 중…":status==="ok"?"✓ 동기화 완료":status==="err"?"✕ 실패":"지금 백업하기"}
        </button>
        {errMsg && <div style={{fontSize:11,color:"#b85a5a",marginBottom:12,wordBreak:"break-all"}}>{errMsg}</div>}

        <div style={{fontSize:11,color:"#252522",marginBottom:24,lineHeight:1.6}}>
          저장 버튼을 누르면 이후 메모 입력 시 자동으로 백업돼요
        </div>

        <div style={{height:1,background:"#1a1a18",marginBottom:20}}/>

        {/* Stats */}
        <div style={{display:"flex",gap:16,marginBottom:24}}>
          <div style={{flex:1,background:"#0e0e0c",borderRadius:10,padding:"12px 14px"}}>
            <div style={{fontSize:22,color:"#e4dfd5",fontFamily:"'Instrument Serif',serif"}}>{memos.length}</div>
            <div style={{fontSize:11,color:"#333",marginTop:2}}>총 메모</div>
          </div>
          <div style={{flex:1,background:"#0e0e0c",borderRadius:10,padding:"12px 14px"}}>
            <div style={{fontSize:22,color:"#e4dfd5",fontFamily:"'Instrument Serif',serif"}}>
              {new Set(memos.map(m=>getDayKey(m.ts))).size}
            </div>
            <div style={{fontSize:11,color:"#333",marginTop:2}}>기록한 날</div>
          </div>
          <div style={{flex:1,background:"#0e0e0c",borderRadius:10,padding:"12px 14px"}}>
            <div style={{fontSize:22,color:"#e4dfd5",fontFamily:"'Instrument Serif',serif"}}>
              {[...new Set(memos.flatMap(m=>m.tags))].length}
            </div>
            <div style={{fontSize:11,color:"#333",marginTop:2}}>태그 종류</div>
          </div>
        </div>

        <button onClick={save} style={{
          width:"100%",background:"#b89a58",border:"none",borderRadius:12,
          padding:"13px",color:"#0c0c0b",fontSize:13,fontWeight:500,
          fontFamily:"'DM Sans',sans-serif",cursor:"pointer"
        }}>저장</button>
      </div>
    </div>
  );
}

function ApiKeyModal({ onSave }) {
  const [val, setVal] = useState("");
  return (
    <div style={{position:"fixed",inset:0,background:"#0c0c0b",zIndex:200,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:32}}>
      <div style={{fontFamily:"'Instrument Serif',serif",fontSize:28,color:"#e4dfd5",marginBottom:8}}>Stream</div>
      <div style={{fontSize:13,color:"#444",fontWeight:300,marginBottom:40,textAlign:"center",lineHeight:1.7}}>Cloudflare Worker URL을 입력하면<br/>AI 기능이 활성화돼요</div>
      <input placeholder="https://stream-api.your-name.workers.dev" value={val} onChange={e=>setVal(e.target.value)}
        style={{width:"100%",maxWidth:340,background:"#141412",border:"1px solid #222",borderRadius:12,padding:"14px 16px",color:"#e4dfd5",fontSize:13,fontFamily:"'DM Sans',sans-serif",outline:"none",marginBottom:12}}/>
      <button onClick={()=>{ if(val.trim()) onSave(val.trim()); }}
        style={{width:"100%",maxWidth:340,background:"#b89a58",border:"none",borderRadius:12,padding:"14px",color:"#0c0c0b",fontSize:13,fontWeight:500,fontFamily:"'DM Sans',sans-serif",cursor:"pointer"}}>
        시작하기
      </button>
      <div style={{marginTop:16,fontSize:11,color:"#2a2a28",textAlign:"center"}}>키는 이 기기에만 저장돼요</div>
    </div>
  );
}

function MemoSheet({ memo, onClose }) {
  return (
    <div onClick={onClose} style={{position:"fixed",inset:0,background:"#0c0c0bcc",zIndex:100,display:"flex",alignItems:"flex-end"}}>
      <div onClick={e=>e.stopPropagation()} style={{width:"100%",maxWidth:480,margin:"0 auto",background:"#141412",borderRadius:"20px 20px 0 0",padding:"28px 24px 52px",border:"1px solid #1e1e1c",animation:"su 0.25s ease"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:20}}>
          <div style={{fontSize:11,color:"#333"}}>{formatDate(memo.ts)} · {formatTime(memo.ts)}</div>
          <button onClick={onClose} style={{background:"none",border:"none",color:"#444",fontSize:18,cursor:"pointer"}}>✕</button>
        </div>
        <div style={{fontSize:15,lineHeight:1.75,color:"#d4cfc6",fontWeight:300,whiteSpace:"pre-wrap",wordBreak:"break-word",marginBottom:16}}>{memo.text}</div>
        <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
          {memo.tags.map(t=><span key={t} style={{fontSize:11,color:"#5a4f38",background:"#16140f",padding:"3px 8px",borderRadius:20}}>{t}</span>)}
        </div>
      </div>
    </div>
  );
}

function SwipeCard({ card, memos, onSwipe, onMemoClick, isTop, stackIndex }) {
  const dragRef=useRef(null);
  const [pos,setPos]=useState({x:0,y:0,rot:0});
  const [decision,setDecision]=useState(null);
  const [exiting,setExiting]=useState(false);
  const meta=TYPE_META[card.type]||TYPE_META.insight;
  const related=memos.filter(m=>card.relatedIds?.includes(m.id));

  const start=(cx,cy)=>{ if(!isTop) return; dragRef.current={sx:cx,sy:cy}; };
  const move=useCallback((cx,cy)=>{
    if(!dragRef.current||!isTop) return;
    const dx=cx-dragRef.current.sx,dy=cy-dragRef.current.sy;
    setPos({x:dx,y:dy,rot:dx*0.055});
    setDecision(dx>44?"save":dx<-44?"dismiss":null);
  },[isTop]);
  const end=useCallback(()=>{
    if(!dragRef.current) return; dragRef.current=null;
    if(decision==="save"||decision==="dismiss") {
      setExiting(true); setPos({x:decision==="save"?650:-650,y:-50,rot:decision==="save"?25:-25});
      setTimeout(()=>onSwipe(card.id,decision),340);
    } else { setPos({x:0,y:0,rot:0}); setDecision(null); }
  },[decision,card.id,onSwipe]);

  useEffect(()=>{
    const mm=e=>move(e.touches?e.touches[0].clientX:e.clientX,e.touches?e.touches[0].clientY:e.clientY);
    const mu=()=>end();
    window.addEventListener("mousemove",mm); window.addEventListener("mouseup",mu);
    window.addEventListener("touchmove",mm,{passive:true}); window.addEventListener("touchend",mu);
    return()=>{ window.removeEventListener("mousemove",mm); window.removeEventListener("mouseup",mu); window.removeEventListener("touchmove",mm); window.removeEventListener("touchend",mu); };
  },[move,end]);

  const scale=isTop?1:Math.max(0.92,1-stackIndex*0.04);
  const decOpacity=Math.min(1,Math.abs(pos.x)/100);

  return (
    <div onMouseDown={e=>start(e.clientX,e.clientY)} onTouchStart={e=>start(e.touches[0].clientX,e.touches[0].clientY)}
      style={{position:"absolute",width:"100%",transform:`translateX(${pos.x}px) translateY(${pos.y+stackIndex*10}px) rotate(${pos.rot}deg) scale(${scale})`,
        transition:exiting?"transform 0.34s cubic-bezier(.4,0,.2,1)":dragRef.current?"none":"transform 0.28s cubic-bezier(.4,0,.2,1)",
        cursor:isTop?"grab":"default",zIndex:10-stackIndex,userSelect:"none"}}>
      <div style={{background:meta.bg,border:`1px solid ${meta.accent}20`,borderRadius:22,padding:"26px 22px 22px",position:"relative",overflow:"hidden"}}>
        <div style={{position:"absolute",top:-30,right:-30,width:130,height:130,borderRadius:"50%",background:meta.accent,opacity:0.07,filter:"blur(35px)",pointerEvents:"none"}}/>
        {decision==="save"&&<div style={{position:"absolute",inset:0,borderRadius:22,background:"#5a9e7220",border:"2px solid #5a9e72",display:"flex",alignItems:"center",justifyContent:"center",fontSize:52,opacity:decOpacity}}>✓</div>}
        {decision==="dismiss"&&<div style={{position:"absolute",inset:0,borderRadius:22,background:"#b85a5a20",border:"2px solid #b85a5a",display:"flex",alignItems:"center",justifyContent:"center",fontSize:52,opacity:decOpacity}}>✕</div>}
        <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:18}}>
          <span style={{fontSize:14,color:meta.accent}}>{meta.emoji}</span>
          <span style={{fontSize:10,fontWeight:500,letterSpacing:1.2,color:meta.accent,textTransform:"uppercase"}}>{meta.label}</span>
        </div>
        <div style={{fontFamily:"'Instrument Serif',serif",fontSize:19,lineHeight:1.4,color:"#e4dfd5",marginBottom:10}}>{card.headline}</div>
        <div style={{fontSize:13,lineHeight:1.7,color:"#6a6560",fontWeight:300,marginBottom:18}}>{card.body}</div>
        {related.length>0&&(
          <div style={{marginBottom:16}}>
            <div style={{fontSize:10,color:"#2e2e2c",letterSpacing:0.8,marginBottom:8,textTransform:"uppercase"}}>관련 메모</div>
            {related.map(m=>(
              <div key={m.id} onClick={()=>onMemoClick(m)} style={{background:"#ffffff07",border:"1px solid #ffffff09",borderRadius:10,padding:"9px 12px",marginBottom:5,cursor:"pointer"}}>
                <div style={{fontSize:12,color:"#bbb8b2",lineHeight:1.5,fontWeight:300}}>{m.text.length>55?m.text.slice(0,55)+"…":m.text}</div>
                <div style={{fontSize:10,color:"#333",marginTop:3}}>{formatDate(m.ts)}</div>
              </div>
            ))}
          </div>
        )}
        <div style={{fontSize:12,color:meta.accent,opacity:0.7}}>→ {card.action}</div>
      </div>
    </div>
  );
}

function TabBar({ tab, setTab, cardCount, onSettings }) {
  return (
    <div style={{position:"fixed",bottom:0,left:"50%",transform:"translateX(-50%)",width:"100%",maxWidth:480,background:"linear-gradient(to top,#0c0c0b 70%,transparent)",padding:"8px 0 28px",display:"flex",justifyContent:"space-around",zIndex:50}}>
      {[
        {id:"timeline",icon:"≡",label:"타임라인"},
        {id:"cards",icon:"◈",label:`카드${cardCount>0?` ${cardCount}`:""}` },
        {id:"search",icon:"○",label:"검색"},
      ].map(t=>(
        <button key={t.id} onClick={()=>setTab(t.id)} style={{background:"none",border:"none",cursor:"pointer",display:"flex",flexDirection:"column",alignItems:"center",gap:4,padding:"8px 16px"}}>
          <span style={{fontSize:16,color:tab===t.id?"#b89a58":"#333"}}>{t.icon}</span>
          <span style={{fontSize:10,fontWeight:tab===t.id?500:300,color:tab===t.id?"#b89a58":"#333",letterSpacing:0.3}}>{t.label}</span>
        </button>
      ))}
      <button onClick={onSettings} style={{background:"none",border:"none",cursor:"pointer",display:"flex",flexDirection:"column",alignItems:"center",gap:4,padding:"8px 16px"}}>
        <span style={{fontSize:16,color:"#333"}}>⚙</span>
        <span style={{fontSize:10,fontWeight:300,color:"#333",letterSpacing:0.3}}>설정</span>
      </button>
    </div>
  );
}

// ── Main ──
export default function StreamApp() {
  const [workerUrl,setWorkerUrl] = useState(()=>localStorage.getItem(WORKER_URL_KEY)||"");
  const [sbUrl,setSbUrl]   = useState(()=>localStorage.getItem(SB_URL_KEY)||"");
  const [sbKey,setSbKey]   = useState(()=>localStorage.getItem(SB_KEY_KEY)||"");
  const [memos,setMemos]   = useState(()=>{ const m=loadMemos(); return m.length?m:SEED; });
  const [cards,setCards]   = useState(()=>loadCards());
  const [dismissed,setDismissed] = useState([]);
  const [saved,setSaved]         = useState([]);
  const [tab,setTab]       = useState("timeline");
  const [input,setInput]   = useState("");
  const [analyzing,setAnalyzing] = useState(false);
  const [genning,setGenning]     = useState(false);
  const [detailMemo,setDetailMemo] = useState(null);
  const [showSettings,setShowSettings] = useState(false);
  const [activeDayIdx,setActiveDayIdx] = useState(0);
  const [dragOffset,setDragOffset]     = useState(0);
  const [search,setSearch] = useState("");
  const dragRef = useRef(null);

  const dayDates = (() => {
    const map={};
    memos.forEach(m=>{ const k=getDayKey(m.ts); if(!map[k]) map[k]={key:k,date:new Date(m.ts),count:0}; map[k].count++; });
    return Object.values(map).sort((a,b)=>a.key.localeCompare(b.key));
  })();
  const maxCount=Math.max(...dayDates.map(d=>d.count),1);

  useEffect(()=>{ const i=dayDates.findIndex(d=>d.key===getDayKey(today)); setActiveDayIdx(i>=0?i:dayDates.length-1); },[memos.length]);

  const activeDay    = dayDates[activeDayIdx];
  const activeMemos  = activeDay?memos.filter(m=>getDayKey(m.ts)===activeDay.key).sort((a,b)=>b.ts-a.ts):[];
  const remainingCards = cards.filter(c=>!dismissed.includes(c.id)&&!saved.includes(c.id));
  const savedCards     = cards.filter(c=>saved.includes(c.id));

  const scrubStart=cx=>{ dragRef.current={sx:cx,startIdx:activeDayIdx}; };
  const scrubMove=useCallback(cx=>{
    if(!dragRef.current) return;
    const dx=dragRef.current.sx-cx, steps=Math.round(dx/BAR_W);
    setActiveDayIdx(Math.max(0,Math.min(dayDates.length-1,dragRef.current.startIdx+steps)));
    setDragOffset(-(dx-steps*BAR_W));
  },[dayDates.length]);
  const scrubEnd=()=>{ dragRef.current=null; setDragOffset(0); };

  useEffect(()=>{
    const mm=e=>scrubMove(e.touches?e.touches[0].clientX:e.clientX);
    const mu=()=>scrubEnd();
    window.addEventListener("mousemove",mm); window.addEventListener("mouseup",mu);
    window.addEventListener("touchmove",mm,{passive:true}); window.addEventListener("touchend",mu);
    return()=>{ window.removeEventListener("mousemove",mm); window.removeEventListener("mouseup",mu); window.removeEventListener("touchmove",mm); window.removeEventListener("touchend",mu); };
  },[scrubMove]);

  const submit = async () => {
    if(!input.trim()) return;
    const text=input.trim(); setInput("");
    const now=new Date();
    const tempMemo={ id:uid(), text, ts:now, tags:[], summary:text.slice(0,30) };
    const newMemos=[tempMemo,...memos];
    setMemos(newMemos); saveMemos(newMemos);

    if(workerUrl) {
      setAnalyzing(true);
      try {
        const result=await analyzeMemosForTags(text,workerUrl);
        const updated=newMemos.map(m=>m.id===tempMemo.id?{...m,tags:result.tags||[],summary:result.summary||m.summary}:m);
        setMemos(updated); saveMemos(updated);
        // Supabase 자동 백업
        if(sbUrl&&sbKey) { try { await sbUpsertMemos([updated[0]],sbUrl,sbKey); } catch(e){ console.warn("SB sync:",e); } }
        const newCount=updated.filter(m=>!SEED.find(s=>s.id===m.id)).length;
        if(newCount>0&&newCount%3===0) {
          setGenning(true);
          try { const r=await generateCards(updated.slice(0,12),workerUrl); if(r.cards){ const nc=r.cards.map(c=>({...c,id:uid()})); setCards(nc); saveCards(nc); setDismissed([]); setSaved([]); } } catch(e){}
          setGenning(false);
        }
      } catch(e){}
      setAnalyzing(false);
    }
  };

  const manualGenerateCards=async()=>{
    if(!workerUrl||genning) return; setGenning(true);
    try { const r=await generateCards(memos.slice(0,12),workerUrl); if(r.cards){ const nc=r.cards.map(c=>({...c,id:uid()})); setCards(nc); saveCards(nc); setDismissed([]); setSaved([]); setTab("cards"); } } catch(e){}
    setGenning(false);
  };

  const onSwipe=(id,action)=>{ if(action==="save") setSaved(p=>[...p,id]); else setDismissed(p=>[...p,id]); };
  const searchResults=search.trim()?memos.filter(m=>m.text.toLowerCase().includes(search.toLowerCase())||m.tags.some(t=>t.toLowerCase().includes(search.toLowerCase()))):[];
  const centerLeft=`calc(50% - ${activeDayIdx*BAR_W+BAR_ONLY/2}px + ${dragOffset}px)`;

  if(!workerUrl) return (<><link rel="stylesheet" href={FONT}/><ApiKeyModal onSave={k=>{ localStorage.setItem(WORKER_URL_KEY,k); setWorkerUrl(k); }}/></>);

  return (
    <>
      <link rel="stylesheet" href={FONT}/>
      <style>{`
        *,*::before,*::after{box-sizing:border-box;margin:0;padding:0;}
        body{background:#0c0c0b;}
        .app{min-height:100vh;background:#0c0c0b;color:#e4dfd5;font-family:'DM Sans',sans-serif;max-width:480px;margin:0 auto;display:flex;flex-direction:column;}
        .header{padding:52px 24px 10px;display:flex;align-items:center;justify-content:space-between;}
        .pip{width:5px;height:5px;border-radius:50%;background:#b89a58;}
        .htitle{font-family:'Instrument Serif',serif;font-size:26px;letter-spacing:-0.3px;margin-left:10px;}
        .gen-btn{background:none;border:1px solid #222;border-radius:20px;padding:6px 12px;color:#555;font-size:11px;font-family:'DM Sans',sans-serif;cursor:pointer;transition:all 0.2s;}
        .gen-btn:hover{border-color:#b89a58;color:#b89a58;} .gen-btn:disabled{opacity:.4;cursor:default;}
        .daylabel{padding:4px 24px 20px;display:flex;align-items:baseline;gap:8px;}
        .daylabel-d{font-family:'Instrument Serif',serif;font-style:italic;font-size:19px;color:#b89a58;}
        .daylabel-c{font-size:11px;color:#2e2e2c;font-weight:300;}
        .memo-list{flex:1;padding:0 24px;overflow-y:auto;padding-bottom:210px;}
        .memo-card{padding:15px 0;border-bottom:1px solid #141412;animation:fu .25s ease;cursor:pointer;}
        @keyframes fu{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:none}}
        .memo-text{font-size:15px;line-height:1.72;color:#ccc8be;font-weight:300;white-space:pre-wrap;word-break:break-word;}
        .memo-meta{margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;align-items:center;}
        .memo-time{font-size:11px;color:#2a2a28;}
        .memo-tag{font-size:10px;color:#5a4f38;background:#141208;padding:2px 6px;border-radius:20px;}
        .bottom{position:fixed;bottom:0;left:50%;transform:translateX(-50%);width:100%;max-width:480px;padding-bottom:72px;background:linear-gradient(to top,#0c0c0b 80%,transparent);}
        .input-row{margin:0 16px 12px;background:#131312;border:1px solid #1e1e1c;border-radius:14px;padding:12px 14px;display:flex;gap:10px;align-items:flex-end;}
        .input-row textarea{flex:1;background:transparent;border:none;outline:none;resize:none;font-family:'DM Sans',sans-serif;font-size:14px;font-weight:300;color:#e4dfd5;line-height:1.6;min-height:20px;max-height:100px;overflow-y:auto;}
        .input-row textarea::placeholder{color:#272725;}
        .send-btn{width:28px;height:28px;border-radius:50%;background:#b89a58;border:none;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;transition:opacity .15s,transform .1s;}
        .send-btn:hover{opacity:.85;} .send-btn:active{transform:scale(.9);}
        .send-btn svg{width:12px;height:12px;fill:#0c0c0b;}
        .scrub-shell{position:relative;height:44px;overflow:hidden;cursor:grab;user-select:none;}
        .scrub-shell:active{cursor:grabbing;}
        .scrub-bars{position:absolute;bottom:6px;display:flex;align-items:flex-end;gap:6px;will-change:left;}
        .s-bar{width:${BAR_ONLY}px;border-radius:3px 3px 1px 1px;flex-shrink:0;}
        .scrub-needle{position:absolute;left:50%;bottom:0;transform:translateX(-50%);width:2px;height:100%;background:#b89a58;border-radius:2px;pointer-events:none;z-index:3;}
        .scrub-needle::before{content:'';position:absolute;top:4px;left:50%;transform:translateX(-50%);width:6px;height:6px;border-radius:50%;background:#b89a58;}
        .fade-l,.fade-r{position:absolute;top:0;bottom:0;width:64px;pointer-events:none;z-index:2;}
        .fade-l{left:0;background:linear-gradient(to right,#0c0c0b,transparent);}
        .fade-r{right:0;background:linear-gradient(to left,#0c0c0b,transparent);}
        .card-stage{position:relative;margin:0 20px;min-height:460px;}
        .swipe-hint{display:flex;justify-content:space-between;padding:14px 24px 0;}
        .hint{font-size:11px;color:#252522;}
        .done-state{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:60px 24px;}
        .search-wrap{padding:0 20px;flex:1;overflow-y:auto;padding-bottom:120px;}
        .search-input{width:100%;background:#131312;border:1px solid #1e1e1c;border-radius:12px;padding:12px 16px;color:#e4dfd5;font-family:'DM Sans',sans-serif;font-size:14px;font-weight:300;outline:none;margin-bottom:20px;display:block;}
        .search-input::placeholder{color:#272725;}
        .search-result{padding:14px 0;border-bottom:1px solid #141412;cursor:pointer;}
        .sr-text{font-size:14px;line-height:1.65;color:#9a9690;font-weight:300;white-space:pre-wrap;}
        .sr-meta{margin-top:6px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;}
        .empty{text-align:center;color:#252522;font-size:13px;font-weight:300;padding:48px 0;}
      `}</style>

      <div className="app">
        <div className="header">
          <div style={{display:"flex",alignItems:"center"}}>
            <div className="pip"/><div className="htitle">Stream</div>
          </div>
          <button className="gen-btn" disabled={genning} onClick={manualGenerateCards}>
            {genning?"생성 중…":"AI 카드 생성"}
          </button>
        </div>

        {tab==="timeline" && <>
          <div className="daylabel">
            <span className="daylabel-d">{activeDay?formatDate(activeDay.date):""}</span>
            <span className="daylabel-c">{activeMemos.length}개</span>
          </div>
          <div className="memo-list">
            {activeMemos.length===0&&<div className="empty">이 날엔 메모가 없어요</div>}
            {activeMemos.map(m=>(
              <div className="memo-card" key={m.id} onClick={()=>setDetailMemo(m)}>
                <div className="memo-text">{m.text}</div>
                <div className="memo-meta">
                  <span className="memo-time">{formatTime(m.ts)}</span>
                  {m.tags.map(t=><span key={t} className="memo-tag">{t}</span>)}
                  {analyzing&&m.id===memos[0]?.id&&<span style={{fontSize:10,color:"#b89a5855",fontStyle:"italic"}}>분석 중…</span>}
                </div>
              </div>
            ))}
          </div>
          <div className="bottom">
            <div className="input-row">
              <textarea placeholder="지금 생각나는 거 그냥 써요" value={input}
                onChange={e=>{ setInput(e.target.value); e.target.style.height="auto"; e.target.style.height=Math.min(e.target.scrollHeight,100)+"px"; }}
                onKeyDown={e=>{ if(e.key==="Enter"&&(e.metaKey||e.ctrlKey)) submit(); }} rows={1}/>
              <button className="send-btn" onClick={submit}><svg viewBox="0 0 24 24"><path d="M2 21l21-9L2 3v7l15 2-15 2z"/></svg></button>
            </div>
            <div className="scrub-shell" onMouseDown={e=>scrubStart(e.clientX)} onTouchStart={e=>scrubStart(e.touches[0].clientX)}>
              <div className="scrub-bars" style={{left:centerLeft}}>
                {dayDates.map((d,i)=>{ const dist=Math.abs(i-activeDayIdx),h=Math.max(5,(d.count/maxCount)*30);
                  return <div key={d.key} className="s-bar" style={{height:h,background:i===activeDayIdx?"#b89a58":dist<=1?"#2a2926":"#181714",opacity:Math.max(0.2,1-dist*0.12)}}/>; })}
              </div>
              <div className="fade-l"/><div className="fade-r"/><div className="scrub-needle"/>
            </div>
          </div>
        </>}

        {tab==="cards" && <>
          {remainingCards.length===0?(
            <div className="done-state">
              <div style={{fontSize:36,color:"#b89a5844"}}>✦</div>
              <div style={{fontFamily:"'Instrument Serif',serif",fontSize:22,color:"#e4dfd5"}}>{cards.length===0?"카드가 없어요":"오늘 카드 완료"}</div>
              <div style={{fontSize:13,color:"#2e2e2c",fontWeight:300,textAlign:"center",lineHeight:1.7}}>{cards.length===0?"메모를 쌓으면\nAI가 카드를 만들어줘요":"메모가 더 쌓이면\n새 카드가 생성돼요"}</div>
              {savedCards.length>0&&<div style={{marginTop:24,width:"100%",padding:"0 8px"}}>
                <div style={{fontSize:10,color:"#333",letterSpacing:0.8,marginBottom:12,textTransform:"uppercase"}}>저장된 카드</div>
                {savedCards.map(c=>{ const meta=TYPE_META[c.type]||TYPE_META.insight; return (
                  <div key={c.id} style={{background:"#141412",border:"1px solid #1e1e1c",borderRadius:14,padding:"16px",marginBottom:10}}>
                    <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:8}}>
                      <span style={{fontSize:12,color:meta.accent}}>{meta.emoji}</span>
                      <span style={{fontSize:10,color:meta.accent,letterSpacing:1,textTransform:"uppercase"}}>{meta.label}</span>
                    </div>
                    <div style={{fontFamily:"'Instrument Serif',serif",fontSize:16,color:"#e4dfd5",marginBottom:6}}>{c.headline}</div>
                    <div style={{fontSize:12,color:"#555",fontWeight:300,lineHeight:1.6}}>{c.body}</div>
                    <button style={{marginTop:10,background:"none",border:"1px solid #222",borderRadius:8,padding:"6px 12px",color:meta.accent,fontSize:11,fontFamily:"'DM Sans',sans-serif",cursor:"pointer"}}>{c.action}</button>
                  </div>); })}
              </div>}
            </div>
          ):(
            <>
              <div style={{padding:"0 24px 20px",fontSize:11,color:"#2e2e2c"}}>{remainingCards.length}개 남음</div>
              <div className="card-stage">
                {remainingCards.slice(0,3).map((card,i)=>(
                  <SwipeCard key={card.id} card={card} memos={memos} onSwipe={onSwipe} onMemoClick={setDetailMemo} isTop={i===0} stackIndex={i}/>
                )).reverse()}
              </div>
              <div className="swipe-hint"><div className="hint">← 무시</div><div className="hint">저장 →</div></div>
            </>
          )}
        </>}

        {tab==="search" && (
          <div className="search-wrap">
            <input className="search-input" placeholder="키워드 또는 #태그 검색" value={search} onChange={e=>setSearch(e.target.value)}/>
            {!search.trim()&&<div className="empty">검색어를 입력하세요</div>}
            {search.trim()&&searchResults.length===0&&<div className="empty">결과가 없어요</div>}
            {searchResults.map(m=>(
              <div key={m.id} className="search-result" onClick={()=>setDetailMemo(m)}>
                <div className="sr-text">{m.text.length>80?m.text.slice(0,80)+"…":m.text}</div>
                <div className="sr-meta">
                  <span className="memo-time">{formatDate(m.ts)}</span>
                  {m.tags.map(t=><span key={t} className="memo-tag">{t}</span>)}
                </div>
              </div>
            ))}
          </div>
        )}

        <TabBar tab={tab} setTab={setTab} cardCount={remainingCards.length} onSettings={()=>setShowSettings(true)}/>
      </div>

      {detailMemo&&<MemoSheet memo={detailMemo} onClose={()=>setDetailMemo(null)}/>}
      {showSettings&&<SettingsSheet onClose={()=>setShowSettings(false)} workerUrl={workerUrl} setWorkerUrl={setWorkerUrl} sbUrl={sbUrl} setSbUrl={setSbUrl} sbKey={sbKey} setSbKey={setSbKey} memos={memos}/>}
    </>
  );
}
