'use strict';
(() => {
  const app = window.tripPlannerView;
  const opener = document.getElementById('open-planner');
  const dialog = document.createElement('dialog');
  dialog.className = 'trip-planner';
  dialog.setAttribute('aria-labelledby', 'planner-title');
  dialog.innerHTML = `
    <div class="planner-heading"><h2 id="planner-title">여행 플래너</h2><button type="button" data-close aria-label="플래너 닫기">닫기</button></div>
    <div class="planner-body">
      <p class="offline" hidden>AI 플래너는 이 Mac의 여행수첩 서버에서 열 수 있어요. 서버가 꺼져 있으면 여행 폴더의 <b>여행수첩 실행.command</b>를 먼저 실행해 주세요. <a href="http://127.0.0.1:5836/#planner">플래너가 있는 웹앱 열기 →</a></p>
      <div class="planner-online">

        <form data-plan-form><label>기준 날짜<select name="date"></select></label>
          <label>어떻게 바꿀까요?<textarea name="request" required maxlength="3000" rows="3" placeholder="오후 3시에 카페에서 쉬는 일정을 추가해 줘"></textarea></label>
          <button class="primary">편집안 만들기</button>
        </form>
        <div class="plan-preview" hidden><h3>변경 전 확인</h3><p class="plan-message"></p><ul></ul><div class="plan-actions"><button type="button" data-discard>편집안 닫기</button><button type="button" class="primary" data-apply>일정에 반영</button></div></div>
        <details class="key-settings"><summary>Claude API 키 연결</summary><form data-key-form>
          <label>API 키<input type="password" name="key" autocomplete="off" spellcheck="false" maxlength="1024" required></label>
          <small>Claude Sonnet 5.5 · 추론 강도 medium. 여기에 입력한 키는 서버를 종료하면 지워져요. 계속 쓰려면 프로젝트의 .env.local에 ANTHROPIC_API_KEY를 설정하고 저장하세요.</small><button>키 연결</button>
        </form></details>
      </div><p class="plan-status" role="status" aria-live="polite"></p>
    </div>`;
  const main = document.querySelector('main.wrap');
  const mobile = matchMedia('(max-width:740px)');
  main.append(dialog);
  let returnFocus = opener;
  const find = selector => dialog.querySelector(selector);
  const status = find('.plan-status');
  const planForm = find('[data-plan-form]');
  const keyForm = find('[data-key-form]');
  const preview = find('.plan-preview');
  let pending = null, revision = -1, configured = false, processing = false;
  const localApp = location.protocol === 'http:' && location.hostname === '127.0.0.1';
  for (const d of TRIP_DAYS) planForm.elements.date.add(new Option(d.d.slice(5).replace('-', '/')+' ('+d.w+') · '+d.title, d.d));
  function message(value) { status.textContent = value; }
  function clearPreview() { pending = null; preview.hidden = true; }
  function setBusy(value) {
    processing = value;
    for (const el of dialog.querySelectorAll('button:not([data-close]),textarea,select,input')) el.disabled = value;
  }
  async function api(path, body) {
    const options = body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {};
    const res = await fetch('/api/'+path,{...options,cache:'no-store'});
    if (!res.headers.get('content-type')?.includes('application/json')) throw new Error('여행수첩 서버에 연결할 수 없어요.');
    const data = await res.json();
    if (!res.ok) { const e = new Error(data.error || '요청을 처리하지 못했어요.'); e.status = res.status; throw e; }
    return data;
  }
  function sync(data) {
    if (data.revision <= revision) return;
    const needsRender = revision !== -1 || Object.keys(data.changes).length > 0;
    revision = data.revision;
    if (needsRender) app.setItems(data.changes);
  }
  function setConfigured(value) {
    configured = value;
    find('.key-settings summary').textContent = value ? 'API 키 연결됨 · 변경' : 'Claude API 키 연결';
    if (value) find('.key-settings').open = false;
  }
  async function refresh() {
    const data = await api('state');
    sync(data); setConfigured(data.configured);
  }
  function report(e) {
    if (e.status === 401) { find('.key-settings').open = true; }
    message(e instanceof TypeError ? '서버에 연결할 수 없어요. 여행수첩 실행 파일을 확인해 주세요.' : e.message);
  }
  function displayEditor() {
    main.classList.toggle('editing', !mobile.matches);
    if (mobile.matches) dialog.showModal(); else dialog.show();
  }
  async function openEditor(trigger, date) {
    if (dialog.open) {planForm.elements.request.focus();return}
    returnFocus=trigger;
    if (!processing && planForm.elements.date.value !== date) {clearPreview();planForm.elements.request.value='';message('')}
    if (!processing) planForm.elements.date.value=date;
    const selected=planForm.elements.date.value;
    if(!document.getElementById('v-home').classList.contains('on') || app.getDate()!==selected) location.hash='day/'+selected;
    find('.offline').hidden=localApp;find('.planner-online').hidden=!localApp;
    displayEditor();
    if(localApp&&!processing) {try{await refresh()}catch(e){report(e)}}
  }
  opener.addEventListener('click',()=>openEditor(opener,app.getDate()));
  document.addEventListener('click',e=>{
    const edit=e.target.closest('[data-edit-day]');
    if(edit)openEditor(edit,edit.dataset.editDay);
  });
  mobile.addEventListener('change',()=>{
    if(dialog.open){dialog.close();displayEditor()}
  });
  dialog.addEventListener('close',()=>{
    if(dialog.open)return;
    main.classList.remove('editing');(returnFocus.isConnected?returnFocus:opener).focus({preventScroll:true});
  });
  dialog.addEventListener('keydown',e=>{if(e.key==='Escape' && !mobile.matches)dialog.close()});
  window.addEventListener('hashchange',()=>{
    if(!dialog.open)return;
    const sameDay=app.getDate()===planForm.elements.date.value;
    if(!document.getElementById('v-home').classList.contains('on')||!sameDay)dialog.close();
  });
  planForm.elements.date.addEventListener('change',()=>{location.hash='day/'+planForm.elements.date.value});
  find('[data-close]').addEventListener('click',()=>dialog.close());
  keyForm.addEventListener('submit',async e=>{
    e.preventDefault(); if(processing)return;
    const key=keyForm.elements.key.value.trim();
    setBusy(true);
    try{await api('anthropic-key',{key});setConfigured(true);keyForm.reset();message('키를 연결했어요. 변경할 일정을 입력해 주세요.');}
    catch(err){report(err)}finally{setBusy(false)}
  });
  planForm.addEventListener('input',()=>{clearPreview();message('')});
  planForm.addEventListener('submit',async e=>{
    e.preventDefault();if(processing)return;
    if(!configured){find('.key-settings').open=true;keyForm.elements.key.focus();message('먼저 API 키를 연결해 주세요.');return}
    clearPreview();setBusy(true);message('여행 일정을 살펴보고 있어요…');
    try{
      const data=await api('plan',{date:planForm.elements.date.value,today:app.today(),request:planForm.elements.request.value.trim()});
      if(!data.id){message(data.message);return}
      pending=data.id;find('.plan-message').textContent=data.message;
      const list=find('.plan-preview ul');list.replaceChildren();
      for(const edit of data.preview){
        const li=document.createElement('li'),badge=document.createElement('b'),text=document.createElement('span');
        badge.textContent=edit.action==='add'?'＋ 추가':'− 삭제';badge.className=edit.action;
        text.textContent=edit.date.slice(5).replace('-','/')+' · '+(edit.time||'시간 미정')+' · '+edit.title;
        li.append(badge,text);
        if(edit.note){const note=document.createElement('small');note.textContent=edit.note;text.append(document.createElement('br'),note)}
        list.append(li);
      }
      preview.hidden=false;message('');preview.scrollIntoView({block:'nearest'});
    }catch(err){report(err)}finally{setBusy(false)}
  });
  find('[data-discard]').addEventListener('click',()=>{clearPreview();message('편집안을 닫았어요.')});
  find('[data-apply]').addEventListener('click',async()=>{
    if(!pending||processing)return;
    setBusy(true);message('저장하고 있어요…');
    try{const data=await api('apply',{id:pending});sync(data);clearPreview();planForm.elements.request.value='';message('저장했어요. 변경 사항을 여행 일정에 반영했습니다.')}
    catch(err){if(err.status===409){clearPreview();await refresh().catch(()=>{})}report(err)}finally{setBusy(false)}
  });
  if(localApp){
    const backgroundRefresh=()=>{if(!processing&&!dialog.open)refresh().catch(e=>{message(e.message)})};
    if(location.hash==='#planner') opener.click(); else backgroundRefresh();
    window.addEventListener('focus',backgroundRefresh);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)backgroundRefresh()});
  }
})();
