// app.js - advanced static client app
const fileInput = document.getElementById('fileInput');
const fileList = document.getElementById('fileList');
const buildBtn = document.getElementById('build');
const exportBankBtn = document.getElementById('exportBank');
const testArea = document.getElementById('testArea');
const quizContainer = document.getElementById('quizContainer');
const startBtn = document.getElementById('startBtn');
const submitBtn = document.getElementById('submitBtn');
const newTestBtn = document.getElementById('newTestBtn');
const timerEl = document.getElementById('timer');
const nQuestionsEl = document.getElementById('nQuestions');
const prevBtn = document.getElementById('prevBtn');
const nextBtn = document.getElementById('nextBtn');
const variantBtn = document.getElementById('variantBtn');
const loadExample = document.getElementById('loadExample');
const statusEl = document.getElementById('status');

let files = [];
let bank = [];
let currentTest = [];
let answers = {};
let timer = null;
let timeLeft = 90 * 60;
let locked = false;
let currentIndex = 0;

fileInput.addEventListener('change', (ev)=>{
  files = Array.from(ev.target.files);
  fileList.innerHTML = files.map(f=>`<div>${f.name} (${Math.round(f.size/1024)} KB)</div>`).join('');
});

loadExample.addEventListener('click', ()=>{
  bank = [
    {question:'What is market segmentation?', choices:['Divide market','Lower price','Increase production','Hire staff'], answer:'Divide market'},
    {question:'Which is a financial statement?', choices:['Balance sheet','Market plan','SWOT analysis','Mission statement'], answer:'Balance sheet'},
    {question:'ROI stands for?', choices:['Return on investment','Rate of income','Resource of input','Record of inventory'], answer:'Return on investment'}
  ];
  statusEl.textContent = 'Example bank loaded (3 questions). Click Build & Merge Bank.';
  fileList.innerHTML = '<div>Loaded example bank (3 questions)</div>';
});

buildBtn.addEventListener('click', async ()=>{
  bank = [];
  answers = {};
  locked = false;
  currentIndex = 0;
  quizContainer.innerHTML = '';
  statusEl.textContent = 'Building bank...';
  if(files.length === 0){
    statusEl.textContent = 'No files selected; click Load Example to try.';
    return;
  }
  for(const f of files){
    const name = f.name.toLowerCase();
    try{
      if(name.endsWith('.pdf')){
        const arr = await f.arrayBuffer();
        const extracted = await extractFromPDFBuffer(arr, f.name);
        bank.push(...extracted);
        statusEl.textContent = 'Extracted from PDF: ' + f.name + ' -> ' + extracted.length + ' qs';
      } else if(name.endsWith('.docx')){
        const arr = await f.arrayBuffer();
        const result = await mammoth.extractRawText({arrayBuffer:arr});
        const text = result.value;
        const extracted = extractFromPlainText(text);
        bank.push(...extracted);
        statusEl.textContent = 'Parsed DOCX: ' + f.name + ' -> ' + extracted.length + ' qs';
      } else if(name.endsWith('.json')){
        const txt = await f.text();
        const doc = JSON.parse(txt);
        const incoming = Array.isArray(doc)?doc:(doc.questions||[]);
        bank.push(...incoming);
        statusEl.textContent = 'Loaded JSON: ' + f.name + ' -> ' + incoming.length + ' items';
      } else if(name.endsWith('.csv')){
        const txt = await f.text();
        const rows = csvToObjects(txt);
        rows.forEach(r => bank.push({question: r.question || r.Question || r.prompt || '', choices:[r.a,r.b,r.c,r.d].filter(Boolean), answer: r.answer || r.correct || null}));
        statusEl.textContent = 'Parsed CSV: ' + f.name + ' -> ' + rows.length + ' rows';
      }
    } catch(e){
      console.warn('Error processing', f.name, e);
    }
  }
  bank = normalizeAndMerge(bank);
  statusEl.textContent = 'Bank built with ' + bank.length + ' unique questions.';
  prepareTest();
});

exportBankBtn.addEventListener('click', ()=>{
  const blob = new Blob([JSON.stringify(bank,null,2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download='merged_bank.json'; a.click();
  URL.revokeObjectURL(url);
});

function csvToObjects(txt){
  const lines = txt.split(/\r?\n/).filter(Boolean);
  if(lines.length === 0) return [];
  const hdr = lines[0].split(',').map(h=>h.trim());
  return lines.slice(1).map(line=>{ const cols=line.split(','); const obj={}; hdr.forEach((h,i)=>obj[h]= (cols[i]||'').trim()); return obj; });
}

async function extractFromPDFBuffer(buf, fname){
  const loadingTask = pdfjsLib.getDocument({data:buf});
  const pdf = await loadingTask.promise;
  let wholeText = '';
  for(let p=1;p<=pdf.numPages;p++){
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const strs = content.items.map(i => i.str).join(' ');
    wholeText += strs + '\n';
  }
  if((wholeText || '').trim().length < 50){
    let ocrText = '';
    for(let p=1;p<=pdf.numPages;p++){
      const page = await pdf.getPage(p);
      const viewport = page.getViewport({scale:1.5});
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext('2d');
      await page.render({canvasContext:ctx, viewport}).promise;
      const dataUrl = canvas.toDataURL('image/png');
      statusEl.textContent = 'OCRing page ' + p + ' of ' + pdf.numPages + ' (' + fname + ')';
      const worker = Tesseract.createWorker();
      await worker.load();
      await worker.loadLanguage('eng');
      await worker.initialize('eng');
      const { data: { text } } = await worker.recognize(dataUrl);
      await worker.terminate();
      ocrText += text + '\n';
    }
    wholeText = ocrText;
  }
  return extractFromPlainText(wholeText);
}

function extractFromPlainText(text){
  const results = [];
  if(!text) return results;
  const t = text.replace(/\r/g,'\n');
  const chunks = t.split(/(?=^\s*\d{1,3}[\.|\)]\s+)/m);
  for(const c of chunks){
    const m = c.match(/^\s*(\d{1,3})[\.|\)]\s*([\s\S]+)/);
    let block = c;
    if(m) block = m[2];
    const lines = block.split(/\n/).map(l=>l.trim()).filter(l=>l.length>0);
    if(lines.length === 0) continue;
    let qline = '';
    const choices = [];
    for(let i=0;i<lines.length;i++){
      const line = lines[i];
      const cm = line.match(/^([A-Da-d])[\.|\)|:]\s*(.+)/);
      if(cm){
        choices.push(cm[2].trim());
        let j=i+1;
        while(j<lines.length && !lines[j].match(/^[A-Da-d][\.|\)|:]/)) { choices[choices.length-1] += ' ' + lines[j]; j++; }
      } else {
        if(choices.length === 0) qline += (qline? ' ' : '') + line;
        const am = line.match(/(?:Answer|Key|Correct)\s*[:\-]?\s*([A-D]|[A-D]\.)/i);
        if(am && choices.length>0){
          const a = am[1].replace('.','').trim().toUpperCase();
          const idx = 'ABCD'.indexOf(a);
          if(idx>=0 && choices[idx]){
            qline += ' [ANSWER_INDEX:'+idx+']';
          }
        }
      }
    }
    if(qline && choices.length >= 2){
      let ans = null;
      const am2 = qline.match(/\[ANSWER_INDEX:(\d)\]/);
      if(am2) { ans = choices[parseInt(am2[1],10)]; qline = qline.replace(/\[ANSWER_INDEX:\d\]/,'').trim(); }
      const matchAnsAlpha = block.match(/Correct(?: answer)?:?\s*([A-D])/i) || block.match(/Answer:?\s*([A-D])/i);
      if(matchAnsAlpha && !ans){
        const letter = matchAnsAlpha[1].toUpperCase();
        const idx = 'ABCD'.indexOf(letter);
        if(idx>=0 && choices[idx]) ans = choices[idx];
      }
      results.push({question:qline, choices: choices.slice(0,4), answer: ans});
    }
  }
  return results;
}

function normalizeAndMerge(arr){
  const cleaned = arr.map(q=>({question:(q.question||'').replace(/\s+/g,' ').trim(), choices:q.choices||[], answer:q.answer||null})).filter(q=>q.question);
  const merged = [];
  for(const q of cleaned){
    const found = merged.find(m=> jaccardSim(m.question,q.question) > 0.6 );
    if(found){
      if(!found.answer && q.answer) found.answer=q.answer;
      if((q.choices||[]).length > (found.choices||[]).length) found.choices=q.choices;
    } else merged.push(q);
  }
  return merged;
}

function jaccardSim(a,b){
  const sa = new Set(a.toLowerCase().split(/\W+/).filter(Boolean));
  const sb = new Set(b.toLowerCase().split(/\W+/).filter(Boolean));
  const inter = [...sa].filter(x=>sb.has(x)).length;
  const uni = new Set([...sa,...sb]).size;
  return uni === 0 ? 0 : inter/uni;
}

function prepareTest(){
  const n = parseInt(nQuestionsEl.value,10) || 20;
  const pool = [...bank];
  shuffle(pool);
  currentTest = pool.slice(0, Math.min(n, pool.length));
  if(currentTest.length === 0){
    statusEl.textContent = 'No questions available to create test.';
    return;
  }
  renderQuestion(0);
  testArea.classList.remove('hidden');
  resetTimerDisplay();
  submitBtn.disabled = true;
}

function renderQuestion(i){
  currentIndex = i;
  answers[currentIndex] = answers[currentIndex] || null;
  quizContainer.innerHTML = '';
  const q = currentTest[i];
  const div = document.createElement('div'); div.className='q';
  const prompt = document.createElement('div'); prompt.className='prompt'; prompt.textContent = (i+1)+'. '+q.question;
  div.appendChild(prompt);
  const choicesDiv = document.createElement('div'); choicesDiv.className='choices';
  if(q.choices && q.choices.length){
    q.choices.forEach((c,ci)=>{
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type='radio'; input.name='q'+i; input.value=c; input.disabled = locked;
      if(answers[i] && normalize(answers[i]) === normalize(c)) input.checked=true;
      input.addEventListener('change', ()=> { answers[i]=input.value; });
      label.appendChild(input); label.appendChild(document.createTextNode(' '+c));
      choicesDiv.appendChild(label);
    });
  } else {
    const input = document.createElement('input'); input.type='text'; input.disabled = locked;
    if(answers[i]) input.value = answers[i];
    input.addEventListener('input',(e)=> answers[i]=e.target.value);
    choicesDiv.appendChild(input);
  }
  div.appendChild(choicesDiv);
  if(q.answer){
    const ansdiv = document.createElement('div'); ansdiv.style.marginTop='8px'; ansdiv.style.color='#a7f3d0';
    ansdiv.textContent = 'Parsed answer: ' + q.answer;
    div.appendChild(ansdiv);
  }
  quizContainer.appendChild(div);
  prevBtn.disabled = (i===0);
  nextBtn.disabled = (i >= currentTest.length-1);
}

function shuffle(a){ for(let i=a.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } }

function resetTimerDisplay(){ timeLeft = 90*60; timerEl.textContent = formatTime(timeLeft); locked=false; clearInterval(timer); submitBtn.disabled=true; }

function formatTime(s){
  const hh = String(Math.floor(s/3600)).padStart(2,'0');
  const mm = String(Math.floor((s%3600)/60)).padStart(2,'0');
  const ss = String(s%60).padStart(2,'0');
  return hh+':'+mm+':'+ss;
}

startBtn.addEventListener('click', ()=>{
  if(currentTest.length===0){ alert('No test built. Build bank first.'); return; }
  if(locked){ alert('Test locked. Click New Random Test.'); return; }
  clearInterval(timer);
  timeLeft = 90*60;
  timerEl.textContent = formatTime(timeLeft);
  timer = setInterval(()=>{
    timeLeft--; timerEl.textContent = formatTime(timeLeft);
    if(timeLeft<=0){ clearInterval(timer); lockTest(); }
  },1000);
  submitBtn.disabled = false;
});

submitBtn.addEventListener('click', ()=>{ gradeTest(); clearInterval(timer); lockTest(); });
newTestBtn.addEventListener('click', ()=>{ prepareTest(); });

prevBtn.addEventListener('click', ()=>{ if(currentIndex>0) renderQuestion(currentIndex-1); });
nextBtn.addEventListener('click', ()=>{ if(currentIndex<currentTest.length-1) renderQuestion(currentIndex+1); });

variantBtn.addEventListener('click', ()=>{
  const cur = currentTest[currentIndex];
  const sim = bank.find(q=> q!==cur && jaccardSim(q.question, cur.question) > 0.5);
  if(!sim){ alert('No similar question found to create a variant.'); return; }
  const variant = {question: 'Variant: ' + cur.question + ' — also: ' + sim.question, choices: cur.choices.length?cur.choices:sim.choices, answer: cur.answer || sim.answer || null};
  currentTest.splice(currentIndex+1,0,variant);
  alert('Variant created and inserted into test. Use Next to view it.');
  nextBtn.disabled = false;
});

function lockTest(){ locked = true; submitBtn.disabled = true; const inputs = quizContainer.querySelectorAll('input'); inputs.forEach(i=>i.disabled = true); statusEl.textContent = 'Test locked — time up or submitted.'; }

function gradeTest(){ let correct=0; for(let i=0;i<currentTest.length;i++){ const q=currentTest[i]; const a=answers[i]; if(!a) continue; if(q.answer && normalize(a) === normalize(q.answer)) correct++; } alert('Score: '+correct+' / '+currentTest.length+' (only counts when parsed answers available)'); }

function normalize(s){ return (s||'').replace(/\s+/g,' ').trim().toLowerCase(); }

window.addEventListener('load', ()=>{ if(window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions){ window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/pdf.worker.min.js'; } });
