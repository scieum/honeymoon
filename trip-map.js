'use strict';
(() => {
  const zones = {BCN:'Europe/Madrid', LIS:'Europe/Lisbon', IST:'Europe/Istanbul', ICN:'Asia/Seoul'};
  const periodsEnd = {새벽:420, 아침:540, 오전:720, 점심:870, 간식:960, 오후:1080, 해질녘:1140, 저녁:1290, 밤:1440};
  const preferences = new Map();

  function routeStops(day) {
    const source = TRIP_DAYS.find(entry => entry.d === day.d);
    const stops = [];
    day.items.forEach((item, index) => {
      // Previously saved edits can still contain the original, unenriched rows.
      const base = source?.items.find(r => r[0] === item[0] && r[1] === item[1]);
      const query = base?.[4] || item[4];
      if (!query) return;
      const area = base?.[5] || item[5] || (day.city === 'bcn' ? 'BCN' : day.city === 'lis' ? 'LIS' : '');
      const prior = stops.at(-1);
      if (prior && prior.query === query && prior.area === area) {
        prior.indices.push(index);
        prior.until = item[0];
        return;
      }
      stops.push({name:item[1], time:item[0], until:item[0], query, area, indices:[index]});
    });
    return stops;
  }

  function dueIndex(day, stops, now = new Date()) {
    // Compare each stop in its own local time, including the two transfer days.
    let firstCandidate = 0;
    for (let i=0; i<stops.length; i++) {
      const stop = stops[i], localZone = zones[stop.area];
      if (!localZone) continue;
      const parts = new Intl.DateTimeFormat('sv-SE',{timeZone:localZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
      const v = Object.fromEntries(parts.map(p => [p.type,p.value]));
      const localDate = v.year+'-'+v.month+'-'+v.day;
      const exact = /^(\d\d):(\d\d)$/.exec(stop.until);
      const end = exact ? Number(exact[1])*60+Number(exact[2]) : periodsEnd[stop.until];
      if (localDate === day && end !== undefined && (+v.hour*60 + +v.minute) > end) firstCandidate=i+1;
      if (localDate > day) firstCandidate=i+1;
    }
    return Math.min(firstCandidate, stops.length-1);
  }

  function directions(destination, origin, mode) {
    const url = new URL('https://www.google.com/maps/dir/');
    url.searchParams.set('api','1');
    url.searchParams.set('destination',destination);
    if(origin) url.searchParams.set('origin',origin);
    if(mode) url.searchParams.set('travelmode',mode);
    return url.href;
  }

  class TripRoute extends HTMLElement {
    connectedCallback() {
      this.innerHTML = `
        <section class="route-card" aria-label="일정 지도">
          <header class="route-heading"><h2>일정 지도</h2><span class="route-count"></span></header>
          <div class="route-empty" hidden>위치가 정해진 일정이 아직 없어요.</div>
          <div class="route-content">
            <div class="route-destination"><span class="route-pin" aria-hidden="true">●</span><div><span class="route-kicker"></span><h3 aria-live="polite" class="route-name"></h3><p class="route-address"></p></div></div>
            <div class="route-fields">
              <label>출발지<select data-field="origin"><option value="current">내 현재 위치</option></select></label>
              <label>이동 수단<select data-field="mode"><option value="">자동</option><option value="walking">도보</option><option value="transit">대중교통</option><option value="driving">자동차</option></select></label>
            </div>
            <a class="route-go" target="_blank" rel="noopener">Google 지도 길찾기 <span aria-hidden="true">↗</span></a>
            <details class="route-map"><summary>목적지 지도 보기</summary><div class="map-window"></div><a class="route-external" target="_blank" rel="noopener">Google 지도에서 장소 보기 ↗</a></details>
            <footer class="route-steps"><button type="button" data-step="-1">‹ 이전 장소</button><button type="button" data-auto hidden>시간순으로</button><button type="button" data-step="1">다음 장소 ›</button></footer>
          </div>
        </section>`;
      this.ui = selector => this.querySelector(selector);
      this.origin = this.ui('[data-field="origin"]');
      this.mode = this.ui('[data-field="mode"]');
      this.map = this.ui('.route-map');
      this.map.open = window.matchMedia('(min-width:741px)').matches;
      this.onClick = e => {
        const step = e.target.closest('[data-step]');
        if(step) this.select(this.index+Number(step.dataset.step));
        if(e.target.closest('[data-auto]')) {preferences.delete(this.day.d);this.update();}
      };
      this.addEventListener('click',this.onClick);
      this.onSettings = () => this.updateLinks();
      this.addEventListener('change',this.onSettings);
      this.map.addEventListener('toggle',()=>this.loadMap());
      this.timer = setInterval(()=>this.update(),60000);
    }
    disconnectedCallback() {
      clearInterval(this.timer);
      this.removeEventListener('click',this.onClick);
      this.removeEventListener('change',this.onSettings);
    }
    setDay(day,today) {
      this.day=day; this.today=today; this.stops=routeStops(day);
      this.ui('.route-empty').hidden=Boolean(this.stops.length);
      this.ui('.route-content').hidden=!this.stops.length;
      this.ui('.route-count').textContent=this.stops.length?'':'0곳';
      if(this.stops.length)this.update(true);
    }
    selectItem(itemIndex) {
      const i=this.stops.findIndex(s=>s.indices.includes(itemIndex));
      if(i<0)return;
      this.select(i);this.scrollIntoView({block:'center',behavior:'smooth'});
      this.ui('.route-go').focus({preventScroll:true});
    }
    select(index) {
      const s=this.stops[index];if(!s)return;
      preferences.set(this.day.d,JSON.stringify([s.time,s.name,s.query]));
      this.update(true);
    }
    update(force=false) {
      if(!this.stops?.length)return;
      const chosen=preferences.get(this.day.d);
      const manual=this.stops.findIndex(s=>JSON.stringify([s.time,s.name,s.query])===chosen);
      const isToday=this.day.d===this.today();
      const next=manual>=0?manual:isToday?dueIndex(this.day.d,this.stops):0;
      if(!force && this.index===next && this.manual===manual)return;
      this.index=next;this.manual=manual;
      const s=this.stops[next], previous=this.stops[next-1];
      this.ui('.route-count').textContent=(next+1)+' / '+this.stops.length+'곳';
      this.ui('.route-kicker').textContent=[manual>=0?'선택한 장소':isToday?'다음 목적지':'첫 목적지',s.time].filter(Boolean).join(' · ');
      this.ui('.route-name').textContent=s.name;
      this.ui('.route-address').textContent=s.query;
      const wasPrevious=this.origin.value==='previous';
      this.origin.replaceChildren(new Option('내 현재 위치','current'));
      if(previous && previous.area && previous.area===s.area) {
        this.origin.add(new Option('이전 장소 · '+previous.name,'previous'));
        if(wasPrevious)this.origin.value='previous';
      }
      this.ui('[data-step="-1"]').disabled=next===0;
      this.ui('[data-step="1"]').disabled=next===this.stops.length-1;
      this.ui('[data-auto]').hidden=manual<0||!isToday;
      this.updateLinks();this.loadMap();
    }
    updateLinks() {
      const s=this.stops?.[this.index];if(!s)return;
      const from=this.origin.value==='previous'?this.stops[this.index-1]?.query:'';
      this.ui('.route-go').href=directions(s.query,from,this.mode.value);
      this.ui('.route-external').href='https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(s.query);
    }
    loadMap() {
      const s=this.stops?.[this.index];if(!s||!this.map.open)return;
      const container=this.ui('.map-window');
      if(container.dataset.query===s.query)return;
      const url=new URL('https://maps.google.com/maps');
      url.search=new URLSearchParams({q:s.query,output:'embed',z:'15',hl:'ko'}).toString();
      const frame=document.createElement('iframe');
      frame.title=s.name+' Google 지도';frame.loading='lazy';frame.referrerPolicy='strict-origin-when-cross-origin';frame.allowFullscreen=true;frame.src=url.href;
      container.dataset.query=s.query;container.replaceChildren(frame);
    }
  }
  customElements.define('trip-route',TripRoute);
})();
