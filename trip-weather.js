(() => {
  const sites = {
    bcn:['바르셀로나',41.39,2.17,'Europe/Madrid'], lis:['리스본',38.72,-9.14,'Europe/Lisbon'],
    icn:['인천공항',37.46,126.44,'Asia/Seoul'], ist:['이스탄불 공항',41.28,28.75,'Europe/Istanbul'],
    mont:['몬세라트 수도원',41.59,1.84,'Europe/Madrid'], gir:['지로나',41.98,2.82,'Europe/Madrid'],
    sin:['신트라',38.80,-9.39,'Europe/Lisbon'], cabo:['호카곶',38.78,-9.50,'Europe/Lisbon']
  };
  const routes = {16:['icn'],17:['ist','bcn'],20:['mont','gir'],22:['bcn','lis'],23:['sin','cabo'],26:['lis','ist'],27:['ist','icn']};
  const cache = new Map();
  const hour = 3600000;
  function sky(code) {
    if (code === 0) return '맑음';
    if (code === 1) return '대체로 맑음';
    if (code === 2) return '구름 조금';
    if (code === 3) return '흐림';
    if ([45,48].includes(code)) return '안개';
    if ([51,53,55,56,57].includes(code)) return '이슬비';
    if ([61,63,65,66,67].includes(code)) return '비';
    if ([71,73,75,77,85,86].includes(code)) return '눈';
    if ([80,81,82].includes(code)) return '소나기';
    if ([95,96,99].includes(code)) return '뇌우';
    return '';
  }
  async function readWeather(date, site, past, archive) {
    const key = [date,site[0],past,archive].join('|');
    const old = cache.get(key);
    if (old && Date.now()-old.at < hour) return old.request;
    const daily = ['weather_code','temperature_2m_min','temperature_2m_max'];
    if (!past) daily.push('precipitation_probability_max');
    const query = new URLSearchParams({latitude:site[1],longitude:site[2],timezone:site[3],daily:daily.join(','),start_date:date,end_date:date});
    const endpoint = archive ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast';
    const request = (async () => {
      const response = await fetch(endpoint+'?'+query,{signal:AbortSignal.timeout(14000)});
      if (!response.ok) throw new Error('weather');
      const {daily:d} = await response.json();
      if (d?.time?.[0] !== date) throw new Error('date');
      const min=d.temperature_2m_min?.[0], max=d.temperature_2m_max?.[0], rain=d.precipitation_probability_max?.[0];
      if (![min,max].every(Number.isFinite)) throw new Error('temperature');
      return [past?'과거 날씨':null,sky(d.weather_code?.[0]),'최저 '+Math.round(min)+'° · 최고 '+Math.round(max)+'°',
        Number.isFinite(rain)?'최대 강수확률 '+rain+'%':null].filter(Boolean).join(' · ');
    })();
    cache.set(key,{at:Date.now(),request});
    try {return await request;} catch (err) {cache.delete(key);throw err;}
  }
  class TripWeather extends HTMLElement {
    connectedCallback() {
      this.innerHTML='<div class="weather-heading"><h2>이날 날씨</h2><a target="_blank" rel="noopener noreferrer" href="https://open-meteo.com/">Open-Meteo ↗</a></div><div class="weather-values" aria-live="polite"></div>';
      this.update=()=>{if(!document.hidden)this.render();};
      this.timer=setInterval(this.update,hour);
      document.addEventListener('visibilitychange',this.update);
      this.render();
    }
    disconnectedCallback() {clearInterval(this.timer);document.removeEventListener('visibilitychange',this.update);}
    render() {
      const date=this.dataset.date;
      const codes=routes[Number(date.slice(-2))]||[this.dataset.city];
      const box=this.querySelector('.weather-values');
      box.replaceChildren();
      for (const code of codes) {
        const site=sites[code];
        if (!site) continue;
        const today=new Intl.DateTimeFormat('sv-SE',{timeZone:site[3],year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
        const delta=(Date.parse(date)-Date.parse(today))/86400000;
        const line=document.createElement('div'), name=document.createElement('b'), value=document.createElement('span');
        line.className='weather-place';name.textContent=site[0];line.append(name,value);box.append(line);
        if (delta>15) {
          const first=new Date(Date.parse(date)-15*86400000);
          value.textContent=(first.getUTCMonth()+1)+'월 '+first.getUTCDate()+'일부터 예보를 확인할 수 있어요.';
          continue;
        }
        value.textContent='날씨 불러오는 중…';
        readWeather(date,site,delta<0,delta < -90).then(text=>{value.textContent=text;},()=>{
          value.textContent='날씨를 불러오지 못했어요. ';
          const retry=document.createElement('button');retry.type='button';retry.textContent='다시 시도';retry.onclick=()=>this.render();value.append(retry);
        });
      }
    }
  }
  customElements.define('trip-weather',TripWeather);
})();
