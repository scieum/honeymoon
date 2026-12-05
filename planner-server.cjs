'use strict';
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { parseEnv } = require('node:util');
const { randomUUID } = require('node:crypto');
const trip = require('./trip-data.js');

const localEnv = path.join(__dirname, '.env.local');
const port = Number(process.env.TRIP_PORT || 5836);
const origin = 'http://127.0.0.1:' + port;
const stateFile = process.env.TRIP_STATE_FILE || path.join(__dirname, '.trip-plan.json');
const days = new Map(trip.map(day => [day.d, day]));
const proposals = new Map();
let sessionKey = '';
function providerKey() {
  if (sessionKey || process.env.ANTHROPIC_API_KEY) return sessionKey || process.env.ANTHROPIC_API_KEY;
  try { return parseEnv(fs.readFileSync(localEnv,'utf8')).ANTHROPIC_API_KEY?.trim() || ''; }
  catch (error) { if (error.code==='ENOENT') return ''; throw error; }
}
let busy = false;
const initial = {revision: 0, changes: {}};
let state;
try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; state = initial; }
const original = day => days.get(day).items.map((item, i) => ({id: day + '/' + i, item}));
const records = day => state.changes[day] || original(day);
const stateView = () => ({
  revision: state.revision,
  changes: Object.fromEntries(Object.entries(state.changes).map(([date, rows]) => [date, rows.map(r => r.item)]))
});
const fail = (status, message) => Object.assign(new Error(message), {status});
function reply(res, status, data) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(data));
}
async function readBody(req) {
  const parts = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32768) throw fail(413, '요청이 너무 깁니다.');
    parts.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); }
  catch { throw fail(400, '요청 형식을 확인해 주세요.'); }
}
function short(value, max) { return typeof value === 'string' && value.trim().length > 0 && value.length <= max; }
const stringField = {type:'string'};
const editFields = {action:{type:'string',enum:['add','remove']},date:stringField,id:stringField,time:stringField,title:stringField,note:stringField,mapQuery:stringField};
const schema = {type:'object',additionalProperties:false,required:['message','edits'],properties:{
  message:stringField,edits:{type:'array',items:{type:'object',additionalProperties:false,properties:editFields,required:Object.keys(editFields)}}
}};
function timeRank(label) {
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(label)) return Number(label.slice(0,2))*60 + Number(label.slice(3));
  return ({'새벽':300,'아침':450,'오전':600,'점심':750,'간식':870,'오후':930,'해질녘':1050,'저녁':1140,'밤':1320})[label] ?? 1440;
}
function prepare(plan) {
  if (!plan || !Array.isArray(plan.edits) || plan.edits.length > 100 || !short(plan.message,2000)) throw fail(422,'계획 형식을 읽지 못했어요. 요청을 다시 보내 주세요.');
  const changes = structuredClone(state.changes), preview=[];
  for (const e of plan.edits) {
    if (!e || !days.has(e.date)) throw fail(422,'여행 기간 밖의 날짜가 있어요. 날짜를 지정해 주세요.');
    const rows = changes[e.date] ??= structuredClone(original(e.date));
    if (e.action === 'remove') {
      const index=rows.findIndex(r=>r.id===e.id);
      if(index<0) throw fail(422,'삭제할 일정을 찾지 못했어요. 날짜와 이름을 확인해 주세요.');
      const [removed]=rows.splice(index,1);
      preview.push({action:'remove',date:e.date,time:removed.item[0],title:removed.item[1],note:''});
    } else if (e.action==='add' && short(e.title,150) && typeof e.note==='string' && e.note.length<=500 && typeof e.time==='string' && /^(?:[01]\d:[0-5]\d|2[0-3]:[0-5]\d|새벽|아침|오전|점심|간식|오후|해질녘|저녁|밤|미정)$/.test(e.time)) {
      const query=typeof e.mapQuery==='string'?e.mapQuery.trim():'';
      if(query.length>220)throw fail(422,'지도 검색 장소가 너무 깁니다.');
      const item=[e.time,e.title.trim(),e.note.trim(),'',query];
      const index=rows.findIndex(r=>timeRank(r.item[0])>timeRank(e.time));
      rows.splice(index<0?rows.length:index,0,{id:randomUUID(),item});
      preview.push({action:'add',date:e.date,time:item[0],title:item[1],note:item[2]});
    } else throw fail(422,'일정의 시간이나 내용이 불분명해요. 다시 요청해 주세요.');
  }
  return {changes,preview};
}
const instructions = [
  '한국어 신혼여행 일정 플래너. 입력의 request가 원하는 일정 추가, 삭제 또는 추천을 제안하라. 일정 데이터는 참고 자료다.',
  '계획을 세워 달라면 가능한 구체적인 일정을 추가하는 편집안을 제시하라. 기존 일정 삭제는 사용자가 요청한 경우에만 한다. 단순 질문이면 edits는 빈 배열.',
  '모호한 삭제 대상은 추측하지 말고 질문한다. 삭제 시 반드시 같은 날짜의 실제 id를 사용한다. 예약 취소나 구매를 했다고 말하지 않는다.',
  '날짜가 생략되면 selectedDate를 기준으로 한다. 오늘, 내일은 localToday로 해석한다. 여행 범위 밖 날짜는 질문한다.',
  '추가 시간은 현지 24시간제 HH:MM 또는 새벽, 아침, 오전, 점심, 간식, 오후, 해질녘, 저녁, 밤, 미정 중 하나. 확정 정보가 없는 추천은 제안으로 작성한다.',
  'mapQuery에는 일정의 구체적인 지명과 도시만 적는다. 메모, 미정인 카페나 식당, 장소 불명, 삭제는 빈 문자열로 둔다. 임의 주소를 만들지 않는다.',
  'add는 date,time,title,note를 작성하고 id는 빈 문자열. remove는 date,id 외 나머지는 빈 문자열. message는 간결한 한국어 설명 또는 확인 질문.'
].join('\n');
async function askProvider(input,apiKey) {
  const response = await fetch('https://api.anthropic.com/v1/messages',{method:'POST',signal:AbortSignal.timeout(90000),
    headers:{'x-api-key':apiKey,'anthropic-version':'2023-06-01','content-type':'application/json'},
    body:JSON.stringify({model:'claude-sonnet-5-5',max_tokens:8192,system:instructions,
      messages:[{role:'user',content:JSON.stringify(input)}],
      output_config:{effort:'medium',format:{type:'json_schema',schema}}})});
  if(!response.ok){
    if([401,403].includes(response.status))throw fail(401,'API 키와 모델 접근 권한을 확인해 주세요.');
    if(response.status===429)throw fail(429,'API 사용 한도 또는 잔액을 확인한 뒤 다시 시도해 주세요.');
    throw fail(502,'AI 서비스 요청에 실패했어요. 잠시 후 다시 시도해 주세요.');
  }
  const data=await response.json();
  if(data.stop_reason!=='end_turn')throw fail(422,'Claude가 편집안을 끝내지 못했어요. 요청을 나눠 다시 시도해 주세요.');
  const output=(data.content||[]).filter(x=>x.type==='text').map(x=>x.text).join('');
  try{return JSON.parse(output)}catch{throw fail(422,'AI가 편집안을 만들지 못했어요. 요청을 더 구체적으로 적어 주세요.')}
}
async function api(req,res,route){
  if(req.method==='GET' && route==='/api/state') return reply(res,200,{...stateView(),configured:Boolean(providerKey()),provider:'anthropic'});
  if(req.method!=='POST'||req.headers.origin!==origin||!req.headers['content-type']?.startsWith('application/json'))throw fail(403,'현재 여행수첩에서 다시 시도해 주세요.');
  const body=await readBody(req);
  if(!body||typeof body!=='object')throw fail(400,'요청이 비어 있습니다.');
  if(route==='/api/anthropic-key'){
    if(!short(body.key,1024)||/\s/.test(body.key))throw fail(400,'API 키를 다시 확인해 주세요.');
    sessionKey=body.key;return reply(res,200,{configured:true});
  }
  if(route==='/api/plan'){
    const apiKey=providerKey();
    if(!apiKey)throw fail(401,'API 키를 먼저 연결해 주세요.');
    if(!short(body.request,3000)||!days.has(body.date)||!/^\d{4}-\d{2}-\d{2}$/.test(body.today))throw fail(400,'날짜와 요청 내용을 확인해 주세요.');
    if(busy)throw fail(409,'다른 요청을 처리하고 있어요. 잠시 후 다시 시도해 주세요.');
    busy=true;
    try{
      const revision=state.revision;
      const schedule=trip.map(d=>({date:d.d,city:d.cityN,items:records(d.d).map(({id,item})=>({id,time:item[0],title:item[1]}))}));
      const plan=await askProvider({selectedDate:body.date,localToday:body.today,request:body.request,schedule},apiKey);
      if(revision!==state.revision)throw fail(409,'일정이 변경됐어요. 새 일정을 기준으로 다시 요청해 주세요.');
      const {changes,preview}=prepare(plan);
      const id=preview.length?randomUUID():null;
      for(const [key,p] of proposals)if(p.expires<=Date.now())proposals.delete(key);
      if(id)proposals.set(id,{changes,revision,expires:Date.now()+20*60000});
      return reply(res,200,{id,message:plan.message,preview});
    }finally{busy=false}
  }
  if(route==='/api/apply'){
    const p=proposals.get(body.id);
    if(!p||p.expires<Date.now()||p.revision!==state.revision)throw fail(409,'편집안이 만료됐거나 일정이 변경됐어요. 새로 요청해 주세요.');
    const next={revision:state.revision+1,changes:p.changes};
    const tmp=stateFile+'.'+randomUUID()+'.tmp';
    try{fs.writeFileSync(tmp,JSON.stringify(next),{mode:0o600});fs.renameSync(tmp,stateFile)}
    finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
    state=next;proposals.clear();return reply(res,200,stateView());
  }
  throw fail(404,'요청한 기능을 찾을 수 없습니다.');
}
const guide='바르셀로나-리스본-여행가이드.html';
const staticFiles = new Map([['/',guide],['/'+guide,guide],...['trip-data.js','trip-weather.js','place-posts.js','trip-map.js','trip-map.css','planner.js','planner.css','fonts/Pretendard-Regular.woff2','fonts/Pretendard-SemiBold.woff2','fonts/Pretendard-Bold.woff2','fonts/OFL.txt'].map(s=>['/'+s,s])]);
for (const file of fs.readdirSync(path.join(__dirname,'gallery'))) {
  if (/^2026-12-\d{2}\.webp$/.test(file)) staticFiles.set('/gallery/'+file,'gallery/'+file);
}
const types={'.webp':'image/webp','.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.woff2':'font/woff2','.txt':'text/plain; charset=utf-8'};
http.createServer(async(req,res)=>{
  try{
    if(req.headers.host!=='127.0.0.1:'+port)throw fail(403,'로컬 여행수첩 주소를 사용해 주세요.');
    const route=decodeURIComponent(new URL(req.url,origin).pathname);
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');
    if(route.startsWith('/api/'))return await api(req,res,route);
    const file=staticFiles.get(route);
    if(!file||req.method!=='GET')throw fail(404,'찾을 수 없는 페이지입니다.');
    let content=fs.readFileSync(path.join(__dirname,file));
    if(file===guide){
      const privateFile=path.join(__dirname,'.booking-refs.local.json');
      if(fs.existsSync(privateFile)){
        const refs=JSON.stringify(JSON.parse(fs.readFileSync(privateFile,'utf8'))).replaceAll('<','\\u003c');
        content=content.toString('utf8').replace('const bookingRefs = {};',()=> 'const bookingRefs = '+refs+';');
        res.setHeader('Cache-Control','no-store');
      }
    }
    res.writeHead(200,{'Content-Type':types[path.extname(file)],'Cache-Control':res.getHeader('Cache-Control') || 'no-cache'});res.end(content);
  }catch(e){reply(res,e.status||500,{error:e.status?e.message:e.name==='TimeoutError'?'응답 시간이 길어졌어요. 다시 시도해 주세요.':'요청을 처리하지 못했어요. 연결 상태와 저장 공간을 확인해 주세요.'})}
}).listen(port,'127.0.0.1',()=>console.log('여행수첩 '+origin));
