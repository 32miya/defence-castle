/* 世界さんぽディフェンス（タワー配置型） 本体
   世界さんぽの3Dマップ（各名所の index.html）の上で動く。そのページは ?td のときだけ
   window.__sekai（three.js の場面・カメラ・地面の高さなど）を用意してこのファイルを読み、毎フレーム SekaiTD.frame(dt) を呼ぶ。
   ・軽量版マップ: 戦う範囲から外れた三角形・木を捨て、人を消す。影は一度だけ描く
   ・敵: 低ポリゴンのモデルをインスタンシングでまとめて描く（種類ごとに1〜3回の描画で全員）
   ・遊び: 塔5種（Lv3で2つの道から選ぶ）・城壁・技3つ（流星・凍てつく風・援軍）、特技を持つ魔物と精鋭、作戦のある波、
           点数（コンボ・無傷の波・早呼び）、難易度4段階（?diff=easy|normal|hard|nightmare）、無限モード（?endless）
   ・操作: 1本指でカメラを動かす、2本指で拡大・回転、タップで塔を建てる・強化する
   ・負荷テスト: ?td&bench */
(function(){
'use strict';
const HOST=window.__sekai, THREE=window.THREE, ST=window.SekaiTDStages;
const QS=new URLSearchParams(location.search);
const MAP=(window.SekaiTDMaps||{})[window.TD_MAP||QS.get('map')];
if(!HOST||!THREE||!MAP||!ST){ console.warn('td: not ready'); return; }
const SRC=(document.currentScript&&document.currentScript.src)||'';
const BASE=SRC?SRC.replace(/[^/]*$/,''):'/defence-castle/world/';
const HOME=window.TD_GAME_URL||ST.HOME;
const STAGE_I=Math.max(0,ST.STAGES.findIndex(s=>s.id===MAP.id));
const BENCH=QS.has('bench');
const isTouch=matchMedia('(pointer:coarse)').matches;
const {scene,camera,renderer}=HOST;
const $=id=>document.getElementById(id);
const V3=(x,y,z)=>new THREE.Vector3(x,y,z);
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const rand=(a,b)=>a+(b-a)*Math.random();
const fmt=n=>Math.round(n).toLocaleString('ja-JP');
let SV={}; try{ SV=JSON.parse(localStorage.getItem(ST.SAVE)||'{}'); }catch(e){}
function save(){ try{ localStorage.setItem(ST.SAVE,JSON.stringify(SV)); }catch(e){} }
const OPT=Object.assign({sound:true,light:false},SV.opt||{});
const CLEARED=!!((SV.stages||{})[MAP.id]||{}).cleared||QS.has('all');

/* ================= 難易度 ================= */
const DIFFS={
  easy:     {name:'やさしい', hp:.75,cnt:.85,gold:1.15,lives:25,score:.6, elite:0},
  normal:   {name:'ふつう',   hp:1,  cnt:1,  gold:1,   lives:20,score:1,  elite:.04},
  hard:     {name:'むずかしい',hp:1.3,cnt:1.12,gold:.95,lives:15,score:1.5,elite:.09},
  nightmare:{name:'悪夢',     hp:1.75,cnt:1.25,gold:.9,lives:10,score:2.2,elite:.16}
};
let DK=QS.get('diff')||SV.diff||'normal'; if(!DIFFS[DK]) DK='normal';
let D=DIFFS[DK];
let ENDLESS=QS.has('endless')&&CLEARED;

/* ================= 塔（Lv1・Lv2 と、Lv3 は a/b の2つの道から選ぶ） ================= */
const TW={
  archer:{name:'弓の塔',desc:'速く射る。空も撃てる',good:'空・すばやい敵',bad:'盾兵・骸骨兵・霊体',air:true,proj:'arrow',modes:['first','strong','air'],
    lv:[{cost:70,dmg:14,rate:.7,range:25},{cost:65,dmg:24,rate:.62,range:27}],
    br:{a:{name:'連射の塔',desc:'矢の雨。数の多い敵に',cost:110,dmg:21,rate:.25,range:28},
        b:{name:'狙撃の塔',desc:'遠くの固い敵を一撃。鎧を半分通す',cost:120,dmg:135,rate:1.7,range:46,pierce:.5}}},
  catapult:{name:'投石機',desc:'群れをまとめて砕く。空は撃てない',good:'固まった群れ',bad:'空・霊体',air:false,proj:'stone',modes:['first','strong','crowd'],
    lv:[{cost:110,dmg:42,rate:3,range:34,min:8,splash:5.5},{cost:100,dmg:68,rate:2.8,range:37,min:8,splash:6.5}],
    br:{a:{name:'火炎の投石機',desc:'燃える床を残す',cost:150,dmg:82,rate:2.6,range:39,min:8,splash:7,fire:{r:5.5,dps:24,t:4}},
        b:{name:'氷の投石機',desc:'当たった群れをほとんど止める',cost:140,dmg:62,rate:2.4,range:39,min:8,splash:8.5,slow:.65,slowT:2.6}}},
  mage:{name:'魔法の塔',desc:'鎧を通す。当たると遅くなる',good:'盾兵・霊体・鎧の厚い敵',bad:'数の多い群れ',air:true,magic:true,proj:'bolt',modes:['first','strong','air'],
    lv:[{cost:120,dmg:18,rate:1.1,range:22,slow:.4,slowT:1.6},{cost:110,dmg:30,rate:1,range:24,slow:.45,slowT:1.8}],
    br:{a:{name:'雷の塔',desc:'稲妻が4体に連鎖する',cost:160,dmg:44,rate:.9,range:26,slow:.3,slowT:1,chain:4},
        b:{name:'呪いの塔',desc:'呪われた敵は受ける傷が4割増える',cost:160,dmg:32,rate:.95,range:28,slow:.35,slowT:1.5,curse:.4,curseT:4}}},
  banner:{name:'軍旗の塔',desc:'まわりの塔の威力を上げる',good:'塔が集まる所',bad:'自分では攻撃しない',aura:true,
    lv:[{cost:130,range:16,buff:.2,haste:0},{cost:110,range:18,buff:.3,haste:.1}],
    br:{a:{name:'王の軍旗',desc:'威力・速さを大きく上げる',cost:160,range:20,buff:.45,haste:.15},
        b:{name:'鷹の軍旗',desc:'射程も伸ばす',cost:150,range:22,buff:.25,haste:.1,reach:.2}}},
  mine:{name:'金鉱',desc:'波のはじめに金貨を生む',good:'早めに建てるほど得',bad:'守りには役立たない',income:true,
    lv:[{cost:150,inc:30},{cost:130,inc:55}],
    br:{a:{name:'金脈',desc:'たくさん掘れる',cost:180,inc:95},b:{name:'宝物庫',desc:'貯めた金貨に利子が増える',cost:160,inc:60,interest:.04}}},
  wall:{name:'城壁',desc:'道をふさぐ。壊すまで敵は進めない（空の敵・霊体は越える）',wall:true,
    lv:[{cost:60,hp:320},{cost:60,hp:700},{cost:100,hp:1300}]}
};
const TW_ORDER=['archer','catapult','mage','banner','mine'];
const MODE_NAME={first:'先頭',strong:'固い敵',air:'空優先',crowd:'群れ'};
function TS(t){ const T=TW[t.type]; return t.br?T.br[t.br]:T.lv[t.lv]; }
function tname(t){ return t.br?TW[t.type].br[t.br].name:TW[t.type].name; }

/* ================= 魔物 ================= */
const GS=2.2;   /* 見やすいように敵は実物より大きく */
const EN={
  goblin:  {name:'ゴブリン',   hp:38,  spd:6,   armor:0,gold:8,  core:1, atk:8,  size:1,   score:10},
  wolf:    {name:'魔狼',       hp:58,  spd:9.5, armor:0,gold:10, core:1, atk:10, size:1.05,score:15},
  orc:     {name:'オーク',     hp:135, spd:4.4, armor:3,gold:15, core:2, atk:16, size:1.25,score:30},
  skeleton:{name:'骸骨兵',     hp:95,  spd:5,   armor:1,gold:12, core:1, atk:12, size:1.05,score:25,arrowRes:.5,tag:'矢が効きにくい'},
  troll:   {name:'トロル',     hp:500, spd:3,   armor:6,gold:45, core:3, atk:45, size:1.9, score:120},
  shield:  {name:'盾兵',       hp:105, spd:4.6, armor:2,gold:14, core:1, atk:14, size:1.15,score:40,shield:60,tag:'盾',tip:'大きな盾が矢と石を受け止める。魔法なら盾ごと割れる'},
  ghost:   {name:'霊体',       hp:62,  spd:5.3, armor:0,gold:14, core:1, atk:0,  size:1.1, score:45,ghost:true,tag:'魔法のみ',tip:'矢も石も効かず、城壁もすり抜ける。魔法の塔と流星で倒そう'},
  healer:  {name:'回復僧',     hp:90,  spd:4.2, armor:1,gold:18, core:1, atk:8,  size:1.1, score:60,heal:{r:10,amt:.1,cd:2.8},tag:'回復',tip:'まわりの魔物の傷を治す。群れの中で先に倒そう（狙い：固い敵 も有効）'},
  slime:   {name:'分裂スライム',hp:120,spd:4,   armor:0,gold:6,  core:1, atk:10, size:1.25,score:30,split:2,tag:'分裂',tip:'倒すと2匹の小スライムに分かれる。範囲攻撃でまとめて'},
  slimelet:{name:'小スライム', hp:36,  spd:6.2, armor:0,gold:3,  core:1, atk:5,  size:.7,  score:10,model:'slime'},
  thrower: {name:'投石オーク', hp:160, spd:4,   armor:3,gold:22, core:2, atk:16, size:1.3, score:70,throwT:6,throwR:24,tag:'塔を止める',tip:'近くの塔に岩を投げて3秒止める。射程の長い塔で先に倒そう'},
  rider:   {name:'狼騎兵',     hp:95,  spd:8.5, armor:1,gold:16, core:1, atk:10, size:1.15,score:50,jump:true,tag:'壁を跳ぶ',tip:'城壁を一度だけ飛び越える。壁の後ろにも塔を'},
  ogre:    {name:'オーガの王', hp:2800,spd:2.4, armor:8,gold:250,core:10,atk:130,size:2.8, score:1500,boss:true,tip:'ときどき吠えて仲間を速くし、弱ると手下を呼ぶ'},
  bat:     {name:'大コウモリ', hp:34,  spd:7.5, armor:0,gold:9,  core:1, size:1.1,air:true,alt:-4,score:15},
  wyvern:  {name:'ワイバーン', hp:260, spd:5,   armor:2,gold:36, core:3, size:2,  air:true,alt:2,score:90},
  dragon:  {name:'黒竜',       hp:4600,spd:3,   armor:6,gold:250,core:9,size:4.2,air:true,alt:8,boss:true,score:3000,tip:'火を吐いて真下の塔を止め、弱ると群れを呼ぶ'}
};
const ELITE={fast:{name:'疾風',tip:'速い'},tough:{name:'鉄壁',tip:'固い'},regen:{name:'再生',tip:'傷が治る'}};
/* ステージごとに初めて出てくる魔物 */
const INTRO=[['shield','healer'],['ghost'],['slime','rider'],['thrower']];
const AVAIL=new Set(['goblin','wolf','orc','skeleton','troll','bat','wyvern']); for(let i=0;i<=STAGE_I;i++) for(const t of INTRO[i]||[]) AVAIL.add(t);
const NEWHERE=INTRO[STAGE_I]||[];
const has=t=>AVAIL.has(t), alt=(t,f)=>has(t)?t:f;

/* 決まった乱数（同じステージは毎回同じ波＝点数を比べられる） */
function rng32(a){ return ()=>{ a|=0; a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }
let seed=0; for(const ch of MAP.id) seed=(seed*31+ch.charCodeAt(0))|0;
const RNG=rng32(seed);
const BOSS=MAP.boss==='dragon'?'dragon':'ogre';
/* 波: {name, kind, q:[[敵, 数, ルート(g0,g1=地上の1・2本目, air=空), 間隔(秒), 開始の遅れ(秒), {elite,name}]]} */
function makeWaves(){ const sw=RNG()<.5,A=sw?'g1':'g0',B=sw?'g0':'g1',P=()=>RNG()<.5?A:B;
  return [
    {name:'様子見',q:[['goblin',10,A,1.1]]},
    {name:'二手',q:[['goblin',7,B,1],[alt('shield','goblin'),has('shield')?3:6,A,1.6,4]]},
    {name:'速攻',kind:'rush',q:[['wolf',8,B,.85],[alt('rider','goblin'),has('rider')?4:10,A,1.2,3]]},
    {name:'空と陸',q:[['orc',5,A,1.8],[alt('shield','orc'),4,B,1.6,2],['bat',6,'air',1.2,5]]},
    {name:'小ボス',q:[['troll',1,A,1,0,{elite:'tough',name:'トロルの頭'}],[alt('healer','orc'),2,A,1.2,1.5],['skeleton',8,B,1.1,2]]},
    {name:'静かな波',kind:'calm',q:[['skeleton',6,B,1.4],[alt('ghost','skeleton'),4,A,1.6,3]]},
    {name:'怒涛',kind:'rush',q:[['goblin',18,A,.45],[alt('slime','goblin'),has('slime')?6:12,B,.8,1],['wolf',8,P(),.5,6]]},
    {name:'挟み撃ち',q:[['orc',8,A,1.1],['orc',8,B,1.1],['wyvern',3,'air',3,4],[alt('thrower','troll'),2,P(),4,6]]},
    {name:'精鋭部隊',kind:'elite',q:[[alt('shield','orc'),6,A,1.2,0,{elite:'rand'}],[alt('healer','orc'),3,A,1.5,2],['troll',2,B,4,3,{elite:'rand'}],['skeleton',10,B,.9,1],['bat',10,'air',.7,5],[alt('ghost','wolf'),4,P(),1.2,8]]},
    {name:'決戦',kind:'boss',q:[[BOSS,1,BOSS==='dragon'?'air':A,1,0],['goblin',16,A,.6,2],['orc',8,B,1.2],['wyvern',2,'air',5,10],['wolf',10,B,.7,14],[alt('healer','orc'),2,A,2,4]]}
  ]; }
const WAVES=makeWaves();
/* 無限モードの波（11波目から。だんだん強く、5波ごとに大将） */
function endlessWave(i){ const r=rng32(seed+i*977),k=1+(i-9)*.16,A=r()<.5?'g0':'g1',B=A==='g0'?'g1':'g0',pick=a=>a[Math.floor(r()*a.length)];
  const kinds=[
    {name:'大群',kind:'rush',q:[['goblin',20,A,.4],[alt('slime','goblin'),8,B,.7],['wolf',10,A,.5,5]]},
    {name:'空襲',q:[['bat',16,'air',.6],['wyvern',4,'air',2.5,3],['orc',8,A,1.2]]},
    {name:'鉄の行列',q:[[alt('shield','orc'),10,A,1],['troll',3,B,3,2],[alt('healer','orc'),4,A,1.5,4]]},
    {name:'亡霊の夜',q:[[alt('ghost','skeleton'),10,B,.9],['skeleton',12,A,.8],['bat',8,'air',1,4]]},
    {name:'挟み撃ち',q:[['orc',10,A,1],['orc',10,B,1],[alt('thrower','troll'),3,A,3,4],[alt('rider','wolf'),6,B,1,6]]}];
  const w=JSON.parse(JSON.stringify(pick(kinds))); for(const q of w.q) q[1]=Math.round(q[1]*k);
  if((i+1)%5===0){ w.name='大将'; w.kind='boss'; w.q.unshift([(i/5)%2?'dragon':'ogre',1,(i/5)%2?'air':A,1,0]); }
  if(i>=14) for(const q of w.q) if(!EN[q[0]].boss) q[5]={elite:'rand'};
  return w; }
function waveAt(i){ return i<WAVES.length?WAVES[i]:endlessWave(i); }
/* ステージが進むほど強く多く（そのぶん金貨も増える）。名所ごとに空の敵の多さ（airMul）を変えられる */
const HP_MUL=1+.09*STAGE_I, CNT_MUL=1+.04*STAGE_I, GOLD_MUL=1+.06*STAGE_I, AIR_MUL=MAP.airMul||1;
const NEXT_WAIT=Math.round(clamp(Math.max(...Object.values(MAP.routes).filter(r=>!r.air).map(r=>{ let L=0; for(let i=1;i<r.pts.length;i++) L+=Math.hypot(r.pts[i][0]-r.pts[i-1][0],r.pts[i][1]-r.pts[i-1][1]); return L; }))/6*.65,32,55));
/* 技 */
const SK={
  met:{name:'流星',cd:40,r:9,dmg:200*HP_MUL,tip:'地面をタップ。地上の群れを焼き払う'},
  ice:{name:'凍風',cd:55,t:3.5,slow:.85,tip:'すべての魔物をほとんど止める'},
  kn:{name:'援軍',cd:50,t:15,hp:420*HP_MUL,dps:26*HP_MUL,tip:'道の上をタップ。騎士が15秒道をふさぐ'}
};
/* ================= 道 ================= */
const ROUTES={};
for(const k in MAP.routes){ const r=Object.assign({key:k},MAP.routes[k]); const P=r.pts,L=[0];
  for(let i=1;i<P.length;i++) L.push(L[i-1]+Math.hypot(P[i][0]-P[i-1][0],P[i][1]-P[i-1][1]));
  r.L=L; r.len=L[L.length-1];
  /* 高さの表（1mごと）。地上の道は橋や段の上も拾う */
  const n=Math.ceil(r.len)+1; r.H=new Float32Array(n);
  for(let i=0;i<n;i++){ const p=rawAt(r,i); r.H[i]=r.air?p[2]:Math.max(p[2],HOST.hy(p[0],p[1],p[2]+1.6)); }
  ROUTES[k]=r; }
const GROUND=(MAP.ground||Object.keys(ROUTES).filter(k=>!ROUTES[k].air)).map(k=>ROUTES[k]);
const AIR=Object.values(ROUTES).find(r=>r.air);
function rawAt(r,s){ const P=r.pts,L=r.L; s=clamp(s,0,r.len); let k=0; while(k<L.length-2&&L[k+1]<s) k++; const t=(s-L[k])/((L[k+1]-L[k])||1),a=P[k],b=P[k+1]; return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t,k]; }
/* 敵の位置（k は前回の区間。前へ進むだけなので先頭から探さない） */
function routePos(r,s,e){ const P=r.pts,L=r.L; let k=e.k||0; while(k<L.length-2&&L[k+1]<s) k++; e.k=k; const a=P[k],b=P[k+1],d=(L[k+1]-L[k])||1,t=clamp((s-L[k])/d,0,1);
  const dx=(b[0]-a[0])/d,dz=(b[1]-a[1])/d; e.hd=Math.atan2(dx,dz);
  const i=clamp(s,0,r.len),i0=Math.floor(i),f=i-i0,H=r.H;
  e.x=a[0]+(b[0]-a[0])*t+dz*e.off; e.z=a[1]+(b[1]-a[1])*t-dx*e.off; e.y=H[Math.min(H.length-1,i0)]*(1-f)+H[Math.min(H.length-1,i0+1)]*f; }
function nearestS(r,x,z){ let best=1e9,bs=0; for(let s=0;s<=r.len;s+=.5){ const p=rawAt(r,s),d=Math.hypot(p[0]-x,p[1]-z); if(d<best){ best=d; bs=s; } } return [bs,best]; }

/* ================= 状態 ================= */
const G={gold:0,lives:0,maxLives:0,wave:-1,queue:[],t:0,speed:1,paused:false,started:false,over:false,
  nextT:-1,spawnDone:true,cd:{met:0,ice:0,kn:0},arm:null,kills:0,leaked:0,spent:0,
  score:0,combo:0,comboT:9,maxCombo:0,perfect:0,leakWave:0,early:0,sc:{kill:0,combo:0,perfect:0,early:0,lives:0,clear:0}};
function resetForDiff(){ D=DIFFS[DK]; G.gold=(MAP.gold||Math.round(300+30*STAGE_I+100*Math.max(0,(MAP.ground||[]).length-1)))+40; G.gold=Math.round(G.gold*(DK==='easy'?1.15:1));
  G.maxLives=G.lives=Math.round((MAP.lives||20)*D.lives/20); }
resetForDiff();
const enemies=[], towers=[], shots=[], fx=[], fires=[], squads=[];
const SLOTS=MAP.slots.map(([x,z],i)=>({i,x,z,y:HOST.hy(x,z),wall:false,tower:null}));
for(const [x,z] of MAP.walls||[]){ const on=[]; let y=0;
  for(const r of GROUND){ const [s,d]=nearestS(r,x,z); if(d<3.5){ on.push({r:r.key,s}); const e={k:0,off:0}; routePos(r,s,e); y=e.y; } }
  if(on.length) SLOTS.push({i:SLOTS.length,x,z,y,wall:true,on,tower:null}); }

/* ================= 軽量版マップ ================= */
function lighten(){
  const t0=performance.now(),F=MAP.field,inF=(x,z)=>x>F.x0&&x<F.x1&&z>F.z0&&z<F.z1;
  const keep=new Set(HOST.keep||[]); let tri0=0,tri1=0,hid=0;
  for(const o of (typeof HOST.hide==='function'?HOST.hide():HOST.hide)||[]) o.visible=false;
  scene.updateMatrixWorld(true);
  const uses=new Map(); scene.traverse(o=>{ if(o.geometry) uses.set(o.geometry,(uses.get(o.geometry)||0)+1); });
  scene.traverse(o=>{ if(o.isSprite&&!keep.has(o)&&!o.userData.td){ o.visible=false; hid++; } });   /* 札・霧の粒・太陽の光など（上から見ると邪魔で、描く回数も多い） */
  const todo=[]; scene.traverse(o=>{ if(o.userData.td||keep.has(o)||!o.geometry||!o.visible) return; if(o.isMesh||o.isInstancedMesh||o.isPoints) todo.push(o); });
  for(const o of todo){
    const g=o.geometry; if(!g.attributes||!g.attributes.position) continue;
    if(o.isInstancedMesh){ compactInstances(o,inF); continue; }
    if(!g.boundingBox) g.computeBoundingBox(); const bb=g.boundingBox.clone().applyMatrix4(o.matrixWorld);
    if(bb.max.x<F.x0||bb.min.x>F.x1||bb.max.z<F.z0||bb.min.z>F.z1){ if(bb.max.x-bb.min.x<4000&&bb.max.z-bb.min.z<4000){ o.visible=false; hid++; } continue; }
    /* 屋根の下（MAP.hideIn の箱）の小さな家具は上から見えないので捨てる */
    if(MAP.hideIn&&Math.max(bb.max.x-bb.min.x,bb.max.z-bb.min.z)<12&&MAP.hideIn.some(h=>bb.min.x>=h.x0&&bb.max.x<=h.x1&&bb.min.z>=h.z0&&bb.max.z<=h.z1&&bb.max.y<=(h.ymax||99))){ o.visible=false; hid++; continue; }
    if(bb.min.x>=F.x0&&bb.max.x<=F.x1&&bb.min.z>=F.z0&&bb.max.z<=F.z1) continue;
    if(bb.max.x-bb.min.x>700||bb.max.z-bb.min.z>700) continue;   /* 地面・水・山などの大きなものは残す */
    if(uses.get(g)>1||o.isPoints) continue;
    const r=filterTris(o,inF); tri0+=r[0]; tri1+=r[1];
  }
  const B=MAP.cam.bounds,sun=HOST.sun; if(!sun) return {ms:Math.round(performance.now()-t0),hidden:hid,trisCut:tri0-tri1};
  const cx=(B.x0+B.x1)/2,cz=(B.z0+B.z1)/2,ext=Math.max(B.x1-B.x0,B.z1-B.z0)*.62,sz=isTouch?1536:2048;
  const d=window.SUND||{x:.4,y:.8,z:.3}; sun.position.set(cx+d.x*500,d.y*500,cz+d.z*500); sun.target.position.set(cx,0,cz); sun.target.updateMatrixWorld();
  sun.shadow.mapSize.set(sz,sz); const c=sun.shadow.camera; c.left=-ext; c.right=ext; c.top=ext; c.bottom=-ext; c.near=1; c.far=1400; c.updateProjectionMatrix();
  if(sun.shadow.map){ sun.shadow.map.dispose(); sun.shadow.map=null; }
  shadowDirty=3;
  return {ms:Math.round(performance.now()-t0),hidden:hid,trisCut:tri0-tri1};
}
function compactInstances(o,inK){ const m=new THREE.Matrix4(),p=new THREE.Vector3(),c=new THREE.Color(); let j=0; const n=o.count;
  for(let i=0;i<n;i++){ o.getMatrixAt(i,m); p.setFromMatrixPosition(m).applyMatrix4(o.matrixWorld); if(inK(p.x,p.z)){ if(i!==j){ o.setMatrixAt(j,m); if(o.instanceColor){ o.getColorAt(i,c); o.setColorAt(j,c); } } j++; } }
  o.count=j; o.instanceMatrix.needsUpdate=true; if(o.instanceColor) o.instanceColor.needsUpdate=true; }
function filterTris(o,inK){
  const g=o.geometry,P=g.attributes.position,W=o.matrixWorld,v=new THREE.Vector3(),id=W.equals(new THREE.Matrix4());
  const cx=(a,b,c)=>{ let x=0,z=0; for(const k of [a,b,c]){ v.fromBufferAttribute(P,k); if(!id) v.applyMatrix4(W); x+=v.x; z+=v.z; } return [x/3,z/3]; };
  if(g.index){ const I=g.index.array,keep=[]; for(let t=0;t<I.length;t+=3){ const [x,z]=cx(I[t],I[t+1],I[t+2]); if(inK(x,z)) keep.push(I[t],I[t+1],I[t+2]); } const n0=I.length/3; g.setIndex(keep); return [n0,keep.length/3]; }
  const n=P.count,keepT=[]; for(let t=0;t<n;t+=3){ const [x,z]=cx(t,t+1,t+2); if(inK(x,z)) keepT.push(t); }
  if(keepT.length===n/3) return [n/3,n/3];
  for(const name in g.attributes){ const A=g.attributes[name],s=A.itemSize,src=A.array,dst=new src.constructor(keepT.length*3*s); let k=0; for(const t of keepT){ for(let q=0;q<3*s;q++) dst[k++]=src[t*s+q]; } g.setAttribute(name,new THREE.BufferAttribute(dst,s,A.normalized)); }
  g.computeBoundingSphere(); g.computeBoundingBox(); return [n/3,keepT.length];
}
let shadowDirty=0;

/* ================= 低ポリゴンのモデル（頂点色つき。このゲームのために組んだもの） ================= */
const _c=new THREE.Color();
const LINEAR=renderer.outputEncoding===THREE.sRGBEncoding;   /* 頂点色は sRGB で書いているので、出力が sRGB なら直線の色に直す */
const GEO={box:()=>new THREE.BoxGeometry(1,1,1),cyl:s=>new THREE.CylinderGeometry(1,1,1,s||8),cone:s=>new THREE.ConeGeometry(1,1,s||8),sph:s=>new THREE.SphereGeometry(1,s||8,Math.max(4,(s||8)*.6|0)),ico:()=>new THREE.IcosahedronGeometry(1,0),oct:()=>new THREE.OctahedronGeometry(1,0),tor:()=>new THREE.TorusGeometry(1,.12,6,18)};
/* p: [形, 色, x,y,z, sx,sy,sz, rx,ry,rz] */
function build(parts){ const gs=[]; let n=0;
  for(const p of parts){ const [k,col,x,y,z,sx,sy,sz,rx,ry,rz]=p; const f=k.split(':'); let g=GEO[f[0]](f[1]?+f[1]:undefined); g=g.index?g.toNonIndexed():g;
    g.applyMatrix4(new THREE.Matrix4().compose(V3(x,y,z),new THREE.Quaternion().setFromEuler(new THREE.Euler(rx||0,ry||0,rz||0,'YXZ')),V3(sx,sy==null?sx:sy,sz==null?sx:sz)));
    const m=g.attributes.position.count,C=new Float32Array(m*3); _c.set(col); if(LINEAR) _c.convertSRGBToLinear(); for(let i=0;i<m;i++){ C[i*3]=_c.r; C[i*3+1]=_c.g; C[i*3+2]=_c.b; }
    g.setAttribute('color',new THREE.BufferAttribute(C,3)); gs.push(g); n+=m; }
  const P=new Float32Array(n*3),N=new Float32Array(n*3),C=new Float32Array(n*3); let o=0;
  for(const g of gs){ g.computeVertexNormals(); P.set(g.attributes.position.array,o*3); N.set(g.attributes.normal.array,o*3); C.set(g.attributes.color.array,o*3); o+=g.attributes.position.count; g.dispose(); }
  const out=new THREE.BufferGeometry(); out.setAttribute('position',new THREE.BufferAttribute(P,3)); out.setAttribute('normal',new THREE.BufferAttribute(N,3)); out.setAttribute('color',new THREE.BufferAttribute(C,3)); out.computeBoundingSphere(); return out; }
const MAT=new THREE.MeshLambertMaterial({vertexColors:true});
const MATE=new THREE.MeshLambertMaterial({vertexColors:true,emissive:'#ffffff',emissiveIntensity:.0});
/* 人型の土台 */
function humanoid(skin,cloth,leg,h,extra){ const s=h/1.3; return [
  ['box',leg, -.13*s,.24*s,0, .17*s,.48*s,.18*s],['box',leg,.13*s,.24*s,0,.17*s,.48*s,.18*s],
  ['box',cloth,0,.72*s,0,.52*s,.52*s,.32*s],['box',skin,-.36*s,.74*s,.04*s,.14*s,.46*s,.14*s,.25],['box',skin,.36*s,.74*s,.04*s,.14*s,.46*s,.14*s,.25],
  ['sph:7',skin,0,1.12*s,0,.25*s,.24*s,.24*s]].concat(extra||[]); }
const WOLFP=[['box','#3e3b48',0,.78,0,.48,.5,1.15],['box','#4a4656',0,.86,.32,.56,.6,.5],['box','#3e3b48',0,1.02,.78,.36,.36,.42],['box','#2e2c36',0,.94,1.04,.2,.18,.3],
    ['cone:4','#3e3b48',-.12,1.28,.7,.07,.2,.07],['cone:4','#3e3b48',.12,1.28,.7,.07,.2,.07],['box','#ff3a3a',-.11,1.08,.98,.06,.05,.03],['box','#ff3a3a',.11,1.08,.98,.06,.05,.03],
    ['cyl:4','#2e2c36',-.16,.3,.38,.07,.6,.07],['cyl:4','#2e2c36',.16,.3,.38,.07,.6,.07],['cyl:4','#2e2c36',-.16,.3,-.38,.07,.6,.07],['cyl:4','#2e2c36',.16,.3,-.38,.07,.6,.07],
    ['cone:5','#3e3b48',0,.85,-.78,.12,.6,.12,-1.9]];
const MODELS={
  goblin:()=>build(humanoid('#7fa53e','#6b4a2a','#4a3826',1.15,[
    ['cone:4','#7fa53e',-.3,1.18,0,.07,.32,.07,0,0,1.25],['cone:4','#7fa53e',.3,1.18,0,.07,.32,.07,0,0,-1.25],
    ['box','#ffe04a',-.09,1.17,.19,.07,.05,.04],['box','#ffe04a',.09,1.17,.19,.07,.05,.04],['cone:4','#6a8e30',0,1.08,.25,.05,.16,.05,1.5],
    ['cyl:5','#5a3d22',.42,.62,.3,.07,.7,.07,.9],['sph:5','#5a3d22',.42,.42,.6,.13]])),
  orc:()=>build(humanoid('#5f7d4c','#5b4632','#3a3026',1.4,[
    ['box','#7a7a80',0,.88,.02,.62,.28,.4],['cyl:6','#6d6d74',0,1.32,0,.27,.12,.27],['cone:6','#6d6d74',0,1.45,0,.24,.16,.24],
    ['box','#e8e0c0',-.08,1.12,.22,.04,.1,.04],['box','#e8e0c0',.08,1.12,.22,.04,.1,.04],['box','#ff5a3a',-.09,1.22,.21,.06,.04,.03],['box','#ff5a3a',.09,1.22,.21,.06,.04,.03],
    ['cyl:5','#4a3420',.5,.75,.3,.06,1.1,.06,.7],['box','#b8bcc4',.5,1.1,.62,.08,.42,.32,.7]])),
  skeleton:()=>build(humanoid('#e6dfc8','#c9c0a6','#d8d0b8',1.25,[
    ['box','#3a3226',0,.75,.17,.36,.06,.02],['box','#3a3226',0,.66,.17,.36,.06,.02],['box','#1a1612',-.09,1.15,.21,.08,.08,.04],['box','#1a1612',.09,1.15,.21,.08,.08,.04],
    ['cyl:10','#6a4626',-.42,.75,.22,.32,.05,.32,1.57],['tor','#a08040',-.42,.75,.25,.32,.32,.4],['box','#c8ccd6',.42,.95,.38,.05,.75,.05,.9]])),
  shield:()=>build(humanoid('#c9a27a','#4a5a7a','#3a3a46',1.3,[
    ['cyl:8','#8a8e98',0,1.22,0,.27,.18,.27],['cone:8','#8a8e98',0,1.38,0,.26,.18,.26],['box','#1a1a22',0,1.18,.22,.3,.05,.03],['box','#c8ccd6',.42,.95,.3,.05,.7,.05,.9]])),
  ghost:()=>build([['cone:8','#cfe0ff',0,.75,0,.55,1.5,.55,3.14],['sph:8','#e6f0ff',0,1.45,0,.34,.36,.34],['box','#24345a',-.12,1.5,.3,.09,.12,.04],['box','#24345a',.12,1.5,.3,.09,.12,.04],['box','#24345a',0,1.32,.31,.14,.06,.03],
    ['cone:5','#cfe0ff',-.45,1.05,.1,.1,.6,.1,0,0,1.9],['cone:5','#cfe0ff',.45,1.05,.1,.1,.6,.1,0,0,-1.9]]),
  healer:()=>build(humanoid('#d8b890','#e2d6be','#e2d6be',1.25,[
    ['cone:8','#e2d6be',0,.5,0,.42,1,.36,3.14],['cone:8','#c8b896',0,1.32,0,.3,.42,.3],['cyl:5','#7a5532',.45,.85,.2,.05,1.6,.05],['sph:8','#7aff9a',.45,1.7,.2,.16],['box','#3a8a4a',0,.75,.17,.08,.4,.02]])),
  slime:()=>build([['sph:10','#56c25a',0,.55,0,.78,.62,.78],['sph:8','#8ae88a',.1,.78,.2,.32,.26,.3],['box','#1a3a1a',-.16,.74,.62,.09,.12,.04],['box','#1a3a1a',.16,.74,.62,.09,.12,.04]]),
  thrower:()=>build(humanoid('#6a7a4a','#4a3a2a','#3a3026',1.45,[['ico','#8a8278',.36,1.62,0,.36],['box','#7a7a80',0,.9,.02,.64,.28,.42],['box','#ff5a3a',-.09,1.24,.22,.06,.04,.03],['box','#ff5a3a',.09,1.24,.22,.06,.04,.03]])),
  rider:()=>build(WOLFP.concat(humanoid('#7fa53e','#7a3a2a','#4a3826',.9,[['box','#ffe04a',-.07,.92,.15,.05,.04,.03],['box','#ffe04a',.07,.92,.15,.05,.04,.03],['cyl:4','#5a3d22',.34,.9,.5,.04,1.2,.04,1.2],['cone:4','#c8ccd6',.34,1.0,1.08,.06,.2,.06,1.2]]).map(p=>{ p=p.slice(); p[3]+=.95; p[4]-=.1; return p; }))),
  troll:()=>build([
    ['box','#55666c',-.3,.4,0,.32,.8,.34],['box','#55666c',.3,.4,0,.32,.8,.34],['sph:8','#6c7f86',0,1.25,0,.72,.78,.6],['sph:8','#8a9aa0',0,1.1,.22,.5,.5,.42],
    ['box','#6c7f86',-.82,1.05,.1,.22,1.1,.24,.15],['box','#6c7f86',.82,1.05,.1,.22,1.1,.24,.15],['sph:6','#6c7f86',0,2.02,.18,.3,.28,.3],
    ['box','#ffcc55',-.1,2.06,.45,.07,.05,.04],['box','#ffcc55',.1,2.06,.45,.07,.05,.04],['box','#4a3a2a',0,.78,0,.8,.3,.62],
    ['cyl:6','#6a4a2a',.95,.95,.45,.1,1.3,.1,1.1],['sph:6','#6a4a2a',.95,.75,.98,.24]]),
  ogre:()=>build([
    ['box','#8a4a36',-.32,.42,0,.34,.84,.36],['box','#8a4a36',.32,.42,0,.34,.84,.36],['sph:9','#b06a4c',0,1.35,0,.78,.82,.62],['box','#3a2a20',0,.9,0,.9,.35,.7],['box','#d0a040',0,.9,.36,.22,.2,.04],
    ['box','#b06a4c',-.9,1.15,.1,.24,1.15,.26,.15],['box','#b06a4c',.9,1.15,.1,.24,1.15,.26,.15],['sph:7','#b06a4c',0,2.15,.12,.34,.32,.32],
    ['cyl:8','#e8c040',0,2.46,.1,.3,.16,.3],['cone:4','#e8c040',-.18,2.6,.1,.06,.16,.06],['cone:4','#e8c040',.18,2.6,.1,.06,.16,.06],['cone:4','#e8c040',0,2.62,.28,.06,.18,.06],
    ['box','#ff3a2a',-.11,2.2,.42,.08,.05,.03],['box','#ff3a2a',.11,2.2,.42,.08,.05,.03],['cone:4','#f0e8d0',-.12,2.02,.4,.04,.12,.04,3.14],['cone:4','#f0e8d0',.12,2.02,.4,.04,.12,.04,3.14],
    ['cyl:6','#5a3a22',1.05,1.05,.5,.12,1.6,.12,1.1],['sph:6','#5a3a22',1.05,.8,1.15,.3],['cone:4','#c8c8d0',1.05,.95,1.4,.06,.2,.06,1.6]]),
  wolf:()=>build(WOLFP),
  bat:()=>build([['sph:7','#3b2c48',0,0,0,.28,.3,.36],['sph:6','#3b2c48',0,.12,.3,.18],['cone:4','#3b2c48',-.09,.3,.28,.05,.16,.05],['cone:4','#3b2c48',.09,.3,.28,.05,.16,.05],['box','#ff4a6a',-.06,.15,.45,.05,.04,.03],['box','#ff4a6a',.06,.15,.45,.05,.04,.03]]),
  wyvern:()=>build([['sph:8','#3f5a3a',0,0,0,.42,.42,.8],['cyl:6','#3f5a3a',0,.3,.8,.14,.7,.14,-.9],['box','#4c6a44',0,.55,1.18,.24,.22,.44],['cone:4','#e8e0c0',-.1,.72,1.08,.04,.2,.04,-.5],['cone:4','#e8e0c0',.1,.72,1.08,.04,.2,.04,-.5],['box','#ffcc33',-.08,.62,1.36,.05,.04,.03],['box','#ffcc33',.08,.62,1.36,.05,.04,.03],
    ['cone:5','#3f5a3a',0,-.05,-1.05,.16,1.2,.16,-1.57],['cone:4','#a84a2a',0,.08,-1.7,.14,.3,.04,-1.57],['box','#2f442c',-.14,-.36,.1,.08,.34,.08],['box','#2f442c',.14,-.36,.1,.08,.34,.08]]),
  dragon:()=>build([['sph:9','#2a2430',0,0,0,.5,.48,.95],['cyl:6','#2a2430',0,.4,.95,.17,.8,.17,-.9],['box','#352d3e',0,.72,1.4,.3,.26,.55],['cone:4','#c8b890',-.13,.92,1.28,.05,.3,.05,-.6],['cone:4','#c8b890',.13,.92,1.28,.05,.3,.05,-.6],['box','#ff4020',-.1,.8,1.62,.06,.05,.03],['box','#ff4020',.1,.8,1.62,.06,.05,.03],
    ['cone:5','#2a2430',0,-.05,-1.3,.2,1.5,.2,-1.57],['cone:5','#8a2a20',0,.42,0,.08,.3,.4],['box','#8a2a20',0,-.2,.2,.42,.3,.7]]),
  knight:()=>build(humanoid('#d8b090','#c8ccd6','#8a8e98',1.4,[['cyl:8','#c8ccd6',0,1.26,0,.27,.2,.27],['cone:6','#c83a3a',0,1.5,-.05,.06,.3,.12],['box','#1a1a22',0,1.2,.23,.22,.05,.03],
    ['box','#2a4a8a',-.45,.85,.25,.06,.62,.48],['box','#e8c860',-.48,.85,.25,.02,.3,.08],['box','#dfe4ee',.42,1.0,.35,.05,.9,.05,.7]]))
};
/* 盾（盾兵の前に別に描く。割れたら消える） */
const SHIELDG=build([['box','#7a5a32',0,.78,.42,.78,1.05,.08],['box','#a8acb6',0,.78,.47,.2,.2,.04],['box','#5a3d22',0,1.28,.42,.8,.08,.1],['box','#5a3d22',0,.26,.42,.8,.08,.1]]);
/* 翼（左右べつのインスタンスで羽ばたく）。根元が原点 */
function wingGeo(col,len,w){ return build([['box',col,len/2,0,0,len,.04,w],['box',col,len*.85,0,-w*.35,len*.5,.04,w*.5],['cyl:4','#1a1420',len/2,.03,w*.45,.04,len,.04,0,0,1.57]]); }
const WINGS={bat:wingGeo('#4a3560',.75,.42),wyvern:wingGeo('#5a6a40',1.5,.8),dragon:wingGeo('#3a2030',2.2,1.1)};
const MATG=new THREE.MeshLambertMaterial({vertexColors:true,transparent:true,opacity:.58,emissive:'#5a78b0',emissiveIntensity:.55,depthWrite:false});

/* 敵の描画（種類ごとにインスタンス） */
const CAP=BENCH?260:150;
const IM={}, GEOS={};
for(const k in EN){ const mk=EN[k].model||k; const geo=GEOS[mk]||(GEOS[mk]=MODELS[mk]()); const m=new THREE.InstancedMesh(geo,EN[k].ghost?MATG:MAT,EN[k].boss?6:CAP); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.count=0; m.frustumCulled=false; m.userData.td=1;
  white(m); scene.add(m); IM[k]={body:m};
  if(WINGS[k]) for(const sd of ['L','R']){ const w=white(new THREE.InstancedMesh(WINGS[k],MAT,EN[k].boss?6:CAP)); w.count=0; w.frustumCulled=false; w.userData.td=1; w.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(w); IM[k][sd]=w; } }
const SHM=(()=>{ const m=white(new THREE.InstancedMesh(SHIELDG,MAT,CAP)); m.count=0; m.frustumCulled=false; m.userData.td=1; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(m); return m; })();
const KNM=(()=>{ const m=white(new THREE.InstancedMesh(MODELS.knight(),MAT,30)); m.count=0; m.frustumCulled=false; m.userData.td=1; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(m); return m; })();

/* ================= 塔のモデル ================= */
const STONE='#a8988a',STONE2='#8c7e72',WOOD='#7a5532',WOOD2='#5a3d22',ROOF=['#a03a2a','#2e4f96','#c89a2a'];
const BRC={archer:{a:'#d8502a',b:'#2a3a5a'},catapult:{a:'#d0461e',b:'#5ab0e0'},mage:{a:'#e8c030',b:'#3a8a4a'},banner:{a:'#c89a2a',b:'#3a6aa8'},mine:{a:'#e8c040',b:'#8a5a2a'}};
function towerGeo(type,lv,br){
  const P=[]; const add=(...a)=>P.push(a); const rc=br?BRC[type][br]:ROOF[lv];
  if(type==='archer'){ const h=6.5+lv*1.6+(br==='b'?2.5:0);
    add('cyl:10',STONE2,0,.5,0,2.5,1,2.5); add('cyl:10',STONE,0,1+h/2,0,br==='b'?1.5:1.9,h,br==='b'?1.5:1.9);
    add('cyl:10',STONE2,0,1+h,0,2.3,.5,2.3); for(let i=0;i<10;i++){ const a=i/10*6.283; add('box',STONE,Math.sin(a)*2.1,1.6+h,Math.cos(a)*2.1,.55,.8,.4,0,a); }
    add('box','#3a2e28',0,1+h*.55,1.88,.35,.9,.1); add('box','#3a2e28',1.88,1+h*.7,0,.1,.9,.35);
    add('cone:10',rc,0,3.4+h,0,2.6,3,2.6); add('cyl:4',WOOD2,0,5.2+h,0,.06,1.6,.06); add('box',rc,.45,5.6+h,0,.8,.45,.04);
    if(lv>=1) add('cyl:10',rc,0,1+h*.42,0,1.95,.35,1.95);
    if(br==='a'){ for(let i=0;i<3;i++) add('box',WOOD,Math.sin(i*2.1)*2.3,2.2+h,Math.cos(i*2.1)*2.3,.12,.9,.12); add('cyl:10','#e8c860',0,2+h,0,2.62,.18,2.62); }
    if(br==='b'){ add('cyl:6','#3a3a40',1.2,2.3+h,0,.16,1.8,.16,0,0,1.2); add('sph:6','#9fe8ff',2,2.7+h,0,.18); add('cyl:10','#c8ccd6',0,2+h,0,2.62,.18,2.62); }
    return {g:build(P),top:2+h,r:2.5}; }
  if(type==='mage'){ const h=7+lv*1.6;
    add('cyl:8','#6a5c80',0,.5,0,2.3,1,2.3); add('cyl:8','#8a7aa8',0,1+h/2,0,1.45,h,1.7); add('cyl:8','#6a5c80',0,1+h,0,2,.5,2);
    add('cone:8',br?rc:'#3a2a72',0,3.6+h,0,2.1,4.6,2.1); add('box',br?rc:'#b9a0ff',0,1+h*.6,1.62,.4,1.1,.1); add('box',br?rc:'#b9a0ff',0,1+h*.35,-1.62,.4,1.1,.1);
    if(lv>=1) for(let i=0;i<4;i++){ const a=i/4*6.283+.78; add('cone:4','#3a2a72',Math.sin(a)*1.9,2+h,Math.cos(a)*1.9,.3,1.2,.3); }
    if(lv>=2){ add('tor','#e8c860',0,1.3+h,0,2.1,2.1,2.4,1.57); add('cyl:8','#e8c860',0,1+h*.45,0,1.6,.25,1.8); }
    return {g:build(P),top:6.4+h,r:2.3,crystal:7.6+h}; }
  if(type==='catapult'){ const k=1+lv*.12;
    add('box',STONE2,0,.35,0,5.2*k,.7,5.6*k);
    for(const s of [-1,1]){ add('box',WOOD,s*1.1*k,1.2,0,.28,.35,4.2*k); add('cyl:8',WOOD2,s*1.35*k,1.25,1.5*k,.6,.22,.6,0,0,1.57); add('cyl:8',WOOD2,s*1.35*k,1.25,-1.5*k,.6,.22,.6,0,0,1.57);
      add('box',WOOD,s*1.1*k,2.3,-.2,.26,2.4,.26,.35); add('box',WOOD,s*1.1*k,2.3,-.2,.26,2.4,.26,-.35); }
    add('box',WOOD,0,3.15,-.2,2.6*k,.26,.26); add('box',WOOD2,0,1.45,-1.6*k,2.4*k,.6,.8);
    if(lv>=1) for(const s of [-1,1]) add('box','#55565c',s*1.1*k,1.2,0,.32,.4,.4);
    if(lv>=2){ add('box','#55565c',0,1.85,-1.6*k,2.5*k,.18,.9); add('cyl:4',WOOD2,-2.4*k,2.4,1.8*k,.06,3,.06); add('box',rc,-2,3.4,1.8*k,.7,.5,.04);
      if(br==='a') add('sph:6','#ff7a2a',1.9*k,1.1,1.6*k,.55); if(br==='b') add('oct','#bfe8ff',1.9*k,1.2,1.6*k,.6); }
    return {g:build(P),top:4,r:3}; }
  if(type==='banner'){ const h=9+lv*1.5;
    add('cyl:8',STONE2,0,.5,0,2.4,1,2.4); add('cyl:8',STONE,0,1.4,0,1.8,.8,1.8); add('cyl:6','#6a4a2a',0,1.8+h/2,0,.14,h,.14); add('sph:6','#e8c860',0,1.9+h,0,.3);
    add('box',lv>=2?rc:lv?'#2e4f96':'#a03a2a',1.55,1.8+h-1.7,0,2.9,3.2,.08); add('box','#e8c860',1.55,1.8+h-1.7,.06,.9,.9,.04,0,0,.78);
    if(lv>=1) add('box',lv>=2?rc:'#a03a2a',-1.2,1.8+h-3,0,2.2,1.4,.06);
    return {g:build(P),top:2+h,r:2.4}; }
  if(type==='mine'){
    add('ico','#7c746a',0,1.2,-.6,3,2.2,2.6); add('box','#1a1410',0,1.3,1.55,1.6,2,.3); add('box',WOOD,-.95,1.4,1.7,.25,2.6,.25); add('box',WOOD,.95,1.4,1.7,.25,2.6,.25); add('box',WOOD,0,2.75,1.7,2.3,.3,.3);
    add('box',WOOD2,0,.12,3,1,.08,3.4); add('box','#5a5a62',0,.6,3.2,1.2,.7,1.1); add('ico','#ffd040',0,1.1,3.2,.5+lv*.15);
    if(lv>=1) add('ico','#ffd040',1.6,.5,2.4,.55); if(br==='a') add('ico','#ffe070',-1.6,.7,2.2,.8); if(br==='b'){ add('box','#8a5a2a',-1.7,.55,2.3,1.2,.9,.8); add('box','#e8c860',-1.7,.75,2.72,1.25,.1,.05); }
    return {g:build(P),top:3.4,r:3}; }
  if(type==='wall'){ const w=9.5;
    if(lv===0){ for(let i=0;i<12;i++){ const x=-w/2+.4+i*(w-.8)/11; add('cyl:5',WOOD,x,1.5,0,.32,3+((i*37)%5)*.12,.32); add('cone:5',WOOD2,x,3.25,0,.32,.6,.32); } add('box',WOOD2,0,1.2,.35,w,.3,.15); add('box',WOOD2,0,2.3,.35,w,.3,.15); }
    else { const hh=lv===1?3.6:4.6; add('box',STONE,0,hh/2,0,w,hh,2); for(let i=0;i<7;i++) add('box',STONE,-w/2+.5+i*(w-1)/6,hh+.4,.6,.8,.8,.5); add('box',STONE2,0,.3,0,w+.4,.6,2.3);
      if(lv===2){ for(const s of [-1,1]){ add('cyl:8',STONE,s*(w/2+.4),2.9,0,1.3,5.8,1.3); add('cone:8',ROOF[0],s*(w/2+.4),7.1,0,1.6,2.4,1.6); } } }
    return {g:build(P),top:lv?4:3,r:1}; }
}
const ARM=build([['box',WOOD,0,2.1,0,.32,4.2,.32],['box',WOOD2,0,4.1,.25,.9,.25,.9],['sph:6','#777068',0,4.4,.25,.38]]);
const CRYM={n:new THREE.MeshBasicMaterial({color:'#9fe8ff'}),a:new THREE.MeshBasicMaterial({color:'#ffe46a'}),b:new THREE.MeshBasicMaterial({color:'#8affa8'}),hot:new THREE.MeshBasicMaterial({color:'#ffffff'})};
const CRYG=new THREE.OctahedronGeometry(.9,0);
const TG={}; function towerModel(type,lv,br){ const k=type+lv+(br||''); return TG[k]||(TG[k]=towerGeo(type,lv,br)); }

/* ================= 弾・光・印 ================= */
/* 色つきインスタンス（同じ材質を使う全インスタンスに色を持たせる。r128 で色の有無が混ざると落ちるため） */
function white(m){ m.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(m.instanceMatrix.count*3).fill(1),3); return m; }
function pool(geo,mat,cap){ const m=white(new THREE.InstancedMesh(geo,mat,cap)); m.count=0; m.frustumCulled=false; m.userData.td=1; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(m); return m; }
const ADD=o=>new THREE.MeshBasicMaterial(Object.assign({transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,fog:false},o));
const PM={
  arrow:pool(build([['box','#6a4a2a',0,0,0,.09,.09,1.6],['cone:4','#c8ccd6',0,0,.9,.1,.3,.1,1.57],['box','#e8e8e8',0,0,-.75,.25,.02,.3]]),MAT,300),
  stone:pool(build([['ico','#8a8278',0,0,0,.75]]),MAT,80),
  bolt:pool(new THREE.SphereGeometry(.55,8,6),ADD({color:'#ffffff'}),160)
};
const ringGeo=new THREE.RingGeometry(.78,1,32); ringGeo.rotateX(-Math.PI/2);
const FXM=pool(ringGeo,ADD({side:THREE.DoubleSide}),90);
const PUFF=pool(new THREE.SphereGeometry(1,8,6),ADD({opacity:.9}),90);
const AURA=pool(new THREE.RingGeometry(.55,1,24).rotateX(-Math.PI/2),ADD({side:THREE.DoubleSide,opacity:.9}),80);   /* 精鋭・大将・止められた塔の足元 */
/* 体力の帯（カメラに向ける） */
const barGeo=new THREE.PlaneGeometry(1,1); barGeo.translate(.5,0,0);
const BAR=pool(barGeo,new THREE.MeshBasicMaterial({depthTest:false,transparent:true,fog:false}),CAP*3+60); BAR.renderOrder=20;
/* 置き場所の印 */
const slotGeo=(()=>{ /* 暗いふち・金の輪・うすい中・＋印 */
  const parts=[[new THREE.RingGeometry(2.5,2.85,32),.18],[new THREE.RingGeometry(1.95,2.5,32),1.15],[new THREE.CircleGeometry(1.95,32),.55],[new THREE.PlaneGeometry(1.7,.38),1.35],[new THREE.PlaneGeometry(.38,1.7),1.35]];
  const P=[],C=[]; parts.forEach(([g,k],n)=>{ g=g.toNonIndexed(); g.rotateX(-Math.PI/2); g.translate(0,n*.012,0); const a=g.attributes.position.array; for(let i=0;i<a.length;i++) P.push(a[i]); for(let i=0;i<a.length/3;i++) C.push(k,k,k); });
  const g=new THREE.BufferGeometry(); g.setAttribute('position',new THREE.Float32BufferAttribute(P,3)); g.setAttribute('color',new THREE.Float32BufferAttribute(C,3)); return g; })();
const SLOTM=pool(slotGeo,new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,opacity:.95,depthWrite:false,fog:false,toneMapped:false,polygonOffset:true,polygonOffsetFactor:-6}),SLOTS.length);
const rangeRing=new THREE.Mesh(new THREE.RingGeometry(.96,1,64).rotateX(-Math.PI/2),new THREE.MeshBasicMaterial({color:'#ffe08a',transparent:true,opacity:.85,depthWrite:false,fog:false}));
const rangeFill=new THREE.Mesh(new THREE.CircleGeometry(1,64).rotateX(-Math.PI/2),new THREE.MeshBasicMaterial({color:'#ffe08a',transparent:true,opacity:.12,depthWrite:false,fog:false}));
const rangeG=new THREE.Group(); rangeG.add(rangeRing,rangeFill); rangeG.visible=false; rangeG.userData.td=1; scene.add(rangeG);
const aimRing=new THREE.Mesh(new THREE.RingGeometry(.9,1,48).rotateX(-Math.PI/2),new THREE.MeshBasicMaterial({color:'#ff8a3a',transparent:true,opacity:.9,depthWrite:false,fog:false})); aimRing.visible=false; aimRing.userData.td=1; scene.add(aimRing);
const metBall=new THREE.Mesh(new THREE.SphereGeometry(2.2,12,8),ADD({color:'#ffb050'})); metBall.visible=false; metBall.userData.td=1; scene.add(metBall);
/* 道（流れる矢印） */
const chev=(()=>{ const c=document.createElement('canvas'); c.width=64; c.height=64; const g=c.getContext('2d'); g.fillStyle='#fff'; g.beginPath(); g.moveTo(14,6); g.lineTo(40,32); g.lineTo(14,58); g.lineTo(26,58); g.lineTo(52,32); g.lineTo(26,6); g.closePath(); g.fill(); const t=new THREE.CanvasTexture(c); t.wrapS=t.wrapT=THREE.RepeatWrapping; return t; })();
const routeMeshes=[];
for(const r of Object.values(ROUTES)){ const pos=[],uv=[],idx=[],W=r.air?1.3:2.1; let n=0;
  for(let s=0;s<=r.len;s+=1.5){ const p=rawAt(r,s),q=rawAt(r,Math.min(r.len,s+1)),dx=q[0]-p[0],dz=q[1]-p[1],L=Math.hypot(dx,dz)||1,nx=dz/L,nz=-dx/L,y=r.H[Math.min(r.H.length-1,Math.round(s))]+(r.air?0:.3);
    pos.push(p[0]+nx*W,y,p[1]+nz*W,p[0]-nx*W,y,p[1]-nz*W); uv.push(s/3.2,0,s/3.2,1); if(n) idx.push((n-1)*2,(n-1)*2+1,n*2,(n-1)*2+1,n*2+1,n*2); n++; }
  const g=new THREE.BufferGeometry(); g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3)); g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2)); g.setIndex(idx);
  const m=new THREE.Mesh(g,new THREE.MeshBasicMaterial({map:chev,color:r.air?'#b48aff':'#ff5a4a',transparent:true,opacity:r.air?.45:.55,depthWrite:false,fog:false,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-4}));
  m.userData.td=1; m.renderOrder=2; scene.add(m); routeMeshes.push(m); }
/* 闇の門（敵の出てくる所） */
const portals=[];
for(const r of Object.values(ROUTES)){ const p=rawAt(r,0),q=rawAt(r,4),g=new THREE.Group(); g.userData.td=1;
  const ring=new THREE.Mesh(new THREE.TorusGeometry(4.2,.45,8,28),new THREE.MeshLambertMaterial({color:'#2a1a40',emissive:'#5a2aa0',emissiveIntensity:.6}));
  const disk=new THREE.Mesh(new THREE.CircleGeometry(4,28),ADD({color:'#7a3ad8',opacity:.75,side:THREE.DoubleSide}));
  g.add(ring,disk); g.position.set(p[0],r.H[0]+(r.air?0:4.6),p[1]); g.rotation.y=Math.atan2(q[0]-p[0],q[1]-p[1]); scene.add(g); portals.push(g); }
/* 守るもの（聖なる泉の結晶） */
const core=new THREE.Group(); core.userData.td=1;
const coreGem=new THREE.Mesh(new THREE.OctahedronGeometry(1.6,0),new THREE.MeshLambertMaterial({color:'#9fe8ff',emissive:'#3ab0ff',emissiveIntensity:.8}));
const coreRing=new THREE.Mesh(new THREE.RingGeometry(3.4,4.2,40).rotateX(-Math.PI/2),ADD({color:'#6ad0ff',opacity:.8,side:THREE.DoubleSide}));
const coreBase=new THREE.Mesh(build([['cyl:10','#cfc6b8',0,.4,0,2.6,.8,2.6],['cyl:10','#7ab8d8',0,.82,0,2.2,.06,2.2],['cyl:8','#cfc6b8',0,1.6,0,.5,1.6,.5]]),MAT);
coreGem.position.y=4.4; coreRing.position.y=.12; core.add(coreBase,coreGem,coreRing); core.position.set(MAP.core.x,MAP.core.y,MAP.core.z); scene.add(core);

/* ================= 音（短い合成音） ================= */
let AC=null; function snd(kind){ if(!OPT.sound||!AC) return; try{ const t=AC.currentTime,o=AC.createOscillator(),g=AC.createGain(); o.connect(g); g.connect(AC.destination);
  const S={ice:['sine',900,300,.6,.09],horn:['sawtooth',220,330,.5,.08],stun:['square',300,150,.2,.05],heal:['sine',600,900,.2,.04],combo:['triangle',990,1320,.12,.05],shoot:['triangle',880,520,.05,.04],boom:['sawtooth',120,40,.25,.12],zap:['square',660,990,.08,.03],coin:['sine',1240,1660,.09,.05],build:['triangle',330,660,.18,.08],hurt:['sawtooth',220,90,.3,.12],wave:['triangle',440,660,.4,.08],win:['triangle',523,1046,.7,.1],lose:['sawtooth',300,80,.9,.12]}[kind]; if(!S) return;
  o.type=S[0]; o.frequency.setValueAtTime(S[1],t); o.frequency.exponentialRampToValueAtTime(S[2],t+S[3]); g.gain.setValueAtTime(S[4],t); g.gain.exponentialRampToValueAtTime(.0001,t+S[3]+.05); o.start(t); o.stop(t+S[3]+.06); }catch(e){} }
let sndT={}; const sndLim=(k,gap)=>{ const n=performance.now(); if((sndT[k]||0)>n) return; sndT[k]=n+gap; snd(k); };

/* ================= 魔物 ================= */
function routeOf(k){ const m=/^g(\d)$/.exec(k); return k==='air'?(AIR||GROUND[0]):m?(GROUND[+m[1]]||GROUND[GROUND.length-1]):ROUTES[k]; }
const SEEN=new Set();
function spawn(type,routeKey,opt,at){ const d=EN[type],r=typeof routeKey==='object'?routeKey:routeOf(routeKey); if(!r) return; opt=opt||{};
  const endl=G.wave>=WAVES.length?Math.pow(1.11,G.wave-WAVES.length+1):1;
  let hp=d.hp*HP_MUL*D.hp*(d.boss?1:1+.06*Math.max(0,G.wave))*endl;   /* 大将は波で強くならない（ステージと難易度だけ） */
  let el=opt.elite==='rand'?['fast','tough','regen'][Math.floor(Math.random()*3)]:opt.elite||null;
  if(!el&&!d.boss&&type!=='slimelet'&&G.wave>=2&&Math.random()<D.elite+(G.wave>=WAVES.length?.1:0)) el=['fast','tough','regen'][Math.floor(Math.random()*3)];
  if(el==='tough') hp*=2.2; else if(el) hp*=1.5;
  hp=Math.round(hp);
  const e={t:type,d,r,s:at||0,k:0,off:r.air?rand(-3,3):rand(-1.3,1.3)*(d.boss?0:1),hp,max:hp,slow:0,slowT:0,hit:0,ph:Math.random()*9,q:rand(0,2.5),x:0,y:0,z:0,hd:0,dead:false,atkT:0,
    el,name:opt.name||null,sh:d.shield?Math.round(d.shield*HP_MUL*D.hp*(el==='tough'?1.6:1)):0,curse:0,curseT:0,hasteT:0,hcd:rand(.5,2),tcd:rand(2,4),abT:d.boss?8:0,summoned:0,jumped:false,jumpT:0};
  routePos(r,e.s,e); enemies.push(e);
  if(!SEEN.has(type)){ SEEN.add(type); if(d.tip&&!BENCH) newFoe(type); }
  return e; }
function hurt(e,dmg,kind,pierce){ if(e.dead) return; const d=e.d; let v=dmg;
  const phys=kind==='arrow'||kind==='stone'||kind==='fire'||kind==='knight';
  if(d.ghost&&phys){ if(Math.random()<.06) popText(e.x,e.y+3,e.z,'効かない','#9fb8ff'); return; }
  if(e.curseT>0) v*=1+e.curse;
  if(e.sh>0&&(phys||kind==='magic')){ if(kind==='magic'){ e.sh-=v*2; if(e.sh<=0){ e.sh=0; addFx(e.x,e.y+1.5,e.z,'#c9a8ff',.4,1,4,1); popText(e.x,e.y+3,e.z,'盾を割った','#d8c8ff'); } }
    else { e.sh-=v; e.hit=.08; if(e.sh>0) return; v=-e.sh; e.sh=0; addFx(e.x,e.y+1.5,e.z,'#d8c8a0',.4,1,4,1); } }
  if(phys){ const ar=(d.armor+(e.el==='tough'?3:0))*(1-(pierce||0)); v=Math.max(v*.25,v-ar); }
  if(kind==='arrow'&&d.arrowRes) v*=d.arrowRes;
  e.hp-=v; e.hit=.12; if(e.hp<=0) kill(e); }
function kill(e){ const d=e.d; e.dead=true; const gg=Math.round(d.gold*GOLD_MUL*D.gold*(e.el?2:1)); G.gold+=gg; G.kills++;
  G.combo=G.comboT<2.2?G.combo+1:1; G.comboT=0; G.maxCombo=Math.max(G.maxCombo,G.combo);
  const cm=1+Math.min(G.combo,30)*.04, pts=d.score*(e.el?3:1)*D.score; G.score+=pts*cm; G.sc.kill+=pts; G.sc.combo+=pts*(cm-1);
  if(G.combo>=5&&G.combo%5===0){ comboShow(); sndLim('combo',200); }
  popGold(e,gg); addFx(e.x,e.y+.5,e.z,e.el?'#ffd04a':'#ffe08a',.35,1,d.boss?9:e.el?5:3); sndLim('coin',60);
  if(d.split) for(let i=0;i<d.split;i++){ const c=spawn('slimelet',e.r,{},Math.max(0,e.s-1-i*1.5)); if(c){ c.off=e.off+(i?1:-1)*.9; c.k=0; routePos(c.r,c.s,c); } }
  if(d.boss){ banner(d.name+'を倒した！','',true); shake=.6; } }
function addFx(x,y,z,col,dur,r0,r1,puff){ if(fx.length>86) fx.shift(); fx.push({x,y,z,col:new THREE.Color(col),t:0,dur,r0,r1,puff:!!puff}); }

/* 大将の行動 */
function bossAct(e,dt){ e.abT-=dt; const d=e.d;
  if(e.t==='ogre'){ if(e.abT<=0){ e.abT=12; let n=0; for(const o of enemies) if(!o.dead&&o!==e&&!o.r.air&&Math.hypot(o.x-e.x,o.z-e.z)<32){ o.hasteT=4; n++; } addFx(e.x,e.y+1,e.z,'#ff6a3a',.9,3,32); toast(`${d.name}の咆哮！ まわりの魔物が速くなった`); snd('horn'); shake=.3; }
    if(e.summoned<1&&e.hp<e.max*.5){ e.summoned=1; for(let i=0;i<6;i++){ const c=spawn('goblin',e.r,{},Math.max(0,e.s-2-i*1.6)); } toast(`${d.name}が手下を呼んだ！`); addFx(e.x,e.y+1,e.z,'#a04aff',.8,2,14,1); } }
  if(e.t==='dragon'){ if(e.abT<=0){ e.abT=9; let n=0; for(const t of towers){ if(t.type==='wall'||t.type==='mine') continue; if(Math.hypot(t.x-e.x,t.z-e.z)<14){ t.stun=Math.max(t.stun,2); n++; } }
      addFx(e.x,HOST.hy(e.x,e.z)+.5,e.z,'#ff5a1a',1,3,14,1); if(n) toast(`${d.name}の炎！ 塔が${n}つ止まった`); snd('boom'); }
    const th=[.6,.3]; if(e.summoned<2&&e.hp<e.max*th[e.summoned]){ e.summoned++; for(let i=0;i<5;i++) spawn(i?'bat':'wyvern',e.r,{},Math.max(0,e.s-3-i*2)); toast(`${d.name}が群れを呼んだ！`); } } }

/* ================= 1歩すすめる ================= */
function step(dt){
  G.t+=dt; G.comboT+=dt; if(G.comboT>2.2) G.combo=0;
  /* 出てくる */
  if(G.queue.length){ for(let i=G.queue.length-1;i>=0;i--){ const q=G.queue[i]; if(q.at<=G.t){ spawn(q.type,q.route,q.opt); G.queue.splice(i,1); } } if(!G.queue.length){ G.spawnDone=true; if(ENDLESS||G.wave<WAVES.length-1) G.nextT=waveAt(G.wave).kind==='calm'?NEXT_WAIT*.7:NEXT_WAIT; } }
  else if(G.nextT>0&&G.started&&!G.over){ G.nextT-=dt; if(G.nextT<=0) callWave(false); }
  for(const k in G.cd) if(G.cd[k]>0) G.cd[k]=Math.max(0,G.cd[k]-dt);
  const walls=towers.filter(t=>t.type==='wall'&&t.hp>0);
  /* 敵が進む */
  for(const e of enemies){ if(e.dead) continue; const d=e.d;
    if(e.slowT>0){ e.slowT-=dt; if(e.slowT<=0) e.slow=0; } if(e.hit>0) e.hit-=dt; if(e.curseT>0) e.curseT-=dt; if(e.hasteT>0) e.hasteT-=dt; if(e.jumpT>0) e.jumpT-=dt;
    if(e.el==='regen'&&e.hp<e.max) e.hp=Math.min(e.max,e.hp+e.max*.03*dt);
    if(d.boss) bossAct(e,dt);
    if(d.heal){ e.hcd-=dt; if(e.hcd<=0){ e.hcd=d.heal.cd; let n=0; for(const o of enemies) if(!o.dead&&o.hp<o.max&&!o.d.boss&&Math.hypot(o.x-e.x,o.z-e.z)<d.heal.r){ o.hp=Math.min(o.max,o.hp+o.max*d.heal.amt); n++; } if(n){ addFx(e.x,e.y+.3,e.z,'#6aff8a',.6,1,d.heal.r); sndLim('heal',300); } } }
    if(d.throwT){ e.tcd-=dt; if(e.tcd<=0){ let tg=null,bd=d.throwR; for(const t of towers){ if(t.type==='wall'||t.stun>0) continue; const dd=Math.hypot(t.x-e.x,t.z-e.z); if(dd<bd){ bd=dd; tg=t; } } if(tg){ e.tcd=d.throwT; shots.push({kind:'rock',x:e.x,y:e.y+3,z:e.z,x0:e.x,y0:e.y+3,z0:e.z,x1:tg.x,y1:tg.top-2,z1:tg.z,T:.9,t:0,arc:6,tower:tg}); } else e.tcd=1; } }
    let v=d.spd*(e.el==='fast'?1.45:1)*(1-e.slow)*(e.hasteT>0?1.5:1), stop=false;
    if(!e.r.air&&!d.ghost){
      for(const w of walls){ for(const o of w.slot.on){ if(o.r!==e.r.key) continue; const gap=o.s-e.s; if(gap>-.5&&gap<1.6+d.size*1.1+e.q){
        if(d.jump&&!e.jumped){ e.jumped=true; e.jumpT=.7; e.s=o.s+2.5; popText(e.x,e.y+3,e.z,'跳んだ！','#ffb070'); continue; }
        stop=true; e.atkT-=dt; if(e.atkT<=0){ e.atkT=1; w.hp-=d.atk*(1+.06*Math.max(0,G.wave))*HP_MUL*D.hp; w.hit=.15; if(w.hp<=0) wallDown(w); } } } }
      for(const sq of squads){ if(sq.r!==e.r||sq.hp<=0) continue; const gap=sq.s-e.s; if(gap>-.5&&gap<1.8+d.size*1.1+e.q*.5){ stop=true; e.atkT-=dt; if(e.atkT<=0){ e.atkT=1; sq.hp-=d.atk*(1+.06*Math.max(0,G.wave))*HP_MUL*D.hp; } hurt(e,SK.kn.dps*dt,'knight'); } } }
    if(!stop) e.s+=v*dt;
    if(!e.dead) routePos(e.r,e.s,e);
    if(!e.dead&&e.s>=e.r.len-.3){ e.dead=true; G.lives-=d.core; G.leaked++; G.leakWave++; G.combo=0; (G.leakBy=G.leakBy||{})[e.t+'@'+e.r.key+'@w'+G.wave]=((G.leakBy||{})[e.t+'@'+e.r.key+'@w'+G.wave]||0)+d.core; coreHit(d.core); }
  }
  for(let i=enemies.length-1;i>=0;i--) if(enemies[i].dead) enemies.splice(i,1);
  /* 援軍 */
  for(let i=squads.length-1;i>=0;i--){ const q=squads[i]; q.t-=dt; if(q.t<=0||q.hp<=0){ addFx(q.x,q.y+.5,q.z,'#c8d8ff',.5,2,6,1); squads.splice(i,1); } }
  /* 燃える床 */
  for(let i=fires.length-1;i>=0;i--){ const f=fires[i]; f.t-=dt; f.tick-=dt; if(f.tick<=0){ f.tick=.25; for(const e of enemies) if(!e.dead&&!e.r.air&&Math.hypot(e.x-f.x,e.z-f.z)<f.r) hurt(e,f.dps*.25,'fire'); addFx(f.x+rand(-f.r,f.r)*.6,f.y+.3,f.z+rand(-f.r,f.r)*.6,'#ff7a2a',.5,.5,1.6,1); } if(f.t<=0) fires.splice(i,1); }
  /* 塔が撃つ */
  for(const t of towers){ if(t.type==='wall'||t.type==='banner'||t.type==='mine') continue; if(t.anim>0) t.anim-=dt; if(t.stun>0){ t.stun-=dt; continue; } t.cd-=dt; if(t.cd>0) continue;
    const L=TS(t),T=TW[t.type],air=T.air,R=L.range*(1+t.reach); let best=null,bp=-1e9;
    for(const e of enemies){ if(e.dead||(e.r.air&&!air)) continue; const dx=e.x-t.x,dz=e.z-t.z,dd=dx*dx+dz*dz; if(dd>R*R||(L.min&&dd<L.min*L.min)) continue;
      let p=e.s/e.r.len+(e.d.boss?.02:0);
      if(t.mode==='strong') p=e.hp+e.sh+(e.d.heal?400:0); else if(t.mode==='air') p=(e.r.air?10:0)+e.s/e.r.len; else if(t.mode==='crowd'){ p=0; for(const o of enemies) if(!o.dead&&!o.r.air&&Math.abs(o.x-e.x)<L.splash&&Math.abs(o.z-e.z)<L.splash) p++; p+=e.s/e.r.len; }
      if(d_ghostSkip(t,e)) p-=100;
      if(p>bp){ bp=p; best=e; } }
    if(!best) continue; t.cd=L.rate/(1+t.haste); t.anim=.5; fire(t,best,L); }
  /* 弾 */
  for(let i=shots.length-1;i>=0;i--){ const s=shots[i]; s.t+=dt;
    if(s.kind==='stone'||s.kind==='rock'){ const k=Math.min(1,s.t/s.T); s.x=s.x0+(s.x1-s.x0)*k; s.z=s.z0+(s.z1-s.z0)*k; s.y=s.y0+(s.y1-s.y0)*k+Math.sin(k*Math.PI)*s.arc;
      if(k>=1){ if(s.kind==='rock'){ if(s.tower&&towers.includes(s.tower)){ s.tower.stun=Math.max(s.tower.stun,3); addFx(s.x,s.y,s.z,'#c8b090',.5,1,4,1); sndLim('stun',150); } shots.splice(i,1); continue; }
        const L=s.L; for(const e of enemies){ if(e.dead||e.r.air) continue; const dd=Math.hypot(e.x-s.x,e.z-s.z); if(dd<L.splash){ hurt(e,s.dmg*(dd<L.splash*.4?1:.6),'stone'); if(L.slow&&!e.dead){ e.slow=Math.max(e.slow,L.slow); e.slowT=Math.max(e.slowT,L.slowT); } } }
        if(L.fire) fires.push({x:s.x,y:s.y,z:s.z,r:L.fire.r,dps:L.fire.dps*HP_MUL*(1+s.buff),t:L.fire.t,tick:0});
        addFx(s.x,s.y+.3,s.z,L.slow?'#9fdcff':L.fire?'#ff8a3a':'#d8b890',.5,1,L.splash,1); sndLim('boom',90); shots.splice(i,1); } continue; }
    const e=s.tg; if(!e||e.dead){ if(s.t>2||!e){ shots.splice(i,1); continue; } }
    const tx=e.x,ty=e.y+(e.r.air?(e.d.alt||0):e.d.size*GS*.45),tz=e.z,dx=tx-s.x,dy=ty-s.y,dz=tz-s.z,dist=Math.hypot(dx,dy,dz),mv=s.spd*dt;
    if(dist<=mv+.3){ if(!e.dead){ const L=s.L; hurt(e,s.dmg*(s.mul||1),s.kind==='bolt'?'magic':'arrow',L.pierce);
        if(s.kind==='bolt'&&!e.dead){ if(L.slow){ e.slow=Math.max(e.slow,L.slow); e.slowT=Math.max(e.slowT,L.slowT); } if(L.curse){ e.curse=L.curse; e.curseT=L.curseT; } addFx(tx,ty,tz,s.col||'#b48aff',.3,.5,2.2,1); } } shots.splice(i,1); continue; }
    s.x+=dx/dist*mv; s.y+=dy/dist*mv; s.z+=dz/dist*mv; s.dx=dx/dist; s.dy=dy/dist; s.dz=dz/dist; }
  for(let i=fx.length-1;i>=0;i--){ fx[i].t+=dt; if(fx[i].t>=fx[i].dur) fx.splice(i,1); }
  /* 流星 */
  if(MET.on){ MET.t+=dt; if(MET.t>=.9){ MET.on=false; for(const e of enemies){ if(e.dead||e.r.air) continue; const dd=Math.hypot(e.x-MET.x,e.z-MET.z); if(dd<SK.met.r) hurt(e,SK.met.dmg*(dd<SK.met.r*.5?1:.6),'meteor'); }
    for(const e of enemies) if(!e.dead&&!e.r.air&&Math.hypot(e.x-MET.x,e.z-MET.z)<SK.met.r*1.4){ e.slow=.7; e.slowT=2.5; }
    addFx(MET.x,MET.y+.4,MET.z,'#ff9a40',.8,1,SK.met.r*1.3,1); addFx(MET.x,MET.y+.2,MET.z,'#ffd070',1.1,2,SK.met.r*1.8); shake=.5; snd('boom'); } }
  /* 勝ち負け */
  if(!G.over){ if(G.lives<=0) finish(false); else if(!ENDLESS&&G.wave>=WAVES.length-1&&G.spawnDone&&!G.queue.length&&!enemies.length) finish(true); }
}
function d_ghostSkip(t,e){ return e.d.ghost&&!TW[t.type].magic; }   /* 霊体は魔法の塔以外では狙わない */
const MET={on:false,t:0,x:0,y:0,z:0};
function fire(t,e,L){ const T=TW[t.type],dmg=L.dmg*(1+t.buff);
  if(T.proj==='stone'){ const fl=Math.hypot(e.x-t.x,e.z-t.z)/26+.55; const ahead=e.d.spd*(1-e.slow)*fl*.85; const p={k:e.k,off:e.off}; routePos(e.r,Math.min(e.r.len,e.s+ahead),p);
    shots.push({kind:'stone',L,dmg,buff:t.buff,x:t.x,y:t.top,z:t.z,x0:t.x,y0:t.top,z0:t.z,x1:p.x,y1:p.y,z1:p.z,T:fl,t:0,arc:6+fl*6}); sndLim('shoot',120); return; }
  const sp=T.proj==='arrow'?(t.br==='b'?95:62):34, col=t.br==='a'?'#ffe46a':t.br==='b'?'#8affa8':'#b48aff';
  shots.push({kind:T.proj,L,dmg,col,tg:e,x:t.x,y:t.top,z:t.z,spd:sp,t:0,dx:0,dy:0,dz:1}); sndLim(T.proj==='arrow'?'shoot':'zap',70);
  if(L.chain){ let n=0; for(const o of enemies){ if(o===e||o.dead) continue; if(Math.hypot(o.x-e.x,o.z-e.z)<10){ shots.push({kind:T.proj,L,dmg,col,mul:.65,tg:o,x:e.x,y:e.y+3,z:e.z,spd:sp,t:0,dx:0,dy:0,dz:1}); if(++n>=L.chain) break; } } } }
function wallDown(w){ w.hp=0; w.mesh.visible=false; addFx(w.x,w.y+1,w.z,'#c8b8a0',.7,1,7,1); snd('boom'); toast('城壁が壊された。タップして建て直せます'); }
function coreHit(n){ snd('hurt'); coreFlash=.6; const el=$('tdLife'); if(el){ el.classList.remove('hit'); void el.offsetWidth; el.classList.add('hit'); } if(n>=3) shake=.35; }
let coreFlash=0, shake=0;

/* ================= 波 ================= */
function callWave(early){ if(G.over||(!ENDLESS&&G.wave>=WAVES.length-1)) return;
  if(G.wave>=0){
    if(early&&G.nextT>0){ const b=Math.round(G.nextT*1.6); const pts=Math.round(G.nextT*12*D.score); if(b>0){ G.gold+=b; G.score+=pts; G.sc.early+=pts; G.early++; toast(`早めに呼んだ：+${b} 金貨・+${fmt(pts)} 点`); } }
    if(G.spawnDone){ G.gold+=25+Math.min(G.wave,12)*6; }
    if(G.leakWave===0){ const pts=Math.round((100+40*G.wave)*D.score); G.score+=pts; G.sc.perfect+=pts; G.perfect++; popCenter(`無傷の波 +${fmt(pts)}`); } }
  /* 利子と金鉱 */
  let inc=0,intr=.05; for(const t of towers){ if(t.type==='mine'){ const L=TS(t); inc+=L.inc; if(L.interest) intr+=L.interest; addFx(t.x,t.y+1,t.z,'#ffd040',.6,1,4); } }
  const it=G.wave>=0?Math.min(Math.round(G.gold*intr),60+inc):0; if(inc||it){ G.gold+=inc+it; toast(`${inc?`金鉱 +${inc}`:''}${inc&&it?'・':''}${it?`利子 +${it}`:''}`); }
  G.wave++; G.leakWave=0; G.nextT=-1; G.spawnDone=false; G.started=true;
  const W=waveAt(G.wave);
  for(const [type,n,route,gap,delay,opt] of W.q){ const cnt=waveCount(type,n,route); for(let i=0;i<cnt;i++) G.queue.push({type,route:route==='g1'&&GROUND.length>2?'g'+(1+i%(GROUND.length-1)):route,opt,at:G.t+(delay||0)+i*gap*(route==='air'&&AIR_MUL>1?1/AIR_MUL:1)}); }
  if(!G.queue.length) G.spawnDone=true;
  const boss=W.q.find(q=>EN[q[0]].boss);
  banner(`第${G.wave+1}波「${W.name}」`,boss?EN[boss[0]].name+'が来る！':W.kind==='calm'?'静かな波。いまのうちに備えよう':W.kind==='rush'?'休みなく押し寄せる！':W.kind==='elite'?'光る精鋭がまじっている':waveText(G.wave),!!boss); snd('wave'); updUI(true); }
function waveCount(t,n,r){ return EN[t].boss?n:Math.max(1,Math.round(n*CNT_MUL*D.cnt*(r==='air'?AIR_MUL:1))); }
function routeName(k){ if(k==='g1'&&GROUND.length>2) return GROUND.slice(1).map(r=>r.name).join('・'); const r=routeOf(k); return r?r.name:''; }
const FACE=k=>BASE+'img/foe/'+(k==='slimelet'?'slime':k)+'.webp';
const faceImg=(k,c='fi')=>`<img class="${c}" src="${FACE(k)}" alt="">`;
function waveText(i,ic){ const W=waveAt(i); if(!W) return ''; return W.q.map(([t,n,r,,,o])=>`${ic?faceImg(t):''}${o&&o.name||EN[t].name}${EN[t].boss||o&&o.name?'':'×'+waveCount(t,n,r)}${EN[t].tag?`〈${EN[t].tag}〉`:''}（${routeName(r)}）`).join('・'); }
/* ★3の目安（その難易度で倒せる魔物の点の合計） */
const PAR=(()=>{ let s=0; for(let i=0;i<WAVES.length;i++) for(const [t,n,r] of WAVES[i].q) s+=EN[t].score*waveCount(t,n,r); return s; })();

/* ================= 塔を建てる ================= */
function buildTower(slot,type){ const T=TW[type],c=T.lv[0].cost; if(G.gold<c||slot.tower) return false; G.gold-=c; G.spent+=c;
  const t={type,lv:0,br:null,slot,x:slot.x,y:slot.y,z:slot.z,cd:.3,anim:0,top:0,spent:c,hp:0,max:0,hit:0,stun:0,buff:0,haste:0,reach:0,mode:'first'}; slot.tower=t; towers.push(t); setTowerMesh(t);
  if(type==='wall'){ t.max=t.hp=T.lv[0].hp; }
  addFx(t.x,t.y+.2,t.z,'#ffe08a',.5,2,5); snd('build'); shadowDirty=2; auras(); updUI(true); return true; }
function setTowerMesh(t){ if(t.mesh){ scene.remove(t.mesh); } const M=towerModel(t.type,t.lv,t.br); const g=new THREE.Group(); g.userData.td=1; const m=new THREE.Mesh(M.g,MAT); m.castShadow=true; m.receiveShadow=true; g.add(m);
  if(t.type==='catapult'){ t.arm=new THREE.Mesh(ARM,MAT); t.arm.position.set(0,1.45,-.2); t.arm.castShadow=true; g.add(t.arm); }
  if(t.type==='mage'){ t.cr=new THREE.Mesh(CRYG,CRYM[t.br||'n']); t.cr.position.y=M.crystal; g.add(t.cr); }
  g.position.set(t.x,t.y,t.z);
  if(t.type==='wall'){ const o=t.slot.on[0],r=ROUTES[o.r],e={k:0,off:0}; routePos(r,o.s,e); g.rotation.y=e.hd; } else g.rotation.y=Math.atan2(MAP.core.x-t.x,MAP.core.z-t.z);
  if(t.type!=='wall') g.scale.setScalar(TSC); scene.add(g); t.mesh=g; t.top=t.y+M.top*(t.type==='wall'?1:TSC); }
const TSC=1.3;   /* 塔も見やすいように少し大きく */
/* 軍旗の効き目（いちばん強い軍旗だけが効く） */
function auras(){ const B=towers.filter(t=>t.type==='banner');
  for(const t of towers){ t.buff=t.haste=t.reach=0; if(t.type==='banner'||t.type==='wall'||t.type==='mine') continue;
    for(const b of B){ const L=TS(b); if(Math.hypot(b.x-t.x,b.z-t.z)<=L.range){ t.buff=Math.max(t.buff,L.buff); t.haste=Math.max(t.haste,L.haste||0); t.reach=Math.max(t.reach,L.reach||0); } } } }
function nextCost(t,br){ const T=TW[t.type]; if(t.type==='wall') return t.lv<2?T.lv[t.lv+1].cost:0; if(t.lv===0) return T.lv[1].cost; if(t.lv===1&&br) return T.br[br].cost; return 0; }
function upgrade(t,br){ const T=TW[t.type]; const c=nextCost(t,br); if(!c||G.gold<c) return; G.gold-=c; G.spent+=c; t.spent+=c;
  if(t.type==='wall'){ t.lv++; const add=T.lv[t.lv].hp-T.lv[t.lv-1].hp; t.max=T.lv[t.lv].hp; t.hp=t.hp>0?Math.min(t.max,t.hp+add):t.max; }
  else if(t.lv===0) t.lv=1; else { t.lv=2; t.br=br; toast(`${T.br[br].name}になった！`); }
  setTowerMesh(t); if(t.type==='wall'&&t.hp>0) t.mesh.visible=true; addFx(t.x,t.y+.2,t.z,'#ffe08a',.6,2,6); snd('build'); shadowDirty=2; auras(); select(t.slot); updUI(true); }
function sell(t){ const back=Math.round(t.spent*(t.type==='wall'&&t.hp<=0?.3:.7)); G.gold+=back; scene.remove(t.mesh); towers.splice(towers.indexOf(t),1); t.slot.tower=null; popText(t.x,t.top,t.z,'+'+back); snd('coin'); shadowDirty=2; auras(); select(null); updUI(true); }
function repair(t){ const c=Math.round(t.spent*.35); if(G.gold<c) return; G.gold-=c; t.hp=t.max; t.mesh.visible=true; snd('build'); shadowDirty=2; select(t.slot); updUI(true); }

/* ================= 技 ================= */
function castMeteor(g){ if(G.cd.met>0) return; MET.on=true; MET.t=0; MET.x=g.x; MET.y=g.y; MET.z=g.z; G.cd.met=SK.met.cd; G.arm=null; aimHover=null; updUI(true); }
function castIce(){ if(G.cd.ice>0||!G.started) return; G.cd.ice=SK.ice.cd; for(const e of enemies){ if(e.dead) continue; e.slow=Math.max(e.slow,SK.ice.slow); e.slowT=Math.max(e.slowT,SK.ice.t); }
  for(const e of enemies.slice(0,30)) addFx(e.x,e.y+.5,e.z,'#bfe8ff',.7,1,4,1); flash('#9fdcff'); snd('ice'); toast('凍てつく風！ 魔物が凍りついた'); updUI(true); }
function castKnights(g){ if(G.cd.kn>0) return; let best=null,bd=22;
  for(const r of GROUND){ for(let s=0;s<r.len;s+=2){ const p=rawAt(r,s),d=Math.hypot(p[0]-g.x,p[1]-g.z); if(d<bd){ bd=d; best={r,s}; } } }
  if(!best){ toast('道の近くをタップしてください'); return; }
  const e={k:0,off:0}; routePos(best.r,best.s,e);
  squads.push({r:best.r,s:best.s,x:e.x,y:e.y,z:e.z,hd:e.hd,hp:SK.kn.hp,max:SK.kn.hp,t:SK.kn.t});
  G.cd.kn=SK.kn.cd; G.arm=null; aimHover=null; addFx(e.x,e.y+.3,e.z,'#c8d8ff',.7,2,8,1); snd('horn'); toast('援軍の騎士が道をふさいだ'); updUI(true); }

/* ================= 描画 ================= */
const _m=new THREE.Matrix4(),_q=new THREE.Quaternion(),_q2=new THREE.Quaternion(),_p=new THREE.Vector3(),_s=new THREE.Vector3(),_e=new THREE.Euler(),_up=V3(0,1,0),_z=V3(0,0,1);
const ELC={fast:[1.5,1.25,.55],tough:[1.15,1.15,1.35],regen:[.8,1.5,.8]};
function draw(dt,now){
  const cnt={}; let shn=0,au=0;
  for(const k in IM){ cnt[k]=0; }
  const aura=(x,y,z,r,col)=>{ if(au>=AURA.instanceMatrix.count) return; _p.set(x,y,z); _s.set(r,1,r); _m.compose(_p,_q.identity(),_s); AURA.setMatrixAt(au,_m); AURA.setColorAt(au++,_c.set(col)); };
  for(const e of enemies){ const k=e.t,im=IM[k],d=e.d,sz=d.size*GS*(e.el?1.18:1); if(cnt[k]>=im.body.instanceMatrix.count) continue; const i=cnt[k]++;
    e.ph+=dt*(d.air?9:(d.spd*(1-e.slow))*1.6);
    const bob=d.air?Math.sin(e.ph*.5)*.6:d.ghost?1+Math.sin(e.ph*.3)*.4:Math.abs(Math.sin(e.ph))*.12*sz, hop=e.jumpT>0?Math.sin((1-e.jumpT/.7)*Math.PI)*5:0, y=e.y+(d.air?(d.alt||0):0)+bob+hop;
    _q.setFromAxisAngle(_up,e.hd); if(!d.air){ _q2.setFromAxisAngle(_z,Math.sin(e.ph)*.06); _q.multiply(_q2); }
    if(k==='slime'||k==='slimelet'){ const sq=1+Math.sin(e.ph*1.4)*.12; _s.set(sz*(2-sq),sz*sq,sz*(2-sq)); } else _s.set(sz,sz,sz);
    _p.set(e.x,y,e.z); _m.compose(_p,_q,_s); im.body.setMatrixAt(i,_m);
    if(e.hit>0) _c.setRGB(1.8,.7,.6); else if(e.slowT>0&&e.slow>.6) _c.setRGB(.7,.9,1.6); else if(e.el) _c.setRGB(...ELC[e.el]); else if(e.curseT>0) _c.setRGB(1.2,.7,1.3); else if(e.slowT>0) _c.setRGB(.8,.85,1.3); else _c.setRGB(1,1,1);
    im.body.setColorAt(i,_c);
    if(e.sh>0&&shn<SHM.instanceMatrix.count){ SHM.setMatrixAt(shn,_m); SHM.setColorAt(shn++,_c); }
    if(im.L){ const f=Math.sin(e.ph)*.8; for(const sd of ['L','R']){ _q2.setFromEuler(_e.set(0,sd==='L'?Math.PI:0,f*-1)); const q=_q.clone().multiply(_q2); _p.set(e.x,y+.05*sz,e.z); _m.compose(_p,q,_s); im[sd].setMatrixAt(i,_m); } }
    if(e.el||d.boss) aura(e.x,(d.air?HOST.hy(e.x,e.z):e.y)+.15,e.z,sz*.75*(1+.08*Math.sin(now*.008)),d.boss?'#ff4a3a':e.el==='fast'?'#ffc040':e.el==='tough'?'#a0b8ff':'#60ff80'); }
  for(const k in IM){ const im=IM[k]; im.body.count=cnt[k]; im.body.instanceMatrix.needsUpdate=true; if(im.body.instanceColor) im.body.instanceColor.needsUpdate=true; if(im.L){ im.L.count=im.R.count=cnt[k]; im.L.instanceMatrix.needsUpdate=im.R.instanceMatrix.needsUpdate=true; } }
  SHM.count=shn; SHM.instanceMatrix.needsUpdate=true; SHM.instanceColor.needsUpdate=true;
  /* 騎士 */
  let kn=0; for(const q of squads) for(let j=0;j<3&&kn<KNM.instanceMatrix.count;j++){ const o=(j-1)*1.7,dx=Math.cos(q.hd),dz=-Math.sin(q.hd); _p.set(q.x+dx*o,q.y+Math.abs(Math.sin(now*.01+j))*.15,q.z+dz*o); _q.setFromAxisAngle(_up,q.hd+Math.PI); _s.set(2.2,2.2,2.2); _m.compose(_p,_q,_s); KNM.setMatrixAt(kn,_m); KNM.setColorAt(kn++,_c.setRGB(1,1,1)); }
  KNM.count=kn; KNM.instanceMatrix.needsUpdate=true;
  /* 体力の帯 */
  let b=0; const cq=camera.quaternion,right=V3(1,0,0).applyQuaternion(cq);
  const bar=(x,y,z,f,w,col)=>{ if(b>=BAR.instanceMatrix.count-1) return; const h=w*.13;
    _p.set(x-right.x*w/2,y,z-right.z*w/2); _s.set(w,h,1); _m.compose(_p,cq,_s); BAR.setMatrixAt(b,_m); BAR.setColorAt(b++,_c.set('#1a1020'));
    _p.set(x-right.x*w/2,y,z-right.z*w/2); _s.set(Math.max(.01,w*f),h*.7,1); _m.compose(_p,cq,_s); BAR.setMatrixAt(b,_m); BAR.setColorAt(b++,_c.set(col)); };
  for(const e of enemies){ if(e.hp>=e.max&&!e.d.boss&&!e.el&&!e.sh) continue; const sz=e.d.size*GS,yy=e.y+(e.d.air?(e.d.alt||0)+sz*.6:sz*1.25)+.6+(e.d.ghost?1:0),w=e.d.boss?7:e.el?3.4:2.6;
    bar(e.x,yy,e.z,e.hp/e.max,w,e.d.boss?'#ff5a5a':e.el?'#ffd04a':e.hp/e.max>.5?'#7ee26a':'#ffb84a');
    if(e.sh>0) bar(e.x,yy+w*.16,e.z,Math.min(1,e.sh/(e.d.shield*HP_MUL*D.hp*(e.el==='tough'?1.6:1))),w,'#c8ccd6'); }
  for(const t of towers) if(t.type==='wall'&&t.hp>0&&t.hp<t.max) bar(t.x,t.y+5.6,t.z,t.hp/t.max,6,'#8fd0ff');
  for(const q of squads) bar(q.x,q.y+4.6,q.z,q.hp/q.max,5,'#c8d8ff');
  BAR.count=b; BAR.instanceMatrix.needsUpdate=true; if(BAR.instanceColor) BAR.instanceColor.needsUpdate=true;
  /* 弾 */
  const pc={arrow:0,stone:0,bolt:0};
  for(const s of shots){ const kk=s.kind==='rock'?'stone':s.kind,m=PM[kk]; if(pc[kk]>=m.instanceMatrix.count) continue; _p.set(s.x,s.y,s.z);
    if(kk==='arrow'){ _q.setFromUnitVectors(_z,_s.set(s.dx,s.dy,s.dz).normalize()); _s.set(1.4,1.4,1.4); _c.setRGB(1,1,1); }
    else if(kk==='stone'){ _q.setFromEuler(_e.set(s.t*5,s.t*3,0)); const r=s.kind==='rock'?.8:1; _s.set(r,r,r); if(s.L&&s.L.fire) _c.setRGB(1.6,.6,.3); else if(s.L&&s.L.slow) _c.setRGB(.7,1.1,1.6); else _c.setRGB(1,1,1); }
    else { _q.identity(); const k=1+.25*Math.sin(now*.03+s.t*20); _s.set(k,k,k); _c.set(s.col||'#c9a8ff'); }
    _m.compose(_p,_q,_s); m.setMatrixAt(pc[kk],_m); m.setColorAt(pc[kk]++,_c); }
  for(const k in PM){ PM[k].count=pc[k]; PM[k].instanceMatrix.needsUpdate=true; PM[k].instanceColor.needsUpdate=true; }
  /* 光の輪 */
  let fr=0,fp=0;
  for(const f of fx){ const k=f.t/f.dur,r=f.r0+(f.r1-f.r0)*(1-Math.pow(1-k,2)),fade=1-k;
    if(f.puff&&fp<PUFF.instanceMatrix.count){ _p.set(f.x,f.y+r*.25,f.z); _s.set(r*.55,r*.4,r*.55); _m.compose(_p,_q.identity(),_s); PUFF.setMatrixAt(fp,_m); _c.copy(f.col).multiplyScalar(fade*.6); PUFF.setColorAt(fp++,_c); }
    if(fr<FXM.instanceMatrix.count){ _p.set(f.x,f.y,f.z); _s.set(r,1,r); _m.compose(_p,_q.identity(),_s); FXM.setMatrixAt(fr,_m); _c.copy(f.col).multiplyScalar(fade); FXM.setColorAt(fr++,_c); } }
  FXM.count=fr; FXM.instanceMatrix.needsUpdate=true; if(FXM.instanceColor) FXM.instanceColor.needsUpdate=true;
  PUFF.count=fp; PUFF.instanceMatrix.needsUpdate=true; if(PUFF.instanceColor) PUFF.instanceColor.needsUpdate=true;
  /* 燃える床・止められた塔・軍旗の効いている塔 */
  for(const f of fires) aura(f.x,f.y+.2,f.z,f.r*(.9+.1*Math.sin(now*.02)),'#ff6a1a');
  for(const t of towers){ if(t.stun>0) aura(t.x,t.top+1.5,t.z,1.6+.3*Math.sin(now*.02),'#ffe060'); else if(t.buff>0) aura(t.x,t.y+.25,t.z,3.4,'#7a5a20'); }
  AURA.count=au; AURA.instanceMatrix.needsUpdate=true; AURA.instanceColor.needsUpdate=true;
  /* 置き場所 */
  let si=0; const pulse=.85+.15*Math.sin(now*.004);
  for(const s of SLOTS){ const show=!s.tower||(s.wall&&s.tower.hp<=0); const sel=SEL===s;
    _p.set(s.x,s.y+.12,s.z); const k=(show||sel?(sel?1.15:pulse):0)*Math.max(1,cam.d/150); _s.set(s.wall?k*1.5:k,1,s.wall?k*.75:k);
    _q.setFromAxisAngle(_up,s.wall&&s.on?wallYaw(s):0); _m.compose(_p,_q,_s); SLOTM.setMatrixAt(si,_m); SLOTM.setColorAt(si++,_c.set(sel?'#ffffff':s.wall?'#ff8a3a':'#ffc534')); }
  SLOTM.count=si; SLOTM.instanceMatrix.needsUpdate=true; if(SLOTM.instanceColor) SLOTM.instanceColor.needsUpdate=true;
  /* 塔の動き */
  for(const t of towers){ if(t.arm){ const a=t.anim>0?(t.anim>.35?-1.6*(.5-t.anim)/.15:-1.6*t.anim/.35):0; t.arm.rotation.x=a+.35; }
    if(t.cr){ t.cr.position.y=towerModel('mage',t.lv,t.br).crystal+Math.sin(now*.003+t.x)*.35; t.cr.rotation.y=now*.0015; t.cr.material=t.anim>.3?CRYM.hot:CRYM[t.br||'n']; }
    if(t.type==='wall'&&t.mesh) t.mesh.visible=t.hp>0; }
  /* 門・泉 */
  for(const g of portals){ g.children[0].rotation.z+=dt*.8; g.children[1].material.opacity=.55+.2*Math.sin(now*.004); }
  coreGem.rotation.y+=dt*.9; coreGem.position.y=4.4+Math.sin(now*.002)*.3; coreFlash=Math.max(0,coreFlash-dt);
  coreGem.material.emissive.set(coreFlash>0?'#ff3a3a':'#3ab0ff'); coreRing.material.color.set(coreFlash>0?'#ff5a5a':'#6ad0ff'); const cs=1+Math.sin(now*.003)*.06; coreRing.scale.set(cs,1,cs);
  chev.offset.x-=dt*.55;
  /* 流星・ねらいの輪 */
  if(MET.on){ const k=MET.t/.9; metBall.visible=true; metBall.position.set(MET.x-30*(1-k),MET.y+70*(1-k),MET.z-20*(1-k)); } else metBall.visible=false;
  aimRing.visible=!!G.arm&&!!aimHover; if(aimRing.visible){ const r=G.arm==='met'?SK.met.r:4; aimRing.position.set(aimHover.x,aimHover.y+.2,aimHover.z); aimRing.scale.set(r,1,r); aimRing.material.color.set(G.arm==='met'?'#ff8a3a':'#c8d8ff'); }
}
function wallYaw(s){ const o=s.on[0],r=ROUTES[o.r],e={k:0,off:0}; routePos(r,o.s,e); return e.hd; }
/* ================= カメラ ================= */
const C0=MAP.cam,DMIN=35,DMAX=380;
/* はじめの距離: 横 w m・縦 h m がおさまるように（縦長のスマホでは遠め） */
function fitD(){ const vf=48*Math.PI/360,hf=Math.atan(Math.tan(vf)*innerWidth/innerHeight); return clamp(Math.max((C0.w||140)/2/Math.tan(hf),(C0.h||100)/2/Math.tan(vf)*.8),DMIN,DMAX); }
const cam={x:C0.x,z:C0.z,d:C0.d||fitD(),yaw:C0.yaw||0,p:C0.pitch||.98,ty:HOST.hy(C0.x,C0.z)}, camT=Object.assign({},cam);
function camApply(dt){ const k=Math.min(1,dt*10); for(const q of ['x','z','d','yaw']) cam[q]+=(camT[q]-cam[q])*k;
  const gy=HOST.hy(cam.x,cam.z); cam.ty+=(gy-cam.ty)*Math.min(1,dt*3);
  const cp=Math.cos(cam.p),sp=Math.sin(cam.p); let sx=0,sz=0; if(shake>0){ shake-=dt; sx=(Math.random()-.5)*shake*3; sz=(Math.random()-.5)*shake*3; }
  camera.position.set(cam.x+Math.sin(cam.yaw)*cp*cam.d+sx,cam.ty+sp*cam.d,cam.z+Math.cos(cam.yaw)*cp*cam.d+sz); camera.lookAt(cam.x+sx,cam.ty,cam.z+sz); }
function camClamp(){ const B=C0.bounds; camT.x=clamp(camT.x,B.x0,B.x1); camT.z=clamp(camT.z,B.z0,B.z1); camT.d=clamp(camT.d,DMIN,DMAX); }
function pan(dx,dy){ const k=2*cam.d*Math.tan(camera.fov*Math.PI/360)/innerHeight, c=Math.cos(cam.yaw),s=Math.sin(cam.yaw);
  camT.x-=(dx*c+dy*s/Math.sin(cam.p))*k; camT.z-=(-dx*s+dy*c/Math.sin(cam.p))*k; camClamp(); }
function toScreen(x,y,z){ _p.set(x,y,z).project(camera); return [(_p.x+1)/2*innerWidth,(1-_p.y)/2*innerHeight,_p.z]; }
function toGround(px,py){ const nd=V3(px/innerWidth*2-1,-(py/innerHeight)*2+1,.5).unproject(camera).sub(camera.position).normalize(); let h=cam.ty,x=0,z=0;
  for(let i=0;i<4;i++){ if(Math.abs(nd.y)<1e-4) return null; const t=(h-camera.position.y)/nd.y; if(t<0) return null; x=camera.position.x+nd.x*t; z=camera.position.z+nd.z*t; h=HOST.hy(x,z); } return {x,y:h,z}; }

/* ================= 操作 ================= */
const ptrs=new Map(); let gesture=null, aimHover=null;
function onDown(ev){ unlockAudio(); ev.preventDefault(); ptrs.set(ev.pointerId,{x:ev.clientX,y:ev.clientY,x0:ev.clientX,y0:ev.clientY,t0:performance.now()});
  if(ptrs.size===2){ const [a,b]=[...ptrs.values()]; gesture={d:Math.hypot(a.x-b.x,a.y-b.y),ang:Math.atan2(b.y-a.y,b.x-a.x),cd:camT.d,cy:camT.yaw,moved:true}; }
  else if(ptrs.size===1) gesture={moved:false}; }
function onMove(ev){ const p=ptrs.get(ev.pointerId); if(!p){ if(G.arm&&!isTouch) aimHover=toGround(ev.clientX,ev.clientY); return; }
  const dx=ev.clientX-p.x,dy=ev.clientY-p.y; p.x=ev.clientX; p.y=ev.clientY;
  if(ptrs.size>=2&&gesture&&gesture.cd){ const [a,b]=[...ptrs.values()]; const d=Math.hypot(a.x-b.x,a.y-b.y),ang=Math.atan2(b.y-a.y,b.x-a.x); camT.d=gesture.cd*gesture.d/Math.max(20,d); camT.yaw=gesture.cy+(ang-gesture.ang); camClamp(); return; }
  if(gesture&&!gesture.moved&&Math.hypot(ev.clientX-p.x0,ev.clientY-p.y0)>9) gesture.moved=true;
  if(G.arm) aimHover=toGround(ev.clientX,ev.clientY);
  if(gesture&&gesture.moved) pan(dx,dy); }
function onUp(ev){ const p=ptrs.get(ev.pointerId); ptrs.delete(ev.pointerId); if(!p) return;
  if(ptrs.size===0&&gesture&&!gesture.moved&&!gesture.cd) tap(p.x0,p.y0);
  if(ptrs.size===0) gesture=null; else if(ptrs.size===1) gesture={moved:true}; }
function tap(px,py){
  if(G.arm){ const g=toGround(px,py); if(g){ if(G.arm==='met') castMeteor(g); else castKnights(g); } return; }
  let best=null,bd=40*40;
  for(const s of SLOTS){ const [x,y,z]=toScreen(s.x,s.y+(s.tower?Math.min(4,s.tower.top-s.y):.5),s.z); if(z>1) continue; const d=(x-px)**2+(y-py)**2; if(d<bd){ bd=d; best=s; } }
  if(!best) for(const s of SLOTS){ if(!s.tower) continue; const [x,y,z]=toScreen(s.x,s.tower.top-1,s.z); if(z>1) continue; const d=(x-px)**2+(y-py)**2; if(d<44*44&&d<bd){ bd=d; best=s; } }
  select(best===SEL?null:best); }
function unlockAudio(){ try{ if(!AC) AC=new (window.AudioContext||window.webkitAudioContext)(); if(AC.state==='suspended') AC.resume(); }catch(e){} }

/* ================= 画面（HTML） ================= */
const ICON={
  archer:'<svg viewBox="0 0 32 32" fill="currentColor"><path d="M9 29h14l-2-17H11z"/><path d="M8 12h16v-3h-2v1.5h-2V9h-2v1.5h-4V9h-2v1.5h-2V9H8z"/><path d="M9 9 16 2l7 7z" opacity=".75"/><path d="M15 17h2v4h-2z" fill="#140f26"/></svg>',
  catapult:'<svg viewBox="0 0 32 32" fill="currentColor"><circle cx="9" cy="25" r="3.2"/><circle cx="23" cy="25" r="3.2"/><path d="M5 20h22v3H5z"/><path d="m12 21 12-15 2 1.6L14.6 22z"/><circle cx="25.5" cy="5.5" r="3"/><path d="M10 21l4-8h2l-2.4 8z"/></svg>',
  mage:'<svg viewBox="0 0 32 32" fill="currentColor"><path d="M11 30h10l-1.5-14h-7z"/><path d="M9.5 16h13L16 5z" opacity=".8"/><path d="m16 0 3 3.5-3 3.5-3-3.5z" fill="#9fe8ff"/></svg>',
  banner:'<svg viewBox="0 0 32 32" fill="currentColor"><path d="M8 30h10v-3H8z"/><path d="M12 27V3h2v24z"/><path d="M14 4h13l-3 5 3 5H14z" fill="#e85a4a"/><circle cx="13" cy="3" r="2" fill="#e8c860"/></svg>',
  mine:'<svg viewBox="0 0 32 32" fill="currentColor"><path d="M3 26 10 9l7 6 4-5 8 16z" opacity=".7"/><path d="M11 26v-8h8v8z" fill="#140f26"/><circle cx="23" cy="25" r="4" fill="#ffd040"/><circle cx="27" cy="27" r="2.6" fill="#ffd040"/></svg>',
  wall:'<svg viewBox="0 0 32 32" fill="currentColor"><path d="M2 12h4V9h3v3h4V9h6v3h4V9h3v3h4v16H2z"/><path d="M2 17h28M2 22h28M9 12v5M23 12v5M16 17v5M6 22v6M26 22v6" stroke="#140f26" stroke-width="1.2"/></svg>'
};
const TWI=(k,br)=>`<img class="twi" src="${BASE}img/tw/${k}${br&&k!=='mine'?'-'+br:''}.webp" alt="">`;
const SVG_COIN='<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="#f0c040" stroke="#a87a10"/><path d="M8 4v8M5.8 6.2h4.4" stroke="#a87a10" stroke-width="1.4"/></svg>';
const SVG_GEM='<svg viewBox="0 0 16 16"><path d="M8 1 14 7 8 15 2 7z" fill="#8fe3ff" stroke="#2a8ac0"/></svg>';
const SVG_STAR='<svg viewBox="0 0 16 16"><path d="M8 1l2.1 4.6 5 .5-3.8 3.3 1.1 4.9L8 11.8 3.6 14.3l1.1-4.9L.9 6.1l5-.5z" fill="#ffd24a"/></svg>';
const SK_ICON={met:'<svg viewBox="0 0 24 24" fill="none" stroke="#ffd09a" stroke-width="2"><circle cx="15" cy="15" r="5" fill="#ff9a40" stroke="none"/><path d="M11 11 3 3M14 9 8 2M9 14 2 8"/></svg>',
  ice:'<svg viewBox="0 0 24 24" fill="none" stroke="#bfe8ff" stroke-width="2"><path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 3 3-3M9 20l3-3 3 3"/></svg>',
  kn:'<svg viewBox="0 0 24 24" fill="#dfe4ee"><path d="M12 2 5 5v6c0 5 3 9 7 11 4-2 7-6 7-11V5z" fill="#2a4a8a" stroke="#dfe4ee" stroke-width="1.5"/><path d="M11 6h2v12h-2zM8 10h8v2H8z"/></svg>'};
const root=document.createElement('div'); root.id='td';
const diffChips=()=>Object.entries(DIFFS).map(([k,v])=>`<button data-diff="${k}" class="${k===DK?'on':''}">${v.name}<small>点×${v.score}</small></button>`).join('');
const foeList=NEWHERE.map(k=>`<li>${faceImg(k,'fb')}<span><b>${EN[k].name}</b>〈${EN[k].tag}〉 ${EN[k].tip}</span></li>`).join('');
root.innerHTML=`
<div id="tdTop"><div id="tdStat"><span class="nm mc">${MAP.name}　防衛戦<i id="tdDiffNm"></i></span><div class="row"><span class="tdChip gold">${SVG_COIN}<span id="tdGold">0</span></span><span class="tdChip life" id="tdLife">${SVG_GEM}<span id="tdLives">0</span></span><span class="tdChip wave" id="tdWv">第0波</span><span class="tdChip score">${SVG_STAR}<span id="tdScore">0</span></span></div><div id="tdCombo"></div></div>
  <span class="sp"></span><div class="btns"><button class="tdRnd pe" id="tdSpd" aria-label="速さ">×1</button><button class="tdRnd pe" id="tdPause" aria-label="一時停止">❚❚</button></div></div>
<div id="tdBot"><div id="tdNext"></div><div id="tdBar"><div class="tdSk">${['met','ice','kn'].map(k=>`<button class="pe tdSkB" data-sk="${k}" aria-label="${SK[k].name}">${SK_ICON[k]}${SK[k].name}<i></i></button>`).join('')}</div><button class="pe" id="tdWave">防衛開始</button>
  <button class="tdRnd pe" id="tdRot" aria-label="回す">⟳</button></div></div>
<div id="tdSheet" class="pe" hidden></div>
<div id="tdToast"></div><div id="tdBanner"></div><div id="tdCenter"></div><div id="tdFoe" class="pe" hidden></div><div id="tdFlash"></div><div id="tdPops"></div>
<div class="tdOv mc" id="tdIntro"><div class="tdBrief" style="background-image:url('${BASE}img/brief-top.webp'),url('${BASE}img/brief-bot.webp'),url('${BASE}img/brief-mid.webp')"><div class="bT"><p class="k">世界さんぽディフェンス・第${STAGE_I+1}ステージ</p><h2>${MAP.name}</h2></div><div class="bP">
  <p class="st">${MAP.intro||''}</p>
  <p class="k2">難易度</p><div class="tdTog tdDiff">${diffChips()}</div>
  <p class="k2">遊び方</p><div class="tdTog tdMode"><button data-mode="n" class="${ENDLESS?'':'on'}">10波を守る</button><button data-mode="e" class="${ENDLESS?'on':''}" ${CLEARED?'':'disabled'}>無限モード${CLEARED?'':'<small>クリアで解放</small>'}</button></div>
  ${foeList?`<p class="k2">このステージで初めて出る魔物</p><ul class="foes">${foeList}</ul>`:''}
  <p class="k2" id="tdBest"></p>
  </div><button class="bGo" id="tdGo">配置をはじめる</button><a class="bBk" href="${HOME}#stages">ステージ選び</a></div></div>
<div class="tdOv" id="tdMenu" hidden><div class="tdBox mc"><p class="k">一時停止</p><h2>作戦会議</h2>
  <div class="tdTog"><button id="tdSnd">音</button><button id="tdLt">軽い画質</button></div>
  <ul class="tips"><li>金色の輪に塔を建て、Lv3で二つの道から一つを選ぶ。<b>軍旗の塔</b>は近くの塔を強くし、<b>金鉱</b>は波ごとに金貨を生む</li><li>塔をタップすると<b>狙う相手</b>を変えられる。回復僧は「固い敵」でまっ先に</li><li>波を<b>早めに呼ぶ</b>・<b>1体も通さない</b>・<b>続けて倒す（コンボ）</b>と点が増える。貯めた金貨には利子がつく</li></ul>
  <div class="acts"><button class="go" id="tdRes">再開</button><button id="tdRetry">はじめからやり直す</button><a href="${HOME}#stages">ステージ選び</a><a id="tdWalk" href="${location.pathname}">この名所をさんぽする</a></div></div></div>
<div class="tdOv" id="tdEnd" hidden><div class="tdBox mc" id="tdEndBox"></div></div>
${BENCH?'<div id="tdFps"></div>':''}`;
document.body.appendChild(root);
const touch=document.createElement('div'); touch.id='tdTouch'; document.body.appendChild(touch);
root.addEventListener('pointerdown',unlockAudio);
{ const l=document.createElement('link'); l.rel='stylesheet'; l.href=BASE+'td.css?v=5'; document.head.appendChild(l); }
/* さんぽの画面（地図・ボタン・案内）は隠す */
for(const el of [...document.body.children]){ if(el===root||el===touch||el.contains(renderer.domElement)||el.tagName==='SCRIPT'||el.tagName==='STYLE'||el.tagName==='LINK') continue; el.style.display='none'; }
touch.addEventListener('pointerdown',onDown); addEventListener('pointermove',onMove); addEventListener('pointerup',onUp); addEventListener('pointercancel',onUp);
touch.addEventListener('wheel',ev=>{ ev.preventDefault(); camT.d*=Math.exp(ev.deltaY*.0012); camClamp(); },{passive:false});
touch.addEventListener('contextmenu',ev=>ev.preventDefault());
addEventListener('keydown',ev=>{ if(ev.key===' '){ ev.preventDefault(); togglePause(); } if(ev.key==='q') camT.yaw-=Math.PI/4; if(ev.key==='e') camT.yaw+=Math.PI/4; });

/* はじめの画面：難易度とモード */
function bestOf(dk,endl){ const b=((SV.best||{})[MAP.id]||{})[(endl?'∞':'')+dk]; return b; }
function renderIntro(){ root.querySelectorAll('[data-diff]').forEach(b=>b.classList.toggle('on',b.dataset.diff===DK)); root.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('on',(b.dataset.mode==='e')===ENDLESS));
  const b=bestOf(DK,ENDLESS); $('tdBest').innerHTML=b?`自己ベスト（${D.name}${ENDLESS?'・無限':''}）：<b>${fmt(b.score)}点</b>${ENDLESS?`・第${b.wave}波`:b.stars?'　'+'★'.repeat(b.stars):''}`:`自己ベスト（${D.name}${ENDLESS?'・無限':''}）：まだなし`;
  $('tdDiffNm').textContent=`・${D.name}${ENDLESS?'・無限':''}`; }
root.querySelectorAll('[data-diff]').forEach(b=>b.onclick=()=>{ DK=b.dataset.diff; SV.diff=DK; save(); resetForDiff(); renderIntro(); updUI(true); });
root.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{ if(b.disabled) return; ENDLESS=b.dataset.mode==='e'; renderIntro(); updUI(true); });

let SEL=null;
function select(s){ SEL=s; const sh=$('tdSheet'); if(s) refreshSheet.k=sheetKey(s);
  if(!s){ sh.hidden=true; $('tdBot').hidden=false; rangeG.visible=false; return; }
  $('tdBot').hidden=true; sh.hidden=false; const t=s.tower;
  const coin=c=>`${SVG_COIN.replace('<svg','<svg style="width:12px;height:12px;vertical-align:-1px"')} ${c}`;
  if(!t){ const types=s.wall?['wall']:TW_ORDER;
    sh.innerHTML=`<h3 class="mc">${s.wall?'道をふさぐ':'塔を建てる'}<button class="x" data-x>✕</button></h3><div class="tdCards${s.wall?' one':''}">`+types.map(k=>{ const T=TW[k],L=T.lv[0];
      return `<button class="tdCard" data-b="${k}" data-cost="${L.cost}" ${G.gold<L.cost?'disabled':''}>${TWI(k)}<b class="mc">${T.name}</b><small>${T.desc}</small>${T.good?`<em>◎${T.good}</em>`:''}<span class="c">${coin(L.cost)}</span></button>`; }).join('')+'</div>';
    showRange(s,s.wall?0:TW.archer.lv[0].range,true); }
  else { const T=TW[t.type],L=TS(t),dead=t.type==='wall'&&t.hp<=0;
    let stat='';
    if(t.type==='wall') stat=`<span>耐久 <b id="tdWhp">${Math.max(0,Math.round(t.hp))}/${t.max}</b></span>`;
    else if(t.type==='banner') stat=`<span>まわり <b>${L.range}m</b></span><span>威力 <b>+${Math.round(L.buff*100)}%</b></span>${L.haste?`<span>速さ <b>+${Math.round(L.haste*100)}%</b></span>`:''}${L.reach?`<span>射程 <b>+${Math.round(L.reach*100)}%</b></span>`:''}`;
    else if(t.type==='mine') stat=`<span>波ごとに <b>+${L.inc}</b> 金貨</span>${L.interest?`<span>利子 <b>+${Math.round(L.interest*100)}%</b></span>`:''}`;
    else stat=`<span>威力 <b>${Math.round(L.dmg*(1+t.buff))}</b>${t.buff?`<i>（軍旗+${Math.round(t.buff*100)}%）</i>`:''}</span><span>射程 <b>${Math.round(L.range*(1+t.reach))}m</b></span><span>間隔 <b>${(L.rate/(1+t.haste)).toFixed(2)}秒</b></span>${L.splash?`<span>範囲 <b>${L.splash}m</b></span>`:''}${L.slow?`<span>足止め <b>${Math.round(L.slow*100)}%</b></span>`:''}${L.chain?`<span>連鎖 <b>${L.chain}</b></span>`:''}${L.curse?`<span>呪い <b>+${Math.round(L.curse*100)}%</b></span>`:''}${L.fire?`<span>燃える床</span>`:''}${L.pierce?`<span>鎧を半分通す</span>`:''}`;
    if(t.stun>0) stat+=`<span class="bad">岩で止められている</span>`;
    const modes=T.modes?`<div class="tdModes">狙う：${T.modes.map(m=>`<button data-mode2="${m}" class="${t.mode===m?'on':''}">${MODE_NAME[m]}</button>`).join('')}</div>`:'';
    let act='';
    if(dead) act=`<button class="up" data-rep data-cost="${Math.round(t.spent*.35)}" ${G.gold<Math.round(t.spent*.35)?'disabled':''}>建て直す<small>${Math.round(t.spent*.35)}</small></button>`;
    else if(t.type==='wall'){ const c=nextCost(t); act=c?`<button class="up" data-up data-cost="${c}" ${G.gold<c?'disabled':''}>強化<small>${c}　耐久→${T.lv[t.lv+1].hp}</small></button>`:'<button disabled>最大まで強化</button>'; if(t.hp<t.max) act+=`<button data-rep data-cost="${Math.round(t.spent*.35)}" ${G.gold<Math.round(t.spent*.35)?'disabled':''}>修理<small>${Math.round(t.spent*.35)}</small></button>`; }
    else if(t.lv===0){ const c=nextCost(t),N=T.lv[1]; act=`<button class="up" data-up data-cost="${c}" ${G.gold<c?'disabled':''}>強化 Lv2<small>${c}　${N.dmg?'威力→'+N.dmg:N.inc?'金貨→'+N.inc:'威力+'+Math.round(N.buff*100)+'%'}</small></button>`; }
    else if(t.lv===1) act=['a','b'].map(k=>{ const B=T.br[k]; return `<button class="up br" data-br="${k}" data-cost="${B.cost}" ${G.gold<B.cost?'disabled':''}>${TWI(t.type,k)}<span><b>${B.name}</b><small>${B.cost}　${B.desc}</small></span></button>`; }).join('');
    else act='<button disabled>最大まで強化</button>';
    sh.innerHTML=`<h3 class="mc">${tname(t)}　Lv${t.lv+1}${dead?'（壊れている）':''}<button class="x" data-x>✕</button></h3><div class="tdInfo">${TWI(t.type,t.br)}<div class="st">${stat}</div></div>${modes}
      ${t.lv===1&&t.type!=='wall'?'<p class="tdHint">Lv3は二つの道のどちらか一つ（あとから変えられない）</p>':''}<div class="tdAct">${act}<button class="sell" data-sell>売る<small>+${Math.round(t.spent*(dead?.3:.7))}</small></button></div>`;
    showRange(s,t.type==='wall'||t.type==='mine'?0:L.range*(t.type==='banner'?1:1+t.reach)); }
  sh.querySelectorAll('[data-b]').forEach(b=>b.onclick=()=>{ if(buildTower(s,b.dataset.b)) select(s); });
  sh.querySelectorAll('[data-b]').forEach(b=>{ b.onpointerenter=()=>{ const T=TW[b.dataset.b]; if(!T.wall&&!T.income) showRange(s,T.lv[0].range,true); }; });
  sh.querySelectorAll('[data-br]').forEach(b=>b.onclick=()=>upgrade(t,b.dataset.br));
  sh.querySelectorAll('[data-mode2]').forEach(b=>b.onclick=()=>{ t.mode=b.dataset.mode2; select(s); });
  const q=(a,f)=>{ const b=sh.querySelector(a); if(b) b.onclick=f; };
  q('[data-x]',()=>select(null)); q('[data-up]',()=>upgrade(t)); q('[data-sell]',()=>sell(t)); q('[data-rep]',()=>repair(t));
}
function sheetKey(s){ const t=s.tower; return [s.i,t?t.type+t.lv+(t.br||''):'',!!(t&&t.type==='wall'&&t.hp<=0),!!(t&&t.type==='wall'&&t.hp<t.max),!!(t&&t.stun>0)].join(','); }
function showRange(s,r,preview){ if(!r){ rangeG.visible=false; return; } rangeG.visible=true; rangeG.position.set(s.x,s.y+.3,s.z); rangeG.scale.set(r,1,r); rangeRing.material.color.set(preview?'#a8e0ff':s.tower&&s.tower.type==='banner'?'#ffb060':'#ffe08a'); rangeFill.material.color.copy(rangeRing.material.color); }
let toastT=0; function toast(t){ const el=$('tdToast'); el.textContent=t; el.style.opacity=1; clearTimeout(toastT); toastT=setTimeout(()=>el.style.opacity=0,2600); }
let banT=0; function banner(a,b,boss){ const el=$('tdBanner'); el.className=boss?'boss':''; el.innerHTML=`<div class="rb"><span class="mc">${a}</span></div>${b?`<small>${b}</small>`:''}`; el.style.opacity=1; clearTimeout(banT); banT=setTimeout(()=>el.style.opacity=0,2600); }
let cenT=0; function popCenter(t){ const el=$('tdCenter'); el.textContent=t; el.classList.remove('go'); void el.offsetWidth; el.classList.add('go'); clearTimeout(cenT); cenT=setTimeout(()=>el.classList.remove('go'),1600); }
function comboShow(){ const el=$('tdCombo'); el.innerHTML=`<b>${G.combo}</b>コンボ <small>×${(1+Math.min(G.combo,30)*.04).toFixed(2)}</small>`; el.classList.remove('go'); void el.offsetWidth; el.classList.add('go'); }
function flash(col){ const el=$('tdFlash'); el.style.background=col; el.classList.remove('go'); void el.offsetWidth; el.classList.add('go'); }
let foeT=0; function newFoe(k){ const d=EN[k],el=$('tdFoe'); el.innerHTML=`${faceImg(k,'fp')}<div><p class="k">新しい魔物</p><b class="mc">${d.name}</b>${d.tag?`〈${d.tag}〉`:''}<span>${d.tip}</span></div>`; el.hidden=false; clearTimeout(foeT); foeT=setTimeout(()=>el.hidden=true,5200); el.onclick=()=>el.hidden=true; }
/* 浮き文字（金貨） */
const pops=[]; function popText(x,y,z,txt,col){ if(pops.length>16){ const o=pops.shift(); o.el.remove(); } const el=document.createElement('div'); el.className='tdPop'; el.textContent=txt; if(col) el.style.color=col; $('tdPops').appendChild(el); pops.push({el,x,y,z,t:0}); }
function popGold(e,g){ popText(e.x,e.y+e.d.size*GS*1.3,e.z,'+'+g); }
function drawPops(dt){ for(let i=pops.length-1;i>=0;i--){ const p=pops[i]; p.t+=dt; if(p.t>1){ p.el.remove(); pops.splice(i,1); continue; } const [x,y,z]=toScreen(p.x,p.y+p.t*3,p.z); p.el.style.transform=`translate(${x-10}px,${y}px)`; p.el.style.opacity=z>1?0:1-p.t*p.t; } }

let uiT=0, last={};
function updUI(force){ const set=(id,v)=>{ if(last[id]!==v){ last[id]=v; $(id).innerHTML=v; } };
  set('tdGold',String(Math.floor(G.gold))); set('tdLives',String(Math.max(0,G.lives))); set('tdScore',fmt(G.score));
  set('tdWv',ENDLESS?`第${Math.max(0,G.wave+1)}波<small>∞</small>`:`第${Math.max(0,G.wave+1)}/${WAVES.length}波`);
  const wb=$('tdWave'), nx=G.wave+1, W=waveAt(nx);
  if(!G.started){ wb.disabled=false; set('tdWave','防衛開始<small>第1波を呼ぶ</small>'); set('tdNext',`第1波「${WAVES[0].name}」：<b>${waveText(0,1)}</b>`); }
  else if(!ENDLESS&&G.wave>=WAVES.length-1){ wb.disabled=true; set('tdWave',G.spawnDone?'最後の波<small>残りを倒せ</small>':'最後の波<small>敵が出てくる</small>'); set('tdNext',`残る敵 <b>${enemies.length+G.queue.length}</b>`); }
  else if(G.nextT>0){ wb.disabled=false; set('tdWave',`次の波を呼ぶ<small>あと${Math.ceil(G.nextT)}秒・早いほど得</small>`); set('tdNext',`第${nx+1}波「${W.name}」：<b>${waveText(nx,1)}</b>`); }
  else { wb.disabled=true; set('tdWave',`第${G.wave+1}波<small>敵が出てくる</small>`); set('tdNext',`次 第${nx+1}波「${W.name}」：<b>${waveText(nx,1)}</b>`); }
  root.querySelectorAll('[data-sk]').forEach(b=>{ const k=b.dataset.sk,c=G.cd[k]; b.disabled=c>0||!G.started; b.classList.toggle('arm',G.arm===k); b.querySelector('i').style.top=(c>0?(1-c/SK[k].cd)*100:100)+'%'; });
  if(G.combo<5) $('tdCombo').classList.remove('go');
  if(SEL&&!$('tdSheet').hidden) refreshSheet();
}
/* シートは作り直さず、押せる・押せないと耐久だけ書きかえる（押している最中に消えないように） */
function refreshSheet(){ const t=SEL.tower,k=sheetKey(SEL);
  if(k!==refreshSheet.k){ refreshSheet.k=k; select(SEL); return; }
  $('tdSheet').querySelectorAll('[data-cost]').forEach(b=>b.disabled=G.gold<+b.dataset.cost);
  const w=$('tdWhp'); if(w&&t) w.textContent=Math.max(0,Math.round(t.hp))+'/'+t.max; }
$('tdWave').onclick=()=>{ if(!G.started) callWave(false); else if(G.nextT>0) callWave(true); };
root.querySelectorAll('[data-sk]').forEach(b=>b.onclick=()=>{ const k=b.dataset.sk; if(G.cd[k]>0||!G.started) return;
  if(k==='ice'){ castIce(); return; }
  G.arm=G.arm===k?null:k; if(G.arm){ select(null); toast(SK[k].tip); } aimHover=null; updUI(true); });
$('tdRot').onclick=()=>{ camT.yaw+=Math.PI/4; };
$('tdSpd').onclick=()=>{ G.speed=G.speed===1?2:G.speed===2?3:1; $('tdSpd').textContent='×'+G.speed; $('tdSpd').classList.toggle('on',G.speed>1); };
function togglePause(f){ G.paused=f===undefined?!G.paused:f; $('tdMenu').hidden=!G.paused; renderTogs(); }
$('tdPause').onclick=()=>togglePause(true); $('tdRes').onclick=()=>togglePause(false);
$('tdRetry').onclick=()=>restart();
function restart(endl){ const u=new URL(location.href); u.searchParams.set('diff',DK); if(endl!=null?endl:ENDLESS) u.searchParams.set('endless',''); else u.searchParams.delete('endless'); location.href=u.pathname+'?'+u.searchParams.toString().replace(/=(&|$)/g,'$1'); }
function renderTogs(){ $('tdSnd').textContent='音：'+(OPT.sound?'あり':'なし'); $('tdSnd').classList.toggle('on',OPT.sound); $('tdLt').textContent='軽い画質：'+(OPT.light?'オン':'オフ'); $('tdLt').classList.toggle('on',OPT.light); }
$('tdSnd').onclick=()=>{ OPT.sound=!OPT.sound; SV.opt=OPT; save(); renderTogs(); };
$('tdLt').onclick=()=>{ OPT.light=!OPT.light; SV.opt=OPT; save(); applyQual(); renderTogs(); };
$('tdGo').onclick=()=>{ $('tdIntro').hidden=true; unlockAudio(); snd('build'); resetForDiff(); updUI(true); toast('金色の輪をタップして塔を建てよう'); };
function applyQual(){ if(HOST.setQual) HOST.setQual(OPT.light?'low':'high'); const pr=Math.min(window.devicePixelRatio||1,OPT.light?1:(isTouch?1.5:1.75)); renderer.setPixelRatio(pr); renderer.setSize(innerWidth,innerHeight); shadowDirty=2; }

/* ================= 結果 ================= */
let RESULT=null;
/* 結果画面の背景（城と金の枠。上＝勝敗、中＝点数と記録、下＝ボタン3つ） */
const RES_BG=BASE+'img/result-bg.webp';
const resImg=new Image(); resImg.src=RES_BG;
['archer','catapult','mage','banner','mine','wall'].forEach(k=>['',...(k==='mine'||k==='wall'?[]:['a','b'])].forEach(b=>{ const i=new Image(); i.src=`${BASE}img/tw/${k}${b?'-'+b:''}.webp`; }));
['rib','rib-boss','brief-top','brief-mid','brief-bot'].forEach(n=>{ const i=new Image(); i.src=BASE+'img/'+n+'.webp'; });
Object.keys(EN).forEach(k=>{ if(k!=='slimelet'){ const i=new Image(); i.src=FACE(k); } });
function finish(win){ G.over=true; G.paused=false; select(null); G.arm=null;
  if(win){ const lb=Math.round(G.lives*300*D.score), cb=Math.round(3000*D.score); G.score+=lb+cb; G.sc.lives=lb; G.sc.clear=cb; }
  const stars=win?(G.lives>=G.maxLives*.85&&G.score>=PAR*D.score*3?3:G.lives>=G.maxLives*.5?2:1):0, next=ST.STAGES[STAGE_I+1];
  const bk=(ENDLESS?'∞':'')+DK, B=((SV.best=SV.best||{})[MAP.id]=SV.best[MAP.id]||{}), old=B[bk], isBest=!old||G.score>old.score;
  if(!BENCH){ if(isBest) B[bk]={score:Math.round(G.score),stars:Math.max(stars,old&&old.stars||0),wave:G.wave+1,lives:G.lives,date:Date.now()}; else if(stars>(old.stars||0)) old.stars=stars;
    if(win){ const r=(SV.stages=SV.stages||{})[MAP.id]||{}; r.cleared=true; r.stars=Math.max(r.stars||0,stars); SV.stages[MAP.id]=r; } save(); }
  const endl=ENDLESS&&!win;
  RESULT={win,stars,score:Math.round(G.score),isBest,best:isBest?Math.round(G.score):old.score,endless:ENDLESS,wave:G.wave+1,
    title:endl?`第${G.wave+1}波まで耐えた`:win?'守り抜いた！':'結界が破られた…'};
  const rows=[['倒した魔物',`${G.kills}体`,G.sc.kill],['最大コンボ',`${G.maxCombo}`,G.sc.combo],['到達した波',ENDLESS?`第${G.wave+1}波`:`${Math.min(G.wave+1,WAVES.length)}／${WAVES.length}`,null],['無傷の波',`${G.perfect}回`,G.sc.perfect],['早めに呼んだ',`${G.early}回`,G.sc.early]]
    .concat(win?[['残った結界',`${G.lives}／${G.maxLives}`,G.sc.lives],['守り抜いた','',G.sc.clear]]:[['残った結界',`0／${G.maxLives}`,null]]);
  const nextUrl=next&&next.url?next.url+'&diff='+DK:null;
  /* 下のボタン3つ（1つ目が紫の主ボタン） */
  let btns;
  if(win&&!ENDLESS) btns=[nextUrl?{t:`次へ：${next.name}`,href:nextUrl}:{t:'このまま無限モードへ',id:'tdEndless'},nextUrl?{t:'このまま無限モードへ',id:'tdEndless'}:{t:'もう一度',id:'tdAgain'},{t:'ステージ選び',href:HOME+'#stages'}];
  else btns=[{t:'もう一度',id:'tdAgain'},{t:'結果を画像にする',id:'tdShare'},{t:'ステージ選び',href:HOME+'#stages'}];
  const links=[]; if(win&&!ENDLESS){ if(nextUrl) links.push('<button id="tdAgain">もう一度</button>'); links.push('<button id="tdShare">結果を画像にする</button>'); }
  const hint=win&&!ENDLESS&&stars<3?`★3：結界${Math.ceil(G.maxLives*.85)}以上・${fmt(PAR*D.score*3)}点以上`:next&&!next.url&&win?`次の「${next.name}」は準備中`:'';
  $('tdEnd').innerHTML=`<div class="tdRes mc${win?'':' lose'}" style="background-image:url('${RES_BG}')">
    <div class="rT"><span>${RESULT.title}</span></div>
    <div class="rA"><p class="rk">${MAP.name}・${D.name}${ENDLESS?'・無限モード':''}</p>
      ${win&&!ENDLESS?`<div class="rS">${'★'.repeat(stars)}<s>${'★'.repeat(3-stars)}</s></div>`:''}
      <div class="rP"><small>点数</small>${fmt(G.score)}</div>
      <p class="rB">${isBest?'<em>自己ベスト更新！</em>':`自己ベスト ${fmt(old.score)}`}</p></div>
    <div class="rC"><table>${rows.map(r=>`<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]==null?'':fmt(r[2])}</td></tr>`).join('')}<tr class="d"><td>難易度 ${D.name}</td><td></td><td>×${D.score}</td></tr></table>
      ${hint?`<p class="rH">${hint}</p>`:''}</div>
    ${links.length?`<div class="rL">${links.join('<i>・</i>')}</div>`:''}
    ${btns.map((b,i)=>b.href?`<a class="rBt b${i}" href="${b.href}">${b.t}</a>`:`<button class="rBt b${i}" id="${b.id}">${b.t}</button>`).join('')}
  </div>`;
  $('tdEnd').hidden=false;
  const on=(id,f)=>{ const e=$(id); if(e) e.onclick=f; };
  on('tdAgain',()=>restart()); on('tdShare',shareCard);
  on('tdEndless',()=>{ ENDLESS=true; G.over=false; G.nextT=8; G.spawnDone=true; $('tdEnd').hidden=true; toast('無限モード！ どこまで耐えられるか'); updUI(true); });
  snd(win?'win':'lose'); }
/* 結果の画像（共有・保存用）。結果画面と同じ背景と並び */
function shareCard(){ const R=RESULT,W=1080,H=1620,c=document.createElement('canvas'); c.width=W; c.height=H; const g=c.getContext('2d');
  if(resImg.complete&&resImg.naturalWidth) g.drawImage(resImg,0,0,W,H); else { g.fillStyle='#1a1438'; g.fillRect(0,0,W,H); }
  const M='"Hiragino Mincho ProN","Yu Mincho","Noto Serif JP",serif', S='"Hiragino Sans","Noto Sans JP",sans-serif';
  const txt=(t,x,y,f,col,al)=>{ g.font=f; g.fillStyle=col; g.textAlign=al||'center'; g.shadowColor='rgba(0,0,0,.7)'; g.shadowBlur=8; g.fillText(t,x,y); g.shadowBlur=0; };
  txt(R.title,W/2,H*.112,`800 ${R.title.length>8?52:62}px ${M}`,R.win||R.endless?'#fff3cc':'#ffc0c0');
  txt(`${MAP.name}・${D.name}${R.endless?'・無限モード':''}`,W/2,H*.175,`600 40px ${M}`,'#e6d3ff');
  if(R.win&&!R.endless){ txt('★'.repeat(R.stars),W/2-(3-R.stars)*42,H*.235,`86px ${S}`,'#ffd24a'); if(R.stars<3) txt('★'.repeat(3-R.stars),W/2+R.stars*42,H*.235,`86px ${S}`,'#4a4366'); }
  txt('点数',W/2,H*.27,`600 30px ${S}`,'#e6d3ff'); txt(fmt(R.score),W/2,H*.335,`800 128px ${S}`,'#ffe9a8');
  txt(R.isBest?'自己ベスト更新！':`自己ベスト ${fmt(R.best)}`,W/2,H*.37,`700 36px ${S}`,R.isBest?'#ff9a6a':'#d9c8ff');
  const rows=[['倒した魔物',`${G.kills}体`],['最大コンボ',`${G.maxCombo}`],['到達した波',R.endless?`第${R.wave}波`:`${Math.min(R.wave,WAVES.length)}／${WAVES.length}`],['無傷の波',`${G.perfect}回`],['残った結界',`${Math.max(0,G.lives)}／${G.maxLives}`],['難易度',`${D.name}（点×${D.score}）`]];
  rows.forEach((r,i)=>{ const y=H*.445+i*H*.036; txt(r[0],W*.2,y,`500 38px ${S}`,'#efe8f6','left'); txt(r[1],W*.8,y,`700 40px ${S}`,'#ffe9a8','right'); });
  txt(new Date().toLocaleDateString('ja-JP'),W/2,H*.665,`400 28px ${S}`,'#cdbaf5');
  txt('世界さんぽディフェンス',W/2,H*.773,`800 46px ${M}`,'#fff3cc');
  txt('32miya.github.io/defence-castle/world/',W/2,H*.853,`500 30px ${S}`,'#e6e9f5');
  txt('名所に押し寄せる魔物を迎え撃て',W/2,H*.918,`600 32px ${M}`,'#e6e9f5');
  c.toBlob(async b=>{ const f=new File([b],`sekai-defense-${MAP.id}.png`,{type:'image/png'});
    try{ if(navigator.canShare&&navigator.canShare({files:[f]})){ await navigator.share({files:[f],text:`世界さんぽディフェンス ${MAP.name}（${D.name}）${fmt(R.score)}点`}); return; } }catch(e){ if(e&&e.name==='AbortError') return; }
    const u=URL.createObjectURL(b),ov=document.createElement('div'); ov.className='tdOv'; ov.style.zIndex=60; ov.innerHTML=`<div class="tdBox mc"><p class="k">長押しで画像を保存できます</p><img src="${u}" style="width:100%;border-radius:10px"><div class="acts"><a class="go" href="${u}" download="sekai-defense-${MAP.id}.png">保存する</a><button>閉じる</button></div></div>`; root.appendChild(ov); ov.querySelector('button').onclick=()=>ov.remove(); },'image/png'); }


/* ================= 毎フレーム ================= */
let fpsN=0,fpsT=0,fpsV=0;
function frame(dt){ const now=performance.now();
  if(G.started&&!G.paused&&!G.over){ let s=dt*G.speed; while(s>1e-4){ const h=Math.min(s,1/30); step(h); s-=h; } }
  camApply(dt); draw(G.paused?0:dt*(G.started?G.speed:1),now); drawPops(dt);
  if(shadowDirty>0){ renderer.shadowMap.needsUpdate=true; shadowDirty--; }
  uiT-=dt; if(uiT<=0){ uiT=.2; updUI(true); }
  if(BENCH){ fpsN++; fpsT+=dt; if(fpsT>=1){ fpsV=fpsN/fpsT; fpsN=0; fpsT=0; const i=renderer.info.render; $('tdFps').textContent=`${fpsV.toFixed(0)} fps\n敵 ${enemies.length}\n三角形 ${(i.triangles/1000).toFixed(0)}k\n描画 ${i.calls}`; }
    if(G.started&&enemies.length<200&&Math.random()<.5){ const ks=['goblin','orc','wolf','skeleton','bat','troll','shield','ghost','healer','slime','rider']; const k=ks[Math.floor(Math.random()*ks.length)]; spawn(k,EN[k].air?'air':Math.random()<.5?'g0':'g1'); } }
}

/* ================= はじめ ================= */
if(HOST.setEra&&MAP.era) HOST.setEra(MAP.era);
/* 名所ごとの見え方（霧の濃い場所は防衛中だけ薄く、夜の場所は少し明るく） */
if(MAP.fog!=null&&scene.fog){ if(scene.fog.isFogExp2) scene.fog.density=MAP.fog; else { scene.fog.near=Math.max(scene.fog.near,200); scene.fog.far=Math.max(scene.fog.far,1/MAP.fog); } }
if(MAP.bright&&HOST.hemi) HOST.hemi.intensity*=MAP.bright;
if(MAP.ambient){ const L=new THREE.AmbientLight(MAP.ambientColor||'#9aa8c8',MAP.ambient); L.userData.td=1; scene.add(L); }
camera.fov=48; camera.near=.5; camera.updateProjectionMatrix();
const LI=QS.has('nolight')?{}:lighten();
applyQual();
camApply(1);
renderIntro(); updUI(true); renderTogs();
if(BENCH){ $('tdIntro').hidden=true; G.started=true; G.wave=0; G.spawnDone=true; G.gold=99999; for(const s of SLOTS) if(!s.wall) buildTower(s,TW_ORDER[s.i%3]); }
window.SekaiTD={ready:true,frame,map:MAP,G,lightInfo:LI,
  /* 調べもの用 */
  debug:{enemies,towers,SLOTS,ROUTES,spawn,select:i=>select(SLOTS[i]),build:(i,k)=>buildTower(SLOTS[i],k),upgrade:(i,br)=>upgrade(SLOTS[i].tower,br),wave:()=>callWave(false),ice:castIce,knights:g=>castKnights(g),meteor:g=>castMeteor(g),
    setDiff:k=>{ DK=k; resetForDiff(); renderIntro(); },setEndless:v=>{ ENDLESS=v; },PAR,waves:WAVES,
    run:(sec,h)=>{ h=h||1/30; for(let t=0;t<sec&&!G.over;t+=h) step(h); return {wave:G.wave,lives:G.lives,gold:G.gold,enemies:enemies.length,over:G.over,kills:G.kills,score:Math.round(G.score)}; },cam:camT,start:()=>{ $('tdIntro').hidden=true; resetForDiff(); }}};
})();
