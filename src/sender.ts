/* UI and lifecycle */
const $=id=>document.getElementById(id)
const sizestr=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(2)+' MiB'
const time=n=>n>=60?Math.floor(n/60)+'m '+Math.ceil(n%60)+'s':Math.ceil(n)+'s'
let page='home',wake,epoch=0
async function keepAwake(){
  if(page==='home'||document.hidden||wake&&!wake.released)return
  try{wake=await navigator.wakeLock.request('screen');if(page==='home')wake.release()}catch{}
}
document.addEventListener('visibilitychange',keepAwake)
function show(next){
  epoch++
  stopSender()
  if(typeof stopReceiver==='function')stopReceiver()
  page=next
  for(const section of document.querySelectorAll('main>section'))section.hidden=section.id!==page
  if(page==='home'){wake?.release();wake=null;$('send').focus()}
  else{keepAwake();$(page).querySelector('h2').focus()}
  if(page==='receiving')startReceiver()
  window.scrollTo(0,0)
}
$('brand').onclick=()=>show('home')
for(const el of document.querySelectorAll('.back'))el.onclick=$('brand').onclick
$('send').onclick=()=>show('sending')
$('receive').onclick=()=>show('receiving')
$('help').onclick=()=>$('guide').showModal()
function workerFor(lib,fn){
  const url=URL.createObjectURL(new Blob([$(lib).textContent,'\n(',fn.toString(),')()'],{type:'text/javascript'}))
  try{return new Worker(url)}finally{URL.revokeObjectURL(url)}
}
/* QR generation runs one frame ahead. Retain only a small matrix cache. */
function matrix(text,level){
  const code=qrcode(0,level)
  code.addData(text,'Byte');code.make()
  const n=code.getModuleCount(),cells=new Uint8Array(n*n)
  for(let y=0;y<n;y++)for(let x=0;x<n;x++)cells[y*n+x]=+code.isDark(y,x)
  return cells
}
function paint(canvas,cells){
  const n=Math.sqrt(cells.length),s=6
  canvas.width=canvas.height=(n+12)*s
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.fillStyle='black'
  cells.forEach((v,i)=>{if(v)ctx.fillRect(i%n*s,Math.floor(i/n)*s,s,s)})
}
let payload,tx,gen,timer,paused=false,current=-1,loop=1,queued,shown=0
function halt(){
  gen?.terminate();gen=null;clearTimeout(timer);queued=null;current=-1;loop=1
}
function stopSender(){
  halt();payload=tx=null
  $('studio').hidden=true;$('drop').hidden=false;$('sendMsg').textContent=''
  $('file').value='';$('white').checked=false;document.body.classList.remove('white')
  $('qr').width=1
}
function settings(){
  const high=$('ecc').value==='H'
  $('chunk').max=high?900:1200
  if(high&&+$('chunk').value>900)$('chunk').value='900'
  $('amount').textContent=$('chunk').value+' B'
  const max=$('fountain').checked?1:Math.floor(+$('chunk').max/+$('chunk').value)
  for(const option of $('bundle').options)option.disabled=+option.value>max
  if(+$('bundle').value>max)$('bundle').value='1'
  $('bundle').disabled=max<2
  $('packing').textContent=max<2?'Use smaller chunks in standard mode to enable faster packing.':'Try 2 or 4 on a sharp screen. Return to 1 if progress stalls. Your received chunks stay saved in memory.'
  $('rate').textContent=$('fps').value+' fps'
  $('advice').textContent=(high?'H supports up to 900 B per frame. ':'')+'Only changing chunk size restarts the session. Adjust speed freely.'
  if(!tx)return
  $('duration').textContent=(payload.info.size>=102400?'Large file · ':'')+'About '+time(tx.blocks/+$('fps').value)+' per loop at target speed. Missed frames add time.'
}
function display(){
  if(!queued||paused&&current>=0)return
  const {k,cells,label}=queued;queued=null
  if(k===0&&current>=0)loop++
  current=k;paint($('qr'),cells);shown=performance.now()
  $('frame').textContent=label+' · Frame '+(k+1)+' / '+tx.blocks+' · Loop '+loop
  requestQR((k+1)%tx.blocks)
}
function schedule(){
  clearTimeout(timer)
  if(queued)timer=setTimeout(display,Math.max(0,shown+1000/+$('fps').value-performance.now()))
}
function generated(data){queued=data;if(current<0)display();else schedule()}
function requestQR(k){
  const text=tx.frame(k,loop), level=$('ecc').value
  const [,,kind,index]=text.split('.')
  const start=parseInt(index,10)+1
  const label=kind==='B'?'Chunks #'+start+'–'+Math.min(tx.total,start+(+$('bundle').value)-1):kind==='D'?'Chunk #'+start:kind==='M'?'File info':'Repair'
  if(gen)gen.postMessage({text,k,level,label})
  else generated({k,cells:matrix(text,level),label})
}
function startLoop(first=0){
  if(typeof first!=='number')first=0
  halt();settings()
  const chunk=+$('chunk').value
  const previous=tx
  tx=session(payload,chunk,$('fountain').checked,tx?.chunk===chunk?tx.id:undefined,+$('bundle').value)
  $('wanted').max=tx.total
  const m=payload.info
  $('filename').textContent=m.name
  $('sizes').textContent=sizestr(m.size)+' original · '+sizestr(m.length)+(m.zip?' compressed':' uncompressed')+' · '+tx.blocks+' frames'
  settings()
  $('drop').hidden=true;$('studio').hidden=false;$('sendMsg').textContent=''
  $('pause').textContent=paused?'Play':'Pause'
  $('qr').width=1
  $('frame').textContent='Preparing QR…'
  try{
    gen=workerFor('generator',function(){
      const cache=new Map()
      self.onmessage=({data:{text,k,level,label}})=>{
        if(!cache.has(text)){
          if(cache.size>=32)cache.delete(cache.keys().next().value)
          cache.set(text,matrix(text,level))
        }
        self.postMessage({k,cells:cache.get(text),label})
      }
    })
    gen.onmessage=e=>generated(e.data)
    gen.onerror=()=>{gen?.terminate();gen=null;requestQR(current<0?first:(current+1)%tx.blocks)}
  }catch{gen=null}
  requestQR(previous?.id===tx.id&&first?tx.position(Math.min(first-1,tx.total-1)):0)
}
$('seek').onsubmit=e=>{
  e.preventDefault()
  const i=+$('wanted').value-1
  if(!Number.isInteger(i)||i<0||i>=tx.total)return
  $('bundle').value='1'
  paused=true
  startLoop(i+1)
}
async function choose(file){
  if(!file)return
  const token=++epoch
  stopSender();paused=false;$('sendMsg').textContent='Preparing file…'
  try{
    const prepared=await prepare(file)
    if(token!==epoch)return
    payload=prepared;startLoop()
  }catch(e){if(token===epoch){stopSender();$('sendMsg').textContent=e.message}}
}
$('pause').onclick=()=>{paused=!paused;$('pause').textContent=paused?'Play':'Pause';schedule()}
$('fps').oninput=()=>{settings();schedule()}
$('chunk').oninput=settings
$('chunk').onchange=$('ecc').onchange=$('fountain').onchange=$('bundle').onchange=()=>{
  const code=current>=0?tx.frame(current,loop).split('.'):[]
  const index=code[2]==='F'?0:parseInt(code[3],10)||0
  startLoop(code[2]==='M'?0:index+1)
}
$('white').onchange=()=>document.body.classList.toggle('white',$('white').checked)
$('choose').onclick=$('change').onclick=()=>$('file').click()
$('file').onchange=()=>choose($('file').files[0])
$('sending').ondragover=e=>e.preventDefault()
$('sending').ondrop=e=>{e.preventDefault();choose(e.dataTransfer.files[0])}
